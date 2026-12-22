import logging
import threading
import uuid
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, wait

from django.core.exceptions import ValidationError
from django.db import connection, transaction
from django.utils import timezone

from agents.models import (
    Agent,
    Approval,
    ApprovalStatus,
    CoordinationItem,
    CoordinationKind,
    CoordinationStatus,
    Question,
    QuestionStatus,
    RuntimeStatus,
    Session,
)
from agents.models.session import TERMINAL_RUNTIME_STATUSES
from agents.services.active_session import require_no_other_active_session
from agents.services.brainbro import memory_for
from agents.services.coordination import is_return, next_work, report_waiting
from agents.services.event_writer import EventInput, append_events
from agents.services.relationships import follow_relationships
from agents.services.runtime_simulator import (
    cancel_simulated_session,
    resolve_simulated_approval,
    send_simulated_instruction,
    start_simulated_session,
    stop_simulated_session,
)
from agents.services.waiting import gathers
from agents.services.workspace import (
    begin_from_base_after_close,
    open_workspace,
    restore_worktree,
)

from .preferences import Preferences
from .questions import QuestionReply, check_answers, recorded_answers
from .registry import provider_adapter
from .supervisor import supervisor

logger = logging.getLogger(__name__)

# An idle provider closes in a moment, but it can use all of its own timeouts.
CLOSE_TIMEOUT_SECONDS = 20

# Open sessions where the agent is not doing anything.
IDLE_STATUSES = {RuntimeStatus.WAITING_FOR_INPUT, RuntimeStatus.DISCONNECTED}

PREFERENCE_FIELDS = ["model", "reasoning_effort", "approval_mode"]

# Two changes at once reach the provider in the order in which they were saved.
_preferences_lock = threading.Lock()

# Starting an agent can take seconds, and its provider cannot wait for it.
_deliveries = ThreadPoolExecutor(max_workers=4, thread_name_prefix="deliveries")
_delivery_locks = defaultdict(threading.Lock)


def start_session(*, project_id, agent_id, instruction, command_id, item_id=None, attachments=()):
    """Start a conversation with an instruction, or with the work that another agent sent.

    `attachments` are `SentAttachment`s, already saved."""
    agent = Agent.objects.select_related("repository").get(id=agent_id, project_id=project_id)
    if agent.provider.lower() == "simulator":
        return start_simulated_session(
            project_id=project_id,
            agent_id=agent_id,
            instruction=instruction,
            command_id=command_id,
            attachments=attachments,
        )
    # Before the slow checks, to answer at once. It counts again when the session is created.
    require_no_other_active_session(agent.id)
    # These run provider CLIs and Git, and can take seconds: never inside a transaction, which
    # would hold the database write lock and stop every other agent.
    _require_available_provider(agent)
    open_workspace(agent, new_conversation=True)
    with transaction.atomic():
        require_no_other_active_session(agent.id)
        session = Session.objects.create(
            project_id=project_id,
            agent=agent,
            provider=agent.provider,
            origin="live",
            status=RuntimeStatus.STARTING,
            started_at=timezone.now(),
        )
    # The folder can change during the checks, but not once the project has an open session.
    agent.repository.refresh_from_db()
    _connect(session, instruction, command_id, item_id=item_id, attachments=attachments)
    return session


def send_instruction(
    *, project_id, agent_id, session_id, instruction, command_id, item_id=None, attachments=()
):
    # Before the session: a provider records the final status and then finishes, so without one the
    # status read next is up to date, and a conversation that was just closed does not reopen.
    provider = supervisor.get(session_id)
    session = Session.objects.select_related("agent__repository").get(
        id=session_id, project_id=project_id, agent_id=agent_id
    )
    if session.provider.lower() == "simulator":
        return send_simulated_instruction(
            project_id=project_id,
            agent_id=agent_id,
            session_id=session_id,
            instruction=instruction,
            command_id=command_id,
            attachments=attachments,
        )
    if provider is None and session.status not in TERMINAL_RUNTIME_STATUSES:
        # Its process ended, with a failure or with the backend, but the conversation did not.
        _require_resumable(session)
        provider, created = _connect(
            session, instruction, command_id, resume=True, item_id=item_id, attachments=attachments
        )
        if created:
            return
    elif (
        session.status == RuntimeStatus.WAITING_FOR_APPROVAL
        # Only the user answers the questions.
        and item_id is None
        # A turn that is being stopped no longer listens, and the message would be lost.
        and not provider.stopping
        and _answer_with_message(session, instruction, command_id, attachments)
    ):
        return
    elif not _accepts_instructions(session):
        raise ValidationError({"session": "This session cannot accept instructions."})
    if provider.asleep:
        # Its folder can be gone since its process closed. Here the user can still create it again.
        open_workspace(session.agent)
    # They can change while another request opens the provider, which then already has them.
    session.agent.refresh_from_db(fields=PREFERENCE_FIELDS)
    preferences = Preferences.of(session.agent)
    supervisor.submit(
        provider,
        provider.send(
            instruction, command_id, preferences, item_id=item_id, attachments=attachments
        ),
    )


