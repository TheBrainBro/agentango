import asyncio
import logging
from pathlib import Path

from asgiref.sync import sync_to_async
from django.utils import timezone

from agents.services.event_writer import EventInput, append_events

from .tools import for_activity

logger = logging.getLogger(__name__)

INTERRUPT_TIMEOUT_SECONDS = 10


class SessionProvider:
    """Runs one provider process for one Agentango session.

    Subclasses implement the provider protocol: `_open`, `_run_turn`, `_change_model`, `_interrupt`
    and `_close`.
    This class owns what every provider shares: one turn at a time, failures and cancellation.
    """

    name = ""

    def __init__(
        self,
        session_id,
        project_id,
        agent_id,
        cwd,
        model=None,
        reasoning_effort=None,
        approval_mode="ask",
    ):
        self.session_id = session_id
        self.project_id = project_id
        self.agent_id = agent_id
        self.cwd = resolve_codebase(cwd)
        self.model = model
        self.reasoning_effort = reasoning_effort
        self.approval_mode = approval_mode
        self.pending_approvals = {}
        self.turn_lock = asyncio.Lock()
        self.cancelled = False
        self.finished = False

    async def start(self, instruction, command_id, resume_id=None):
        async with self.turn_lock:
            if self.cancelled:
                return
            # A conversation that cannot be reopened now may be later, so it does not end.
            failed_status = "disconnected" if resume_id else "failed"
            message = self._message("user", instruction, command_id)
            try:
                if resume_id:
                    # Reopening takes seconds, and the user already sees this conversation.
                    await self._events(message, self._status("starting"))
                await self._open(resume_id)
                failed_status = "failed"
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
                if not self.cancelled:
                    await self._run_turn(instruction, command_id)
            except Exception as error:
                await self._fail(error, failed_status)

    async def send(self, instruction, command_id, model=None):
        """Record the instruction now and run it when the current turn ends.

        `model` is the one the agent has when the instruction is sent, None for the default."""
        await self._events(self._message("user", instruction, command_id))
        async with self.turn_lock:
            if self.finished or self.cancelled:
                return
            try:
                await self._events(self._status("running"))
                if model != self.model:
                    await self._change_model(model)
                    self.model = model
                # The session can be cancelled while the provider changes the model.
                if self.cancelled:
                    return
                await self._run_turn(instruction, command_id)
            except Exception as error:
                await self._fail(error)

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

    async def _open(self, resume_id):
        raise NotImplementedError

    async def _run_turn(self, instruction, command_id):
        raise NotImplementedError

    async def _change_model(self, model):
        raise NotImplementedError

    async def _interrupt(self):
        raise NotImplementedError

    async def _close(self):
        raise NotImplementedError

    async def _fail(self, error, status="failed"):
        if not self.finished:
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
                self._status(status),
            )
        await self._finish()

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

    def _status(self, status):
        return EventInput(
            type="session.status_changed",
            occurred_at=timezone.now(),
            payload={"status": status},
        )

    def _status_after_approval(self):
        """A provider can ask for several approvals at once, and wait for all of them."""
        return self._status("waiting_for_approval" if self.pending_approvals else "running")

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
