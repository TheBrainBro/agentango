import asyncio
import logging
import math
import uuid
from contextlib import asynccontextmanager
from dataclasses import replace

from asgiref.sync import sync_to_async
from django.db import connection
from django.utils import timezone

from agents.models import CoordinationItem, CoordinationStatus, Session
from agents.services.activity import activity_text
from agents.services.coordination import deliver, next_work
from agents.services.event_writer import TOKEN_FIELDS, EventInput, append_events
from agents.services.queued_messages import discard_messages, is_queued, receive_message
from agents.services.workspace import resolve_codebase

from .preferences import Preferences
from .processes import record_process
from .tools import cut_output, for_activity, tool_call, tool_result

logger = logging.getLogger(__name__)

INTERRUPT_TIMEOUT_SECONDS = 10
OPEN_TIMEOUT_SECONDS = 60
# An idle process keeps its memory, and opening it again takes seconds.
IDLE_CLOSE_SECONDS = 10 * 60

APPROVALS_WAIT = "Auto review starts with your next message, because the model changes too."


def _others(project_id, agent_id):
    """What the other agents do, or None. A turn begins without it rather than not at all."""
    try:
        return activity_text(project_id, agent_id)
    except Exception:
        logger.exception("Could not tell agent %s what the others do", agent_id)
        return None
    finally:
        connection.close()


def closed_while_working(name):
    # Its commands are processes of their own, and nothing ends them when it dies.
    return (
        f"{name} closed unexpectedly while it was working. "
        "A command that it was running may still be running."
    )


def conversation_gone(name):
    return (
        f"{name} no longer keeps this conversation, so it cannot continue. "
        "Start a new one. You can still read this one in History."
    )