def deliver_work(*, project_id, agent_id, by_user=False, item_id=None):
    """Give a free agent the oldest handoff or review that waits for it, or `item_id` when the user
    wants that one now, even if it waits for more work.

    Does nothing if it is not free: its provider calls again when the turn ends. After a failure it
    only starts again because of the user, or it could fail for ever."""
    with _delivery_locks[agent_id]:
        item = _chosen_work(agent_id, item_id) if item_id else next_work(agent_id)
        if item is None:
            # It can wait for work that is not going to come.
            report_waiting(project_id=project_id, agent_id=agent_id)
            return
        sessions = Session.objects.for_project(project_id).filter(agent_id=agent_id)
        session = sessions.exclude(status__in=TERMINAL_RUNTIME_STATUSES).first()
        # The text comes from the item, when its turn begins.
        command = {
            "project_id": project_id,
            "agent_id": agent_id,
            "instruction": "",
            "command_id": item.id,
            "item_id": item.id,
        }
        if session is not None and _wants_new_conversation(item):
            # The work waits until the conversation is closed, and the delivery that follows the
            # close gives it a conversation of its own.
            if session.status not in IDLE_STATUSES or _close_for_work(session):
                return
            session = None
        if session is not None:
            if session.status == RuntimeStatus.WAITING_FOR_INPUT:
                send_instruction(session_id=session.id, **command)
            return
        last = sessions.order_by("-ended_at", "id").first()
        if by_user or last is None or last.status != RuntimeStatus.FAILED:
            start_session(**command)


def _chosen_work(agent_id, item_id):
    return (
        CoordinationItem.objects.filter(
            id=item_id, recipient_id=agent_id, status=CoordinationStatus.PENDING
        )
        .exclude(kind=CoordinationKind.MESSAGE)
        .select_related("recipient", "relationship")
        .first()
    )


def _wants_new_conversation(item):
    # The changes that a cycle asks for are of the work that the agent has open.
    return item.recipient.new_conversation_per_task and not is_return(item)


def _close_for_work(session):
    """End an idle conversation so the next task starts a new one.

    Returns True while its provider is still closing: the work is delivered when it ends."""
    future = cancel_session(
        project_id=session.project_id,
        agent_id=session.agent_id,
        session_id=session.id,
        command_id=uuid.uuid4(),
    )
    if future is None:
        return False
    future.add_done_callback(
        lambda _done: _deliveries.submit(
            _deliver_after_close, session.project_id, session.agent_id, session.id
        )
    )
    return True


def _deliver_after_close(project_id, agent_id, session_id):
    """Give the agent its work once the conversation closed for it. If it did not close, the work
    waits for the end of its next turn, instead of trying to close it for ever."""
    try:
        closed = Session.objects.filter(
            id=session_id, project_id=project_id, status__in=TERMINAL_RUNTIME_STATUSES
        ).exists()
        if closed:
            deliver_work(project_id=project_id, agent_id=agent_id)
        else:
            logger.warning("Work waits for agent %s: its conversation did not close", agent_id)
    except ValidationError as error:
        logger.warning("Work still waits for agent %s: %s", agent_id, " ".join(error.messages))
    except Exception:
        logger.exception("Could not give its work to agent %s", agent_id)
    finally:
        connection.close()


