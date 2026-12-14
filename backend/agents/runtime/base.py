import asyncio
import logging
from contextlib import asynccontextmanager
from dataclasses import replace

from asgiref.sync import sync_to_async
from django.utils import timezone

from agents.models import Session
from agents.services.event_writer import EventInput, append_events
from agents.services.workspace import resolve_codebase

from .preferences import Preferences
from .processes import record_process
from .slots import slots
from .tools import cut_output, for_activity, tool_call, tool_result

logger = logging.getLogger(__name__)

INTERRUPT_TIMEOUT_SECONDS = 10
OPEN_TIMEOUT_SECONDS = 60
# An idle process keeps its memory, and opening it again takes seconds.
IDLE_CLOSE_SECONDS = 10 * 60

APPROVALS_WAIT = "Auto review starts with your next message, because the model changes too."


def closed_while_working(name):
    # Its commands are processes of their own, and nothing ends them when it dies.
    return (
        f"{name} closed unexpectedly while it was working. "
        "A command that it was running may still be running."
    )


class SessionProvider:
    """Runs one provider process for one Agentango session.

    Subclasses implement the provider protocol: `_open`, `_run_turn`, `_change_preferences`,
    `_interrupt`, `_release_pending_answers`, `_has_background_work` and `_close`. They call
    `_process_ended` when the process ends and nobody asked for it.
    This class owns what every provider shares: one turn at a time, the wait for a slot when too
    many agents work, failures, cancellation and the process of an idle conversation, which closes
    after a while and opens again with a message.
    """

    name = ""
    # Whether `_change_preferences` can change the approvals of a turn that is running.
    changes_approvals_in_turn = False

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
        # The ones the provider runs with, and the last ones that the user chose while it is open.
        self.preferences = preferences
        self.chosen_preferences = None
        self.preferences_lock = asyncio.Lock()
        # Approvals and questions that wait for the user, with what the provider needs to answer.
        self.pending_answers = {}
        self.turn_lock = asyncio.Lock()
        self.turn_active = False
        self.turn_running = False
        self.stopping = False
        # The session says that its next message waits for a slot.
        self.queued = False
        # Whether `start` opened the provider.
        self.opened = False
        self.cancelled = False
        # The conversation is open without a process, and the next message opens one.
        self.asleep = False
        self.ended_alone = False
        self.idle_timer = None
        self.sleep_task = None
        # Whether the provider keeps something to go back to: it saves nothing before a turn.
        self.has_history = False
        self.finished = False

    async def start(self, instruction, command_id, resume_id=None):
        with slots.ticket(self) as ticket:
            message = self._message("user", instruction, command_id)
            self.has_history = bool(resume_id)
            queued = not ticket.granted
            try:
                if queued:
                    self.queued = True
                    await self._events(message, self._status("queued"))
            except Exception as error:
                await self._fail(error)
                return
            async with self._turn_slot(ticket) as begins:
                if not begins or self.cancelled:
                    return
                try:
                    if resume_id or queued:
                        # Opening takes seconds, and the user already sees this conversation.
                        new = () if queued else (message,)
                        await self._events(*new, self._status("starting"))
                    if queued:
                        # It can be gone since the message was sent.
                        self.cwd = resolve_codebase(self.cwd)
                    await self._open_in_time(resume_id)
                    self.opened = True
                    if resume_id:
                        await self._events(
                            EventInput(type="session.resumed", occurred_at=timezone.now()),
                            self._status("running"),
                        )
                    else:
                        started = EventInput(
                            type="session.started",
                            occurred_at=timezone.now(),
                            payload={"provider": self.name},
                        )
                        new = () if queued else (message,)
                        await self._events(started, *new, self._status("running"))
                    if self._approvals_must_wait():
                        # Chosen while the provider was opening.
                        await self._events(self._activity(APPROVALS_WAIT))
                    # Nothing can wait between these two, or a change in the middle would be lost.
                    await self._use_preferences()
                    await self._turn(instruction, command_id)
                except Exception as error:
                    await self._fail(error)

    async def send(self, instruction, command_id, preferences):
        """Record the instruction now and run it when the current turn ends and there is a slot.

        `preferences` are the ones the agent has when the instruction is sent. The approvals can
        still change while it waits."""
        # Before anything waits, so the messages keep the order in which they arrive.
        with slots.ticket(self) as ticket:
            await self._events(self._message("user", instruction, command_id))
            await self._report_queue()
            async with self._turn_slot(ticket) as begins:
                if not begins:
                    return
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
                    if self.asleep:
                        await self._wake(preferences)
                    await self._use_preferences(preferences)
                    await self._turn(instruction, command_id)
                except Exception as error:
                    await self._fail(error)

    async def _report_queue(self):
        """Say that the next message waits for a slot, unless the agent is working."""
        if self.turn_active or self.queued or not slots.is_queued(self):
            return
        self.queued = True
        await self._events(self._status("queued"))

    async def choose_preferences(self, preferences):
        """The user changed the preferences of the agent.

        The approvals change at once when the provider can do it during a turn. The rest waits for
        the next instruction, which brings its own preferences."""
        previous = self.chosen_preferences or self.preferences
        self.chosen_preferences = preferences
        # A turn that is getting ready takes them before it runs.
        if not self.turn_running or not self.changes_approvals_in_turn:
            return
        try:
            await self._use_preferences()
        except Exception:
            logger.warning(
                "Could not change the approvals of session %s", self.session_id, exc_info=True
            )
            if self.finished:
                return
            await self._events(
                self._activity("The approvals could not change now. Your next message tries again.")
            )
            return
        # Another change can arrive in the meantime, and only the last one counts.
        changed = self.chosen_preferences.approval_mode != previous.approval_mode
        if changed and self._approvals_must_wait():
            await self._events(self._activity(APPROVALS_WAIT))

    async def _use_preferences(self, preferences=None):
        """Run with these preferences, or with the current ones, and the approvals chosen last."""
        async with self.preferences_lock:
            wanted = self._with_chosen_approvals(preferences or self.preferences)
            while wanted != self.preferences and not self.cancelled:
                try:
                    await self._change_preferences(wanted)
                except Exception:
                    # It can fail after the provider took them, for example without an answer in
                    # time. With an unknown mode, the next choice is always sent.
                    self.preferences = replace(self.preferences, approval_mode=None)
                    raise
                self.preferences = wanted
                # The user can change them again in the meantime.
                wanted = self._with_chosen_approvals(wanted)

    def _approvals_must_wait(self):
        """Whether the approvals chosen last cannot go with the model that is running."""
        chosen = self.chosen_preferences
        if chosen is None:
            return False
        return self._with_chosen_approvals(self.preferences).approval_mode != chosen.approval_mode

    def _with_chosen_approvals(self, preferences):
        chosen = self.chosen_preferences
        if chosen is None:
            return preferences
        # Not every model has the automatic review, and it was chosen for the model next to it.
        if chosen.approval_mode == "auto_review" and chosen.model != preferences.model:
            return preferences
        return replace(preferences, approval_mode=chosen.approval_mode)

    async def _open_in_time(self, resume_id):
        """Open the provider, or fail: a turn cannot be stopped until its provider is open."""
        try:
            async with asyncio.timeout(OPEN_TIMEOUT_SECONDS) as limit:
                await self._open(resume_id)
                await record_process(self.session_id, self._process_id())
        except TimeoutError as error:
            if not limit.expired():
                raise
            raise RuntimeError(f"{self.name} took too long to start. Try again.") from error

    @asynccontextmanager
    async def _turn_slot(self, ticket=None):
        """Wait for the turn of a ticket, and say whether it begins: the user can take it back.

        Without a ticket, the provider began the turn by itself and nothing can hold it."""
        if ticket is not None:
            await ticket.wait()
        async with self.turn_lock:
            if ticket is None:
                ticket = slots.occupy(self)
            elif ticket.withdrawn:
                yield False
                return
            ticket.begun = True
            self._stop_idle_timer()
            self.queued = False
            self.stopping = False
            self.turn_active = True
            try:
                yield True
            finally:
                self.turn_active = False
                slots.release(ticket)
                self._start_idle_timer()
                await self._explain_end()
                await self._report_queue()

    def _start_idle_timer(self):
        self._stop_idle_timer()
        if not self.finished and not self.cancelled and not self.asleep:
            loop = asyncio.get_running_loop()
            self.idle_timer = loop.call_later(IDLE_CLOSE_SECONDS, self._idle_for_too_long)

    def _stop_idle_timer(self):
        if self.idle_timer is not None:
            self.idle_timer.cancel()
            self.idle_timer = None

    def _idle_for_too_long(self):
        # The loop only keeps a weak reference to its tasks.
        self.sleep_task = asyncio.create_task(self._sleep(self.idle_timer))

    async def _sleep(self, timer):
        """Close the process of an idle conversation, unless something happened since `timer`."""
        async with self.turn_lock:
            if self.idle_timer is not timer or self.asleep or self.finished or self.cancelled:
                return
            if self._has_background_work():
                # Closing the process would end it too.
                self._start_idle_timer()
                return
            await self._close_until_next_message()

    async def _close_until_next_message(self):
        self.asleep = True
        try:
            await self._close()
        except Exception:
            logger.warning("Could not close session %s", self.session_id, exc_info=True)

    async def _wake(self, preferences):
        """Open the conversation again, with the preferences of the message that needs it."""
        # One that ended on its own can leave something open.
        await self._close()
        if self.cancelled:
            return
        self.preferences = self._with_chosen_approvals(preferences)
        # It can be gone since the conversation began.
        self.cwd = resolve_codebase(self.cwd)
        session = await Session.objects.aget(id=self.session_id)
        await self._open_in_time(session.provider_session_id if self.has_history else None)
        self.asleep = False

    async def _process_ended(self):
        """The process ended on its own. A turn that was running fails by itself."""
        if self.asleep or self.finished or self.cancelled:
            return
        self.asleep = True
        self.ended_alone = True
        self._stop_idle_timer()
        if not self.turn_active:
            await self._explain_end()

    async def _explain_end(self):
        if not self.ended_alone:
            return
        self.ended_alone = False
        # A turn that failed already gave the reason.
        if not self.finished:
            await self._events(
                self._activity(f"{self.name} closed on its own. Your next message opens it again.")
            )

    async def _turn(self, instruction, command_id):
        """Run the turn, unless the user ended it while the provider was getting ready."""
        if self.cancelled:
            return
        if self.stopping:
            await self._events(self._status("waiting_for_input"))
            return
        self.turn_running = True
        self.has_history = True
        try:
            await self._run_turn(instruction, command_id)
        finally:
            self.turn_running = False

    async def stop(self):
        """End the current turn and keep the conversation. The turn reports that it ended.

        Stopping again a turn that did not end interrupts it again."""
        if self.finished or self.cancelled:
            return
        if not self.turn_active:
            if slots.withdraw(self):
                await self._leave_queue()
            return
        if not self.stopping:
            self.stopping = True
            await self._events(self._activity("You stopped the agent."))
        await self._stop_running_turn()

    async def _leave_queue(self):
        """The user stopped the agent before its message began."""
        self.queued = False
        if not self.opened and not self.has_history:
            # There is no conversation to keep.
            self.cancelled = True
            await self._append(
                EventInput(type="session.cancelled", occurred_at=timezone.now()),
                self._status("cancelled"),
            )
            await self._finish()
            return
        await self._events(
            self._activity("You stopped the agent. It did not receive the queued message."),
            self._status("waiting_for_input"),
        )
        if not self.opened:
            # The next message opens the conversation.
            await self._finish()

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
        slots.withdraw(self)
        self._stop_idle_timer()
        if not self.asleep:
            try:
                await asyncio.wait_for(self._interrupt(), timeout=INTERRUPT_TIMEOUT_SECONDS)
            except Exception:
                logger.warning("Could not interrupt session %s", self.session_id, exc_info=True)
        await self._append(
            EventInput(type="session.cancelled", occurred_at=timezone.now()),
            self._status("cancelled"),
        )
        await self._finish()

    async def release(self):
        """Close the process of an idle conversation, which the next message opens again."""
        async with self.turn_lock:
            if not self.finished and not self.cancelled:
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
        """Apply them to the turns that follow. `self.preferences` still has the previous ones.

        With `changes_approvals_in_turn`, also to the turn that is running when only the approvals
        change."""
        raise NotImplementedError

    async def _interrupt(self):
        raise NotImplementedError

    def _has_background_work(self):
        """Whether something that the agent started still runs after its turn."""
        raise NotImplementedError

    def _process_id(self):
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
        try:
            await self._record_failure(error)
        finally:
            # Also when the failure could not be saved, or the session would look connected until
            # the backend restarts.
            self.finished = True
            slots.drop(self)

    async def _record_failure(self, error):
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

    async def _finish(self):
        self.finished = True
        slots.drop(self)
        self._stop_idle_timer()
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

    def _tool_started(self, call_id, summary, tool):
        event = self._activity(summary, tool)
        event.payload["callId"] = str(call_id)
        return event

    def _tool_completed(self, call_id, kind, status, output=""):
        return EventInput(
            type="tool.completed",
            occurred_at=timezone.now(),
            payload={"callId": str(call_id), **tool_result(kind, status, output)},
        )

    def _reasoning(self, text):
        event = self._activity("Reasoning", tool_call("reasoning"))
        event.payload.update(cut_output(text))
        return event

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
        for event in events:
            # Before it is saved, because the user can answer at once.
            if event.payload.get("status") == "waiting_for_approval":
                slots.pause(self)
            elif event.payload.get("status") == "running":
                slots.resume(self)
        if not self.cancelled:
            await self._append(*events)

    async def _append(self, *events):
        await sync_to_async(append_events)(
            project_id=self.project_id,
            agent_id=self.agent_id,
            session_id=self.session_id,
            events=list(events),
        )