class SessionProvider:
    """Runs one provider process for one Agentango session.

    Subclasses implement the provider protocol: `_open`, `_run_turn`, `_change_preferences`,
    `_interrupt`, `_release_pending_answers`, `_has_background_work` and `_close`. They call
    `_process_ended` when the process ends and nobody asked for it.
    This class owns what every provider shares: one turn at a time, failures, cancellation and the
    process of an idle conversation, which closes after a while and opens again with a message.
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
        memory=None,
    ):
        self.session_id = session_id
        self.project_id = project_id
        self.agent_id = agent_id
        self.cwd = resolve_codebase(cwd)
        # The ones the provider runs with, and the last ones that the user chose while it is open.
        self.preferences = preferences
        self.chosen_preferences = None
        # The BrainBro of the project, if it has one: a `services.brainbro.Memory`.
        self.memory = memory
        self.preferences_lock = asyncio.Lock()
        # Approvals and questions that wait for the user, with what the provider needs to answer.
        self.pending_answers = {}
        self.turn_lock = asyncio.Lock()
        self.turn_active = False
        self.turn_running = False
        self.stopping = False
        self.cancelled = False
        # The conversation is open without a process, and the next message opens one.
        self.asleep = False
        self.ended_alone = False
        self.idle_timer = None
        self.sleep_task = None
        # Whether the provider keeps something to go back to: it saves nothing before a turn.
        self.has_history = False
        self.finished = False
        # What the user can write after `/`, if the provider says it when it opens.
        self.commands = None
        # Called when a turn ends and another agent left work for this one.
        self.on_work_waiting = None
        # Called with the item that began a turn, if any, and its command, after it ended well.
        self.on_turn_completed = None
        # Called after the session failed, so the agents that wait for its work can know it.
        self.on_failed = None
        # Instructions that wait for the turn lock, counted before they record their message.
        self.sends_waiting = 0
        # The event ids of the messages that wait for their turn, and of the ones that the agent
        # received for a turn that has not run yet.
        self.waiting_messages = set()
        # The ones that Stop, a failure or the end of the conversation took out of the queue.
        self.dropped_messages = set()

    async def start(self, instruction, command_id, resume_id=None, item_id=None, attachments=()):
        """Open the conversation with an instruction, or with the work of another agent.

        `attachments` are the images that the user sent with the instruction."""
        async with self._turn_slot():
            if self.cancelled:
                return
            # What comes from another agent is recorded when it receives it.
            message = (
                [] if item_id else [self._message("user", instruction, command_id, attachments)]
            )
            self.has_history = bool(resume_id)
            try:
                if resume_id:
                    # Reopening takes seconds, and the user already sees this conversation.
                    await self._events(*message, self._status("starting"))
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
                        *message,
                        self._status("running"),
                    )
                if self._approvals_must_wait():
                    # Chosen while the provider was opening.
                    await self._events(self._activity(APPROVALS_WAIT))
                await self._run_instruction(instruction, command_id, item_id, attachments)
            except Exception as error:
                await self._fail(error)

    async def send(self, instruction, command_id, preferences, item_id=None, attachments=()):
        """Record the instruction now and run it when the current turn ends.

        A message that has to wait is recorded as queued, until its turn begins. `preferences` are
        the ones the agent has when the instruction is sent. The approvals can still change while
        it waits. The work of another agent, `item_id`, stays pending until its turn begins."""
        message_id = None
        # Before anything waits, so a message that comes after another one waits for it too.
        queued = self.turn_lock.locked() or self.sends_waiting > 0
        self.sends_waiting += 1
        waiting = True
        try:
            if item_id is None:
                message = self._message("user", instruction, command_id, attachments, queued=queued)
                if queued:
                    message_id = message.event_id
                    self.waiting_messages.add(message_id)
                await self._events(message)
            async with self._turn_slot():
                self.sends_waiting -= 1
                waiting = False
                await self._queued_turn(
                    instruction, command_id, preferences, item_id, attachments, message_id
                )
        finally:
            if waiting:
                self.sends_waiting -= 1
            self.waiting_messages.discard(message_id)

    async def _queued_turn(
        self, instruction, command_id, preferences, item_id, attachments, message_id
    ):
        if item_id is not None and (self.finished or not await self._still_waits(item_id)):
            return
        if self.finished:
            # The turn before this one, or the reconnection, failed and ended the process.
            await self._drop_waiting_messages("failed")
            return
        if self.cancelled:
            return
        if message_id is not None and not await self._still_queued(message_id):
            # The user withdrew it, or Stop took it out of the queue.
            return
        try:
            await self._events(self._status("running"))
            if self.asleep:
                await self._wake(preferences)
            await self._use_preferences(preferences)
            await self._run_instruction(instruction, command_id, item_id, attachments, message_id)
        except Exception as error:
            await self._fail(error)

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
    async def _turn_slot(self):
        async with self.turn_lock:
            self._stop_idle_timer()
            self.stopping = False
            self.turn_active = True
            try:
                yield
            finally:
                self.turn_active = False
                self._start_idle_timer()
                await self._explain_end()
                await self._look_for_work()

    async def _look_for_work(self):
        if self.on_work_waiting is None:
            return
        try:
            if await sync_to_async(next_work)(self.agent_id):
                self.on_work_waiting()
        except Exception:
            # The turn already ended well, and the work still waits.
            logger.exception("Could not look for the work of agent %s", self.agent_id)

    async def _still_queued(self, message_id):
        if message_id in self.dropped_messages:
            return False
        return await sync_to_async(is_queued)(message_id)

    async def _receive_message(self, message_id):
        """Take the message out of the queue, unless the user withdrew it in the meantime."""
        if message_id in self.dropped_messages:
            return False
        return await sync_to_async(receive_message)(
            project_id=self.project_id,
            agent_id=self.agent_id,
            session_id=self.session_id,
            event_id=message_id,
        )

    async def _drop_waiting_messages(self, reason):
        await self._discard_messages(self._take_waiting_messages(), reason)

    def _take_waiting_messages(self):
        """Take the messages that wait out of the queue. Nothing that waits runs after this, even
        before the record says so."""
        dropped = list(self.waiting_messages)
        self.dropped_messages.update(dropped)
        self.waiting_messages.clear()
        return dropped

    async def _discard_messages(self, dropped, reason):
        if not dropped:
            return
        try:
            await sync_to_async(discard_messages)(
                project_id=self.project_id,
                agent_id=self.agent_id,
                session_id=self.session_id,
                reason=reason,
                event_ids=dropped,
            )
        except Exception:
            # They do not run anyway. A restart of the backend records them.
            logger.exception("Could not discard the queued messages of session %s", self.session_id)

    async def _still_waits(self, item_id):
        return await CoordinationItem.objects.filter(
            id=item_id, status=CoordinationStatus.PENDING
        ).aexists()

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

    async def _run_instruction(
        self, instruction, command_id, item_id, attachments=(), message_id=None
    ):
        """Run a turn with the instruction and what other agents sent.

        Receiving it is the last thing that takes time, so what the user stops before is still
        pending. `message_id` is the event of the message, if it waited for its turn."""
        if message_id is not None and not await self._receive_message(message_id):
            await self._events(self._status("waiting_for_input"))
            return
        # A command of the provider only works alone, at the beginning of the message.
        alone = item_id is None and instruction.startswith("/")
        if not (alone or self.stopping or self.cancelled):
            # Git, before the transaction, in a thread of its own: it can take a while.
            activity = await sync_to_async(_others, thread_sensitive=False)(
                self.project_id, self.agent_id
            )
            received = await sync_to_async(deliver)(
                project_id=self.project_id,
                agent_id=self.agent_id,
                session_id=self.session_id,
                item_id=item_id,
                activity=activity,
            )
            if received is None:
                await self._events(self._status("waiting_for_input"))
                return
            instruction = "\n\n".join([*received, *([instruction] if instruction else [])])
        # Nothing can wait between these two, or a change in the middle would be lost.
        await self._use_preferences()
        await self._turn(instruction, command_id, item_id, attachments, message_id)

    async def _turn(self, instruction, command_id, item_id=None, attachments=(), message_id=None):
        """Run the turn, unless the user ended it while the provider was getting ready."""
        if self.cancelled:
            return
        if self.stopping or message_id in self.dropped_messages:
            await self._events(self._status("waiting_for_input"))
            return
        # From here on, Stop interrupts the turn instead of discarding its message.
        self.waiting_messages.discard(message_id)
        self.turn_running = True
        self.has_history = True
        try:
            await self._run_turn(instruction, command_id, attachments)
        finally:
            self.turn_running = False
        # A turn that failed raised. One that the user stopped or ended gives nobody work.
        if not (self.stopping or self.cancelled or self.finished):
            self._turn_completed(item_id, command_id)

    def _turn_completed(self, item_id, command_id):
        if self.on_turn_completed is None:
            return
        try:
            self.on_turn_completed(item_id, command_id)
        except Exception:
            # The turn ended well anyway.
            logger.exception("Could not follow the relationships of agent %s", self.agent_id)

    async def stop(self):
        """End the current turn and keep the conversation. The turn reports that it ended.

        Stopping again a turn that did not end interrupts it again."""
        if self.finished or self.cancelled or not self.turn_active:
            return
        if not self.stopping:
            self.stopping = True
            # Before anything waits: the turn can end meanwhile, and the next message would begin.
            dropped = self._take_waiting_messages()
            await self._events(self._activity("You stopped the agent."))
            await self._discard_messages(dropped, "stopped")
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
        self._stop_idle_timer()
        await self._drop_waiting_messages("cancelled")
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

    async def _run_turn(self, instruction, command_id, attachments=()):
        """Run one turn. `attachments` are `SentAttachment`s, the images of the user."""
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
            if not self.cancelled:
                await self._drop_waiting_messages("failed")
            self._failed()

    def _failed(self):
        if self.on_failed is None:
            return
        try:
            self.on_failed()
        except Exception:
            logger.exception("Could not report the failure of agent %s", self.agent_id)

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
        self._stop_idle_timer()
        await self._close()

    def _message(self, role, content, command_id=None, attachments=(), queued=False):
        payload = {
            "role": role,
            "content": content,
            "commandId": str(command_id) if command_id else "",
        }
        if attachments:
            payload["attachments"] = [attachment.describe() for attachment in attachments]
        if queued:
            payload["queued"] = True
        return EventInput(
            type="message.created",
            occurred_at=timezone.now(),
            command_id=str(command_id) if command_id and role == "user" else "",
            payload=payload,
            # The status of a queued message refers to it.
            event_id=uuid.uuid4(),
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

    def _context(self, used=None, maximum=None, percentage=None):
        """How full the context of the conversation is, or that it is unknown.

        Without `percentage`, it is the part of `maximum` that `used` takes. Anything that the
        provider gave wrong makes the whole reading unknown, never a guess."""
        if percentage is None and _is_count(used) and _is_count(maximum) and maximum > 0:
            percentage = used / maximum * 100
        known = all(_is_count(value) for value in (used, maximum, percentage)) and maximum > 0
        return EventInput(
            type="context.reported",
            occurred_at=timezone.now(),
            payload={
                "usedTokens": int(used) if known else None,
                "maxTokens": int(maximum) if known else None,
                "percentage": round(float(percentage), 1) if known else None,
            },
        )

    def _usage(self, tokens, estimated_cost, outcome, provider_usage):
        """What one turn used. A count or a cost that the provider gave wrong is unknown."""
        counts = {
            name: int(tokens[name]) if _is_count(tokens.get(name)) else None
            for name in TOKEN_FIELDS
        }
        return EventInput(
            type="usage.reported",
            occurred_at=timezone.now(),
            payload={
                "tokens": counts,
                "estimatedTurnCostUsd": (
                    float(estimated_cost) if _is_count(estimated_cost) else None
                ),
                "outcome": outcome,
                "providerUsage": provider_usage,
            },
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


def _is_count(value):
    # `bool` is an `int` in Python.
    if not isinstance(value, int | float) or isinstance(value, bool):
        return False
    return math.isfinite(value) and value >= 0
