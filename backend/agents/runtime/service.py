from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from agents.models import Agent, Approval, ApprovalStatus, RuntimeStatus, Session
from agents.models.session import TERMINAL_RUNTIME_STATUSES
from agents.services.event_writer import EventInput, append_events
from agents.services.runtime_simulator import (
    cancel_simulated_session,
    resolve_simulated_approval,
    send_simulated_instruction,
    start_simulated_session,
)

from .availability import claude_code_availability, codex_availability
from .base import resolve_codebase
from .claude_code import ClaudeCodeProvider
from .codex_app_server import CodexAppServerProvider
from .supervisor import supervisor

LIVE_PROVIDERS = {"claude code": ClaudeCodeProvider, "codex": CodexAppServerProvider}


def start_session(*, project_id, agent_id, instruction, command_id):
    agent = Agent.objects.select_related("repository").get(id=agent_id, project_id=project_id)
    if agent.provider.lower() == "simulator":
        return start_simulated_session(
            project_id=project_id,
            agent_id=agent_id,
            instruction=instruction,
            command_id=command_id,
        )
    # These checks run provider CLIs and can take seconds: never inside a transaction, which
    # would hold the database write lock and stop every other agent.
    _require_available_provider(agent)
    _require_codebase(agent)
    session = Session.objects.create(
        project_id=project_id,
        agent=agent,
        provider=agent.provider,
        origin="live",
        status=RuntimeStatus.STARTING,
        started_at=timezone.now(),
    )
    provider, _created = _connect(session)
    supervisor.submit(provider, provider.start(instruction, command_id))
    return session


def send_instruction(*, project_id, agent_id, session_id, instruction, command_id):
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
        )
    provider = supervisor.get(session_id)
    if provider is None and session.status not in TERMINAL_RUNTIME_STATUSES:
        # Its process ended with a previous run of the backend, but the conversation did not.
        provider, created = _connect(session, resume=True)
        if created:
            coroutine = provider.start(instruction, command_id, session.provider_session_id)
            supervisor.submit(provider, coroutine)
            return
    elif not _accepts_instructions(session):
        raise ValidationError({"session": "This session cannot accept instructions."})
    supervisor.submit(provider, provider.send(instruction, command_id, session.agent.model or None))


def resume_session(*, project_id, agent_id, session_id, instruction, command_id):
    session = Session.objects.select_related("agent__repository").get(
        id=session_id, project_id=project_id, agent_id=agent_id
    )
    # The stored status can be older than a resume that is already under way.
    provider, created = _connect(session, resume=True)
    if not created:
        raise ValidationError({"session": "This session is already connected."})
    coroutine = provider.start(instruction, command_id, session.provider_session_id)
    supervisor.submit(provider, coroutine)
    return session


def cancel_session(*, project_id, agent_id, session_id, command_id):
    session = Session.objects.get(id=session_id, project_id=project_id, agent_id=agent_id)
    if session.provider.lower() == "simulator":
        return cancel_simulated_session(
            project_id=project_id,
            agent_id=agent_id,
            session_id=session_id,
            command_id=command_id,
        )
    if session.status in TERMINAL_RUNTIME_STATUSES:
        raise ValidationError({"session": "This session has already finished."})
    provider = supervisor.get(session_id)
    if provider is not None:
        supervisor.submit(provider, provider.cancel())
        return
    # Its process ended with a previous run of the backend, so only the record is left to close.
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


def _connected_provider(session_id):
    provider = supervisor.get(session_id)
    if provider is None:
        raise ValidationError({"session": "The provider process is not connected."})
    return provider


def _require_available_provider(agent):
    name = agent.provider.lower()
    if name not in LIVE_PROVIDERS:
        raise ValidationError({"provider": "This runtime provider is not supported."})
    availability = claude_code_availability() if name == "claude code" else codex_availability()
    if not availability.available or not availability.authenticated:
        reason = availability.reason or f"{agent.provider} is unavailable."
        raise ValidationError({"provider": reason})


def _require_codebase(agent):
    if not agent.repository or not agent.repository.local_path:
        reason = f"{agent.provider} requires a local codebase location."
        raise ValidationError({"repository": reason})
    try:
        resolve_codebase(agent.repository.local_path)
    except ValueError as error:
        raise ValidationError({"repository": str(error)}) from error


def _accepts_instructions(session):
    if session.status == RuntimeStatus.STARTING:
        # A conversation that is reopening takes more messages. They run in order.
        return bool(session.provider_session_id)
    return session.status in {RuntimeStatus.WAITING_FOR_INPUT, RuntimeStatus.RUNNING}


def _connect(session, resume=False):
    """Return the provider of the session and whether it is new and still has to start."""
    agent = session.agent
    if resume:
        if session.provider.lower() not in LIVE_PROVIDERS or not session.provider_session_id:
            raise ValidationError({"session": "This session cannot be resumed."})
        _require_codebase(agent)

    def create():
        return LIVE_PROVIDERS[session.provider.lower()](
            session.id,
            session.project_id,
            agent.id,
            agent.repository.local_path,
            model=agent.model or None,
            reasoning_effort=agent.reasoning_effort or None,
            approval_mode=agent.approval_mode,
        )

    return supervisor.connect(session.id, create)