def deliver_work_soon(project_id, agent_id):
    """Like `deliver_work`, without waiting. If it fails, the work still waits."""

    def run():
        try:
            deliver_work(project_id=project_id, agent_id=agent_id)
        except ValidationError as error:
            logger.warning("Work still waits for agent %s: %s", agent_id, " ".join(error.messages))
        except Exception:
            logger.exception("Could not give its work to agent %s", agent_id)
        finally:
            connection.close()

    return _deliveries.submit(run)


def follow_relationships_soon(*, project_id, agent_id, session_id, item_id, command_id):
    """Send what the relationships of an agent ask for after its turn, without waiting: it runs
    Git. The agents that get a handoff or a review start when they are free."""

    def run():
        try:
            sent = follow_relationships(
                project_id=project_id,
                agent_id=agent_id,
                session_id=session_id,
                command_id=command_id,
                item_id=item_id,
            )
            work = [item for item in sent if item.kind != CoordinationKind.MESSAGE]
            for recipient_id in {item.recipient_id for item in work}:
                deliver_work_soon(project_id, recipient_id)
            # The turn can have settled or stopped what other agents wait for: a review that said
            # that the work is right, a cycle that stopped, or work that was rejected.
            chains = {item.chain for item in sent} | set(
                CoordinationItem.objects.filter(id=item_id).values_list("chain", flat=True)
            )
            deliver_waiting_soon(project_id, chains, skip={item.recipient_id for item in work})
        except Exception:
            logger.exception("Could not follow the relationships of agent %s", agent_id)
        finally:
            connection.close()

    return _deliveries.submit(run)


def deliver_waiting_soon(project_id, chains, skip=()):
    """Look again at the agents that wait for more work of these chains."""
    held = (
        CoordinationItem.objects.for_project(project_id)
        .filter(chain__in=[chain for chain in chains if chain], status=CoordinationStatus.PENDING)
        .exclude(recipient_id__in=skip)
        .select_related("recipient", "relationship")
    )
    for agent_id in {item.recipient_id for item in held if gathers(item)}:
        deliver_work_soon(project_id, agent_id)


def waiting_after_failure_soon(project_id, agent_id):
    """An agent failed: the ones that wait for the work of its chains learn it."""

    def run():
        try:
            chains = (
                CoordinationItem.objects.for_project(project_id)
                .filter(
                    recipient_id=agent_id,
                    status__in=(CoordinationStatus.DELIVERED, CoordinationStatus.ACCEPTED),
                )
                .values_list("chain", flat=True)
            )
            deliver_waiting_soon(project_id, set(chains))
        except Exception:
            logger.exception("Could not look at the work that waits for agent %s", agent_id)
        finally:
            connection.close()

    return _deliveries.submit(run)


def deliver_all_work():
    """Give every agent what was waiting when the backend stopped. No agent had received it."""
    waiting = CoordinationItem.objects.filter(
        status=CoordinationStatus.PENDING, recipient__isnull=False
    ).exclude(kind=CoordinationKind.MESSAGE)
    for project_id, agent_id in set(waiting.values_list("project_id", "recipient_id")):
        deliver_work_soon(project_id, agent_id)


def apply_preferences(agent):
    """Tell the open conversations of an agent that its preferences changed."""
    sessions = Session.objects.for_project(agent.project_id).filter(agent_id=agent.id)
    open_sessions = sessions.exclude(status__in=TERMINAL_RUNTIME_STATUSES)
    with _preferences_lock:
        # Another request can have saved newer ones after this one.
        saved = Agent.objects.for_project(agent.project_id).filter(id=agent.id).first()
        if saved is None:
            return
        for session_id in open_sessions.values_list("id", flat=True):
            provider = supervisor.get(session_id)
            if provider is not None:
                supervisor.submit(provider, provider.choose_preferences(Preferences.of(saved)))


def resume_session(*, project_id, agent_id, session_id, instruction, command_id, attachments=()):
    session = Session.objects.select_related("agent__repository").get(
        id=session_id, project_id=project_id, agent_id=agent_id
    )
    _require_resumable(session)
    already_connected = ValidationError({"session": "This session is already connected."})
    # A provider that is closing records the final status first, and it must not reopen yet.
    if supervisor.get(session_id) is not None:
        raise already_connected
    _reopen(session, RuntimeStatus.STARTING)
    # Another request can have connected it in the meantime.
    _provider, created = _connect(
        session, instruction, command_id, resume=True, attachments=attachments
    )
    if not created:
        raise already_connected
    return session


