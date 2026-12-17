import uuid

from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from agents.models import Agent, Approval, ApprovalStatus, RuntimeStatus, Session

from .active_session import require_no_other_active_session
from .event_writer import EventInput, append_events


@transaction.atomic
def start_simulated_session(*, project_id, agent_id, instruction, command_id, attachments=()):
    agent = Agent.objects.select_for_update().get(id=agent_id, project_id=project_id)
    if agent.provider.lower() != "simulator":
        raise ValidationError({"provider": "Only Simulator sessions are available."})
    require_no_other_active_session(agent.id)
    now = timezone.now()
    session = Session.objects.create(
        project_id=project_id,
        agent=agent,
        provider="Simulator",
        origin="simulated",
        status=RuntimeStatus.RUNNING,
        started_at=now,
    )
    append_events(
        project_id=project_id,
        agent_id=agent.id,
        session_id=session.id,
        events=[
            EventInput(type="session.started", occurred_at=now, payload={"provider": "Simulator"}),
            EventInput(
                type="session.status_changed",
                occurred_at=now,
                payload={"status": RuntimeStatus.RUNNING},
            ),
            EventInput(
                type="message.created",
                occurred_at=now,
                command_id=str(command_id),
                payload=_user_message(instruction, command_id, attachments),
            ),
            EventInput(
                type="activity.reported",
                occurred_at=now,
                payload={"summary": "Session started"},
            ),
        ],
    )
    return session


@transaction.atomic
def send_simulated_instruction(
    *, project_id, agent_id, session_id, instruction, command_id, attachments=()
):
    session = _session(project_id, agent_id, session_id)
    if session.status in {
        RuntimeStatus.CANCELLING,
        RuntimeStatus.CANCELLED,
        RuntimeStatus.COMPLETED,
        RuntimeStatus.FAILED,
    }:
        raise ValidationError({"session": "This session cannot accept instructions."})
    now = timezone.now()
    events = [
        EventInput(
            type="message.created",
            occurred_at=now,
            command_id=str(command_id),
            payload=_user_message(instruction, command_id, attachments),
        ),
        EventInput(
            type="session.status_changed",
            occurred_at=now,
            payload={"status": RuntimeStatus.RUNNING},
        ),
        EventInput(
            type="activity.reported",
            occurred_at=now,
            payload={"summary": f"Processing instruction: {instruction}"},
        ),
    ]
    if "approval" in instruction.lower():
        approval_id = uuid.uuid4()
        events.extend(
            [
                EventInput(
                    type="approval.requested",
                    occurred_at=now,
                    payload={
                        "approvalId": str(approval_id),
                        "title": "Approval required",
                        "summary": instruction,
                    },
                ),
                EventInput(
                    type="session.status_changed",
                    occurred_at=now,
                    payload={"status": RuntimeStatus.WAITING_FOR_APPROVAL},
                ),
            ]
        )
    append_events(
        project_id=project_id,
        agent_id=agent_id,
        session_id=session_id,
        events=events,
    )


@transaction.atomic
def stop_simulated_session(*, project_id, agent_id, session_id):
    session = _session(project_id, agent_id, session_id)
    if session.status not in {
        RuntimeStatus.STARTING,
        RuntimeStatus.RUNNING,
        RuntimeStatus.WAITING_FOR_APPROVAL,
    }:
        raise ValidationError({"session": "This agent is not working."})
    now = timezone.now()
    append_events(
        project_id=project_id,
        agent_id=agent_id,
        session_id=session_id,
        events=[
            EventInput(
                type="activity.reported",
                occurred_at=now,
                payload={"summary": "You stopped the agent."},
            ),
            EventInput(
                type="session.status_changed",
                occurred_at=now,
                payload={"status": RuntimeStatus.WAITING_FOR_INPUT},
            ),
        ],
    )


@transaction.atomic
def cancel_simulated_session(*, project_id, agent_id, session_id, command_id):
    session = _session(project_id, agent_id, session_id)
    if session.status == RuntimeStatus.CANCELLED:
        return
    if session.status in {RuntimeStatus.COMPLETED, RuntimeStatus.FAILED}:
        raise ValidationError({"session": "This session has already finished."})
    now = timezone.now()
    append_events(
        project_id=project_id,
        agent_id=agent_id,
        session_id=session_id,
        events=[
            EventInput(
                type="session.status_changed",
                occurred_at=now,
                payload={"status": RuntimeStatus.CANCELLING},
            ),
            EventInput(
                type="session.status_changed",
                occurred_at=now,
                payload={"status": RuntimeStatus.CANCELLED},
            ),
            EventInput(
                type="session.cancelled",
                occurred_at=now,
                command_id=str(command_id),
            ),
        ],
    )


@transaction.atomic
def resolve_simulated_approval(
    *, project_id, agent_id, session_id, approval_id, resolution, command_id
):
    _session(project_id, agent_id, session_id)
    if resolution not in {ApprovalStatus.APPROVED, ApprovalStatus.REJECTED}:
        raise ValidationError({"resolution": "Resolution must be approved or rejected."})
    approval = Approval.objects.select_for_update().get(
        id=approval_id,
        project_id=project_id,
        agent_id=agent_id,
        session_id=session_id,
        status=ApprovalStatus.PENDING,
    )
    now = timezone.now()
    next_status = (
        RuntimeStatus.RUNNING
        if resolution == ApprovalStatus.APPROVED
        else RuntimeStatus.WAITING_FOR_INPUT
    )
    append_events(
        project_id=project_id,
        agent_id=agent_id,
        session_id=session_id,
        events=[
            EventInput(
                type="approval.resolved",
                occurred_at=now,
                command_id=str(command_id),
                payload={"approvalId": str(approval.id), "resolution": resolution},
            ),
            EventInput(
                type="session.status_changed",
                occurred_at=now,
                payload={"status": next_status},
            ),
        ],
    )


def _session(project_id, agent_id, session_id):
    return Session.objects.select_for_update().get(
        id=session_id,
        project_id=project_id,
        agent_id=agent_id,
        provider="Simulator",
    )


def _user_message(instruction, command_id, attachments):
    payload = {"role": "user", "content": instruction, "commandId": str(command_id)}
    if attachments:
        payload["attachments"] = [attachment.describe() for attachment in attachments]
    return payload
