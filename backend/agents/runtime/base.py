import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from asgiref.sync import sync_to_async
from django.utils import timezone

from agents.models import Session
from agents.services.event_writer import EventInput, append_events

from .preferences import Preferences
from .tools import for_activity

logger = logging.getLogger(__name__)

INTERRUPT_TIMEOUT_SECONDS = 10
OPEN_TIMEOUT_SECONDS = 60


class SessionProvider:
    """Runs one provider process for one Agentango session.

    Subclasses implement the provider protocol: `_open`, `_run_turn`, `_change_preferences`,
    `_interrupt`, `_release_pending_answers` and `_close`.
    This class owns what every provider shares: one turn at a time, failures and cancellation.
    """

    name = ""

    def __init__(
        self,
        session_id,
        project_id,
        agent_id,
        cwd,
        preferences=Preferences(),
    ):
        self.session_id = session_id
        self.project_id = project_id
        self.agent_id = agent_id
        self.cwd = resolve_codebase(cwd)
        self.preferences = preferences
        # Approvals and questions that wait for the user, with what the provider needs to answer.
        self.pending_answers = {}
        self.turn_lock = asyncio.Lock()
        self.turn_active = False
        self.turn_running = False
        self.stopping = False
        self.cancelled = False
        self.finished = False

    async def start(self, instruction, command_id, resume_id=None):
        async with self._turn_slot():
            if self.cancelled:
                return
            message = self._message("user", instruction, command_id)
            try:
                if resume_id:
                    # Reopening takes seconds, and the user already sees this conversation.
                    await self._events(message, self._status("starting"))
                await self._open_in_time(resume_id)
                if resume_id:
                    await self._events(
                        EventInput(type="session.resumed", occurred_at=timezone.now()),
                        self._status("running"),
                    )
                else:
                    await self._events(
                        EventInput(
                            type="session.started",
                            occurred_at=timezone.now(),
                            payload={"provider": self.name},
                        ),
                        message,
                        self._status("running"),
                    )
                await self._turn(instruction, command_id)
            except Exception as error:
                await self._fail(error)

    async def send(self, instruction, command_id, preferences):
        """Record the instruction now and run it when the current turn ends.

        `preferences` are the ones the agent has when the instruction is sent."""
        await self._events(self._message("user", instruction, command_id))
        async with self._turn_slot():
            if self.finished:
                # The turn before this one, or the reconnection, failed and ended the process.
                await self._events(
                    self._activity("The agent did not receive a queued message. Send it again.")
                )
                return
            if self.cancelled:
                return
            try:
                await self._events(self._status("running"))
                if preferences != self.preferences:
                    await self._change_preferences(preferences)
                    self.preferences = preferences
                await self._turn(instruction, command_id)
            except Exception as error:
                await self._fail(error)

    async def _open_in_time(self, resume_id):
        """Open the provider, or fail: a turn cannot be stopped until its provider is open."""
        try:
            async with asyncio.timeout(OPEN_TIMEOUT_SECONDS) as limit:
                await self._open(resume_id)
        except TimeoutError as error:
            if not limit.expired():
                raise
            raise RuntimeError(f"{self.name} took too long to start. Try again.") from error

    @asynccontextmanager
    async def _turn_slot(self):
        async with self.turn_lock:
            self.stopping = False
            self.turn_active = True
            try:
                yield
            finally:
                self.turn_active = False

    async def _turn(self, instruction, command_id):
        """Run the turn, unless the user ended it while the provider was getting ready."""
        if self.cancelled:
            return
        if self.stopping:
            await self._events(self._status("waiting_for_input"))
            return
        self.turn_running = True
        try:
            await self._run_turn(instruction, command_id)
        finally:
            self.turn_running = False

    async def stop(self):
        """End the current turn and keep the conversation. The turn reports that it ended.

        Stopping again a turn that did not end interrupts it again."""
        if self.finished or self.cancelled or not self.turn_active:
            return
        if not self.stopping:
            self.stopping = True
            await self._events(self._activity("You stopped the agent."))
        await self._stop_running_turn()

    async def _stop_running_turn(self):
        # A queued turn can start while this one is being stopped, and it resets `stopping`.
        if not self.stopping or not self.turn_running:
            return
        self._release_pending_answers()
        try:
            await asyncio.wait_for(self._interrupt(), timeout=INTERRUPT_TIMEOUT_SECONDS)
        except Exception:
            logger.warning("Could not stop session %s", self.session_id, exc_info=True)
            # `stopping` stays: the interruption can still arrive late, and it is not a failure.
            if self.stopping and self.turn_running:
                await self._events(self._activity("The agent could not be stopped. Try again."))

    async def cancel(self):
        if self.finished or self.cancelled:
            return
        await self._events(self._status("cancelling"))
        # From here on, what the interrupted turn still reports is discarded.
        self.cancelled = True
        try:
            await asyncio.wait_for(self._interrupt(), timeout=INTERRUPT_TIMEOUT_SECONDS)
        except Exception:
            logger.warning("Could not interrupt session %s", self.session_id, exc_info=True)
        await self._append(
            EventInput(type="session.cancelled", occurred_at=timezone.now()),
            self._status("cancelled"),
        )
        await self._finish()

    async def resolve_approval(self, approval_id, resolution):
        raise NotImplementedError

    async def resolve_question(self, question_id, reply):
        """Give the provider the `QuestionReply` of the user."""
        raise NotImplementedError

    def _release_pending_answers(self):
        """Forget the approvals and questions of a turn that is being stopped."""
        raise NotImplementedError

    async def _open(self, resume_id):
        raise NotImplementedError

    async def _run_turn(self, instruction, command_id):
        raise NotImplementedError

    async def _change_preferences(self, preferences):
        """Apply them to the turns that follow. `self.preferences` still has the previous ones."""
        raise NotImplementedError

    async def _interrupt(self):
        raise NotImplementedError

    async def _close(self):
        raise NotImplementedError

    async def _fail(self, error):
        try:
            # Before the status says that it can continue: the next instruction opens another
            # process, and two of them must not use the same conversation.
            await self._close()
        except Exception:
            logger.warning("Could not close session %s", self.session_id, exc_info=True)
        if not self.finished:
            # The provider keeps the conversation once it gave it an id, so the next instruction
            # reopens it.
            can_reconnect = await sync_to_async(
                Session.objects.filter(id=self.session_id).exclude(provider_session_id="").exists
            )()
            await self._events(
                EventInput(
                    type="session.failed",
                    occurred_at=timezone.now(),
                    payload={
                        "code": "provider_failure",
                        "message": str(error),
                        "recoverable": True,
                    },
                ),
                self._status("disconnected" if can_reconnect else "failed"),
            )
        self.finished = True

    async def _finish(self):
        self.finished = True
        await self._close()

    def _message(self, role, content, command_id=None):
        return EventInput(
            type="message.created",
            occurred_at=timezone.now(),
            command_id=str(command_id) if command_id and role == "user" else "",
            payload={
                "role": role,
                "content": content,
                "commandId": str(command_id) if command_id else "",
            },
        )

    def _activity(self, summary, tool=None):
        payload = {"summary": summary}
        if tool:
            payload["tool"] = for_activity(tool)
        return EventInput(type="activity.reported", occurred_at=timezone.now(), payload=payload)

    def _question_requested(self, question_id, questions):
        return EventInput(
            type="question.requested",
            occurred_at=timezone.now(),
            payload={"questionId": str(question_id), "questions": questions},
        )

    def _status(self, status):
        return EventInput(
            type="session.status_changed",
            occurred_at=timezone.now(),
            payload={"status": status},
        )

    def _status_after_answer(self):
        """A provider can ask for several things at once, and wait for all of them."""
        return self._status("waiting_for_approval" if self.pending_answers else "running")

    async def _events(self, *events):
        if not self.cancelled:
            await self._append(*events)

    async def _append(self, *events):
        await sync_to_async(append_events)(
            project_id=self.project_id,
            agent_id=self.agent_id,
            session_id=self.session_id,
            events=list(events),
        )


def resolve_codebase(value):
    """Return the absolute codebase folder, or raise ValueError if it is not usable."""
    path = Path(value).expanduser()
    if not path.is_dir():
        raise ValueError(f"The codebase folder does not exist: {path}")
    return path.resolve()