def reopen_session(*, project_id, agent_id, session_id):
    """Make a conversation that ended the current one of its agent, and close the one it had.

    Its provider opens with the next message."""
    session = Session.objects.select_related("agent__repository").get(
        id=session_id, project_id=project_id, agent_id=agent_id
    )
    if session.status not in TERMINAL_RUNTIME_STATUSES:
        raise ValidationError({"session": "This conversation is already open."})
    _require_resumable(session)
    close_idle_sessions(project_id=project_id, agent_id=agent_id)
    _reopen(session, RuntimeStatus.WAITING_FOR_INPUT)
    return session


@transaction.atomic
def _reopen(session, status):
    """Make a session that ended the active one of its agent, before its provider opens."""
    require_no_other_active_session(session.agent_id, session.id)
    session.refresh_from_db(fields=["status"])
    if session.status not in TERMINAL_RUNTIME_STATUSES:
        return
    append_events(
        project_id=session.project_id,
        agent_id=session.agent_id,
        session_id=session.id,
        events=[
            EventInput(
                type="session.status_changed",
                occurred_at=timezone.now(),
                payload={"status": status},
            )
        ],
    )
    session.refresh_from_db(fields=["status", "ended_at"])


def stop_session(*, project_id, agent_id, session_id):
    """Stop what the agent is doing. The conversation stays open."""
    session = Session.objects.get(id=session_id, project_id=project_id, agent_id=agent_id)
    if session.provider.lower() == "simulator":
        stop_simulated_session(project_id=project_id, agent_id=agent_id, session_id=session_id)
        return
    provider = supervisor.get(session_id)
    if provider is None or session.status not in {
        RuntimeStatus.STARTING,
        RuntimeStatus.RUNNING,
        RuntimeStatus.WAITING_FOR_APPROVAL,
    }:
        raise ValidationError({"session": "This agent is not working."})
    supervisor.submit(provider, provider.stop())


def close_idle_sessions(*, project_id, agent_id=None):
    """End the conversations of an agent, or of a whole project, and wait for them to close.

    If any of the sessions is working it closes none, because nothing can be removed."""
    sessions = Session.objects.for_project(project_id).exclude(status__in=TERMINAL_RUNTIME_STATUSES)
    if agent_id is not None:
        sessions = sessions.filter(agent_id=agent_id)
    open_sessions = list(sessions.values_list("id", "agent_id", "status"))
    if any(status not in IDLE_STATUSES for _, _, status in open_sessions):
        return
    # All at once: while one closes, which takes seconds, another agent could begin to work.
    closing = []
    for session_id, owner_id, _ in open_sessions:
        try:
            future = cancel_session(
                project_id=project_id,
                agent_id=owner_id,
                session_id=session_id,
                command_id=uuid.uuid4(),
            )
        except ValidationError:
            # It finished in the meantime.
            continue
        if future is not None:
            closing.append(future)
    # The supervisor logs the ones that fail. If a session is still open, the removal says so.
    if wait(closing, timeout=CLOSE_TIMEOUT_SECONDS).not_done:
        reason = "The conversation is taking too long to close. Try again."
        raise ValidationError({"session": reason})


def restore_workspace(*, project_id, agent_id):
    """Create again the folder of an agent, which was deleted, and return the agent."""
    agent = Agent.objects.select_related("repository").get(id=agent_id, project_id=project_id)
    active = Session.objects.for_project(project_id).filter(agent_id=agent_id)
    for session in active.exclude(status__in=TERMINAL_RUNTIME_STATUSES):
        if session.status not in IDLE_STATUSES:
            raise ValidationError({"workspace": "Stop this agent before creating its folder."})
        provider = supervisor.get(session.id)
        if provider is not None:
            # Its process is still in the folder that was deleted, and would not see the new one.
            closing = [supervisor.submit(provider, provider.release())]
            if wait(closing, timeout=CLOSE_TIMEOUT_SECONDS).not_done:
                reason = "The conversation is taking too long to close. Try again."
                raise ValidationError({"session": reason})
    restore_worktree(agent)
    return agent


