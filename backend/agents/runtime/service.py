from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from agents.models import Agent, Approval, ApprovalStatus, RuntimeStatus, Session
from agents.services.event_writer import EventInput, append_events
from agents.services.runtime_simulator import (
    cancel_simulated_session,
    resolve_simulated_approval,
    send_simulated_instruction,
    start_simulated_session,
)

from .availability import claude_code_availability, codex_availability
from .claude_code import ClaudeCodeProvider
from .codex_app_server import CodexAppServerProvider
from .supervisor import supervisor


@transaction.atomic
def start_session(*, project_id, agent_id, instruction, command_id):
    agent = (
        Agent.objects.select_for_update()
        .select_related("repository")
        .get(id=agent_id, project_id=project_id)
    )
    if agent.provider.lower() == "simulator":
        return start_simulated_session(
            project_id=project_id,
            agent_id=agent_id,
            instruction=instruction,
            command_id=command_id,
        )
    provider_name = agent.provider.lower()
    if provider_name not in {"claude code", "codex"}:
        raise ValidationError({"provider": "This runtime provider is not supported."})
    availability = (
        claude_code_availability() if provider_name == "claude code" else codex_availability()
    )
    if not availability.available or not availability.authenticated:
        reason = availability.reason or f"{agent.provider} is unavailable."
        raise ValidationError({"provider": reason})
    if not agent.repository or not agent.repository.local_path:
        reason = f"{agent.provider} requires a local codebase location."
        raise ValidationError({"repository": reason})
    session = Session.objects.create(
        project_id=project_id,
        agent=agent,
        provider=agent.provider,
        origin="live",
        status=RuntimeStatus.STARTING,
        started_at=timezone.now(),
    )
    provider_class = (
        ClaudeCodeProvider if provider_name == "claude code" else CodexAppServerProvider
    )
    provider = provider_class(
        session.id,
        project_id,
        agent.id,
        agent.repository.local_path,
        model=agent.model or None,
        reasoning_effort=agent.reasoning_effort or None,
        approval_mode=agent.approval_mode,
    )
    supervisor.register(session.id, provider)
    transaction.on_commit(
        lambda: supervisor.submit(provider.start(instruction, command_id))
    )
    return session


def send_instruction(*, project_id, agent_id, session_id, instruction, command_id):
    session = Session.objects.get(id=session_id, project_id=project_id, agent_id=agent_id)
    if session.provider.lower() == "simulator":
        return send_simulated_instruction(
            project_id=project_id,
            agent_id=agent_id,
            session_id=session_id,
            instruction=instruction,
            command_id=command_id,
        )
    if session.status not in {RuntimeStatus.WAITING_FOR_INPUT, RuntimeStatus.RUNNING}:
        raise ValidationError({"session": "This session cannot accept instructions."})
    provider = _connected_provider(session_id)
    supervisor.submit(provider.send(instruction, command_id))


def resume_session(*, project_id, agent_id, session_id, instruction, command_id):
    session = Session.objects.select_related("agent__repository").get(
        id=session_id, project_id=project_id, agent_id=agent_id
    )
    if session.provider.lower() not in {"claude code", "codex"} or not session.provider_session_id:
        raise ValidationError({"session": "This session cannot be resumed."})
    if not session.agent.repository or not session.agent.repository.local_path:
        raise ValidationError({"repository": "The local codebase is unavailable."})
    provider_class = (
        ClaudeCodeProvider
        if session.provider.lower() == "claude code"
        else CodexAppServerProvider
    )
    provider = provider_class(
        session.id,
        project_id,
        agent_id,
        session.agent.repository.local_path,
        model=session.agent.model or None,
        reasoning_effort=session.agent.reasoning_effort or None,
        approval_mode=session.agent.approval_mode,
    )
    supervisor.register(session.id, provider)
    supervisor.submit(provider.start(instruction, command_id, session.provider_session_id))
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
    provider = _connected_provider(session_id)
    supervisor.submit(provider.cancel())


@transaction.atomic
def resolve_approval(
    *, project_id, agent_id, session_id, approval_id, resolution, command_id
):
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
        lambda: supervisor.submit(provider.resolve_approval(approval_id, resolution))
    )


def _connected_provider(session_id):
    provider = supervisor.get(session_id)
    if provider is None:
        raise ValidationError({"session": "The provider process is not connected."})
    return provider