def close_conversation(*, project_id, agent_id, session_id, command_id):
    """End the conversation, as New conversation does. Once its provider process left the folder,
    move the worktree to its base, so the interface stops showing the branch of the last one."""
    future = cancel_session(
        project_id=project_id, agent_id=agent_id, session_id=session_id, command_id=command_id
    )
    if future is None:
        _deliveries.submit(_begin_from_base_after_close, project_id, agent_id, session_id)
    else:
        future.add_done_callback(
            lambda _done: _deliveries.submit(
                _begin_from_base_after_close, project_id, agent_id, session_id
            )
        )


def _begin_from_base_after_close(project_id, agent_id, session_id):
    """If the conversation did not close, its next one moves the worktree when it begins."""
    try:
        closed = Session.objects.filter(
            id=session_id, project_id=project_id, status__in=TERMINAL_RUNTIME_STATUSES
        ).exists()
        if closed:
            agent = Agent.objects.select_related("repository").get(
                id=agent_id, project_id=project_id
            )
            begin_from_base_after_close(agent)
    except Exception:
        logger.exception("Could not move agent %s to its base", agent_id)
    finally:
        connection.close()


def cancel_session(*, project_id, agent_id, session_id, command_id):
    """End the conversation. Returns a future when a provider process has to close first."""
    session = Session.objects.get(id=session_id, project_id=project_id, agent_id=agent_id)
    if session.provider.lower() == "simulator":
        cancel_simulated_session(
            project_id=project_id,
            agent_id=agent_id,
            session_id=session_id,
            command_id=command_id,
        )
        return None
    if session.status in TERMINAL_RUNTIME_STATUSES:
        raise ValidationError({"session": "This session has already finished."})
    provider = supervisor.get(session_id)
    if provider is not None:
        return supervisor.submit(provider, provider.cancel())
    # Its process ended, with a failure or with the backend, so only the record is left to close.
    now = timezone.now()
    append_events(
        project_id=project_id,
        agent_id=agent_id,
        session_id=session_id,
        events=[
            EventInput(type="session.cancelled", occurred_at=now, command_id=str(command_id)),
            EventInput(
                type="session.status_changed",
                occurred_at=now,
                payload={"status": RuntimeStatus.CANCELLED},
            ),
        ],
    )
    return None


@transaction.atomic
def resolve_approval(*, project_id, agent_id, session_id, approval_id, resolution, command_id):
    session = Session.objects.get(id=session_id, project_id=project_id, agent_id=agent_id)
    if session.provider.lower() == "simulator":
        return resolve_simulated_approval(
            project_id=project_id,
            agent_id=agent_id,
            session_id=session_id,
            approval_id=approval_id,
            resolution=resolution,
            command_id=command_id,
        )
    Approval.objects.select_for_update().get(
        id=approval_id,
        project_id=project_id,
        agent_id=agent_id,
        session_id=session_id,
        status=ApprovalStatus.PENDING,
    )
    append_events(
        project_id=project_id,
        agent_id=agent_id,
        session_id=session_id,
        events=[
            EventInput(
                type="approval.resolved",
                occurred_at=timezone.now(),
                command_id=str(command_id),
                payload={"approvalId": str(approval_id), "resolution": resolution},
            )
        ],
    )
    provider = _connected_provider(session_id)
    transaction.on_commit(
        lambda: supervisor.submit(provider, provider.resolve_approval(approval_id, resolution))
    )


@transaction.atomic
def resolve_question(
    *, project_id, agent_id, session_id, question_id, resolution, command_id, answers=()
):
    """Answer the questions, with a list for each one, or skip them."""
    pending = (
        Question.objects.select_for_update()
        .select_related("session", "requested_event")
        .get(
            id=question_id,
            project_id=project_id,
            agent_id=agent_id,
            session_id=session_id,
            status=QuestionStatus.PENDING,
        )
    )
    reply = QuestionReply()
    payload = {}
    if resolution == QuestionStatus.ANSWERED:
        questions = pending.requested_event.payload["questions"]
        reply = QuestionReply(answers=check_answers(questions, answers))
        payload["answers"] = recorded_answers(questions, reply.answers)
    _resolve_question(pending, resolution, payload, reply, command_id)


@transaction.atomic
def _answer_with_message(session, instruction, command_id, attachments=()):
    """Answer the oldest pending question with a message. Returns False when there is none.

    An answer is only text, so a message with files cannot be one."""
    pending = (
        Question.objects.select_for_update()
        .select_related("session", "requested_event")
        .filter(session=session, status=QuestionStatus.PENDING)
        .order_by("requested_at", "id")
        .first()
    )
    if pending is None:
        return False
    if any(item["isSecret"] for item in pending.requested_event.payload["questions"]):
        # A message is stored as it was written, and a secret answer must never be stored.
        raise ValidationError({"instruction": "Answer the secret question in its card."})
    if attachments:
        raise ValidationError(
            {"attachments": "Answer the question of the agent before you send files."}
        )
    message = EventInput(
        type="message.created",
        occurred_at=timezone.now(),
        command_id=str(command_id),
        payload={"role": "user", "content": instruction, "commandId": str(command_id)},
    )
    _resolve_question(
        pending,
        QuestionStatus.ANSWERED,
        {"response": instruction},
        QuestionReply(response=instruction),
        command_id,
        message,
    )
    return True


def _resolve_question(pending, resolution, payload, reply, command_id, *events):
    session = pending.session
    append_events(
        project_id=session.project_id,
        agent_id=session.agent_id,
        session_id=session.id,
        events=[
            EventInput(
                type="question.resolved",
                occurred_at=timezone.now(),
                command_id=str(command_id),
                payload={"questionId": str(pending.id), "resolution": resolution, **payload},
            ),
            *events,
        ],
    )
    provider = _connected_provider(session.id)
    transaction.on_commit(
        lambda: supervisor.submit(provider, provider.resolve_question(pending.id, reply))
    )


def _connected_provider(session_id):
    provider = supervisor.get(session_id)
    if provider is None:
        raise ValidationError({"session": "The provider process is not connected."})
    return provider


def _require_available_provider(agent):
    adapter = provider_adapter(agent.provider)
    if adapter is None:
        raise ValidationError({"provider": "This runtime provider is not supported."})
    availability = adapter.availability()
    if not availability.available or not availability.authenticated:
        reason = availability.reason or f"{agent.provider} is unavailable."
        raise ValidationError({"provider": reason})


def _require_resumable(session):
    if provider_adapter(session.provider) is None or not session.provider_session_id:
        raise ValidationError({"session": "This session cannot be resumed."})
    open_workspace(session.agent)


def _accepts_instructions(session):
    if session.status in {RuntimeStatus.STARTING, RuntimeStatus.DISCONNECTED}:
        # A conversation that is reopening takes more messages. They run in order. It is still
        # disconnected until its provider begins.
        return bool(session.provider_session_id)
    return session.status in {RuntimeStatus.WAITING_FOR_INPUT, RuntimeStatus.RUNNING}


def _connect(session, instruction, command_id, resume=False, item_id=None, attachments=()):
    """Return the provider of the session and whether it is new.

    Only a new one takes the instruction."""
    agent = session.agent

    def create():
        # They can change during the checks of the provider. From here on, `apply_preferences`
        # waits for this provider and finds it.
        agent.refresh_from_db(fields=PREFERENCE_FIELDS)
        provider = provider_adapter(session.provider).session_provider(
            session.id,
            session.project_id,
            agent.id,
            agent.working_folder,
            Preferences.of(agent),
            memory=memory_for(session.project_id),
        )
        provider.on_work_waiting = lambda: deliver_work_soon(session.project_id, agent.id)
        provider.on_turn_completed = lambda item_id, command_id: follow_relationships_soon(
            project_id=session.project_id,
            agent_id=agent.id,
            session_id=session.id,
            item_id=item_id,
            command_id=command_id,
        )
        provider.on_failed = lambda: waiting_after_failure_soon(session.project_id, agent.id)
        return provider

    def start(provider):
        resume_id = session.provider_session_id if resume else None
        return provider.start(instruction, command_id, resume_id, item_id, attachments)

    return supervisor.connect(session.id, create, start)
