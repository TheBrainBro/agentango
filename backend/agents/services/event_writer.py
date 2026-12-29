import math
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from uuid import UUID

from django.core.exceptions import ValidationError
from django.db import transaction

from agents.models import (
    Approval,
    ApprovalStatus,
    DataOrigin,
    Event,
    Message,
    MessageRole,
    MessageStatus,
    ProjectEventCursor,
    Question,
    QuestionStatus,
    Session,
    TurnOutcome,
    TurnUsage,
)
from agents.models.session import TERMINAL_RUNTIME_STATUSES, RuntimeStatus

from .coordination_projection import COORDINATION_EVENTS, apply_coordination_event
from .github_projection import GITHUB_EVENTS, apply_github_event
from .knowledge_projection import KNOWLEDGE_EVENTS, apply_knowledge_event
from .new_events import announce
from .promotion_projection import PROMOTION_EVENTS, apply_promotion_event
from .workspace_projection import WORKSPACE_EVENTS, apply_workspace_event

# They belong to the project and to no conversation.
PROJECT_EVENTS = (
    COORDINATION_EVENTS.keys()
    | GITHUB_EVENTS.keys()
    | PROMOTION_EVENTS.keys()
    | WORKSPACE_EVENTS.keys()
    | KNOWLEDGE_EVENTS.keys()
)

WITHOUT_PENDING_ANSWERS = {
    *TERMINAL_RUNTIME_STATUSES,
    RuntimeStatus.DISCONNECTED,
    RuntimeStatus.WAITING_FOR_INPUT,
}


TOOL_STATUSES = {"completed", "failed", "rejected"}

# What a message can have been before each of its statuses. The agent can receive a message and
# lose it before its turn runs: the user stopped it, or the provider failed.
PREVIOUS_MESSAGE_STATUSES = {
    MessageStatus.DELIVERED: {MessageStatus.QUEUED},
    MessageStatus.WITHDRAWN: {MessageStatus.QUEUED},
    MessageStatus.DISCARDED: {MessageStatus.QUEUED, MessageStatus.DELIVERED},
}

# How full the context of the conversation is. All of them are null when the provider did not say.
CONTEXT_FIELDS = ("usedTokens", "maxTokens", "percentage")

# What a turn used, by kind of token, and the field of `TurnUsage` that keeps it. A count is null
# when the provider did not report it.
TOKEN_FIELDS = {
    "input": "input_tokens",
    "output": "output_tokens",
    "cacheRead": "cache_read_tokens",
    "cacheWrite": "cache_write_tokens",
    "reasoning": "reasoning_tokens",
}

# Why the agent never received a message that waited for it.
DISCARD_REASONS = {"stopped", "failed", "cancelled", "restarted"}


@dataclass(frozen=True)
class EventInput:
    type: str
    occurred_at: datetime
    payload: dict[str, Any] = field(default_factory=dict)
    command_id: str = ""
    event_id: UUID | None = None


@transaction.atomic
def append_events(
    *,
    project_id: UUID,
    agent_id: UUID | None,
    session_id: UUID | None,
    events: list[EventInput],
):
    """Store the events and update what is derived from them.

    Without a session they belong to the coordination between agents, not to a conversation.
    Without an agent, they are knowledge that the user wrote."""
    if not events:
        return []
    for item in events:
        if (session_id is None) != (item.type in PROJECT_EVENTS):
            raise ValidationError({"type": f"{item.type} does not belong here."})
        if agent_id is None and item.type not in KNOWLEDGE_EVENTS:
            raise ValidationError({"agent": f"{item.type} needs an agent."})

    session = None
    if session_id is not None:
        session = (
            Session.objects.select_for_update()
            .select_related("agent")
            .get(id=session_id, project_id=project_id, agent_id=agent_id)
        )
    cursor, _ = ProjectEventCursor.objects.select_for_update().get_or_create(
        project_id=project_id, defaults={"next_sequence": 1}
    )
    created = []
    for item in events:
        event = Event(
            id=item.event_id or None,
            project_id=project_id,
            agent_id=agent_id,
            session=session,
            session_sequence=session.next_event_sequence if session else None,
            project_sequence=cursor.next_sequence,
            type=item.type,
            origin=session.origin if session else DataOrigin.LIVE,
            occurred_at=item.occurred_at,
            command_id=item.command_id,
            payload=item.payload,
        )
        if item.event_id is None:
            event.id = Event._meta.get_field("id").get_default()
        event.full_clean()
        event.save(force_insert=True)
        _apply_projection(event)
        created.append(event)
        if session:
            session.next_event_sequence += 1
        cursor.next_sequence += 1

    if session:
        session.last_event_at = max(item.occurred_at for item in events)
        session.save(update_fields=["next_event_sequence", "last_event_at", "updated_at"])
    cursor.save(update_fields=["next_sequence"])
    # The streams send them at once, not at their next look.
    transaction.on_commit(announce)
    return created


def _apply_projection(event: Event):
    if event.type in COORDINATION_EVENTS:
        apply_coordination_event(event)
        return
    if event.type in GITHUB_EVENTS:
        apply_github_event(event)
        return
    if event.type in PROMOTION_EVENTS:
        apply_promotion_event(event)
        return
    if event.type in WORKSPACE_EVENTS:
        apply_workspace_event(event)
        return
    if event.type in KNOWLEDGE_EVENTS:
        apply_knowledge_event(event)
        return
    payload = event.payload
    if event.type == "session.status_changed":
        if "status" not in payload:
            return
        status = payload["status"]
        if status not in RuntimeStatus.values:
            raise ValidationError({"payload": "Unknown runtime status."})
        event.session.status = status
        event.session.ended_at = event.occurred_at if status in TERMINAL_RUNTIME_STATUSES else None
        event.session.full_clean()
        event.session.save(update_fields=["status", "ended_at", "updated_at"])
        if status in WITHOUT_PENDING_ANSWERS:
            # Nobody is waiting for these answers any more.
            Approval.objects.filter(session=event.session, status=ApprovalStatus.PENDING).update(
                status=ApprovalStatus.CANCELLED, resolved_at=event.occurred_at
            )
            Question.objects.filter(session=event.session, status=QuestionStatus.PENDING).update(
                status=QuestionStatus.CANCELLED, resolved_at=event.occurred_at
            )
    elif event.type == "message.created":
        required = {"role", "content", "commandId"}
        _require_payload(event, required)
        message = Message(
            project=event.project,
            agent=event.agent,
            session=event.session,
            event=event,
            role=payload["role"],
            content=payload["content"],
            command_id=payload["commandId"],
            status=_status_of_new_message(payload),
            created_at=event.occurred_at,
        )
        message.full_clean()
        message.save(force_insert=True)
    elif event.type == "message.status_changed":
        _change_message_status(event)
    elif event.type == "context.reported":
        _require_payload(event, set(CONTEXT_FIELDS))
        if not _is_context_reading(payload):
            raise ValidationError({"payload": "Invalid context usage."})
        event.session.context_usage = {field: payload[field] for field in CONTEXT_FIELDS}
        event.session.save(update_fields=["context_usage", "updated_at"])
    elif event.type == "usage.reported":
        _record_turn_usage(event)
    elif event.type == "tool.completed":
        _require_payload(event, {"callId", "status", "output", "truncated"})
        if payload["status"] not in TOOL_STATUSES:
            raise ValidationError({"payload": "Unknown tool status."})
    elif event.type == "approval.requested":
        _require_payload(event, {"approvalId", "title", "summary"})
        approval = Approval(
            id=payload["approvalId"],
            project=event.project,
            agent=event.agent,
            session=event.session,
            requested_event=event,
            title=payload["title"],
            summary=payload["summary"],
            requested_at=event.occurred_at,
        )
        approval.full_clean()
        approval.save(force_insert=True)
    elif event.type == "approval.resolved":
        _require_payload(event, {"approvalId", "resolution"})
        try:
            approval = Approval.objects.select_for_update().get(
                id=payload["approvalId"],
                project=event.project,
                agent=event.agent,
                session=event.session,
                status=ApprovalStatus.PENDING,
            )
        except Approval.DoesNotExist as error:
            raise ValidationError(
                "The pending approval was not found in this event scope."
            ) from error
        resolution = payload["resolution"]
        if resolution not in {ApprovalStatus.APPROVED, ApprovalStatus.REJECTED}:
            raise ValidationError({"payload": "Approval resolution must be approved or rejected."})
        approval.status = resolution
        approval.resolved_event = event
        approval.resolved_at = event.occurred_at
        approval.full_clean()
        approval.save(update_fields=["status", "resolved_event", "resolved_at"])
    elif event.type == "question.requested":
        _require_payload(event, {"questionId", "questions"})
        question = Question(
            id=payload["questionId"],
            project=event.project,
            agent=event.agent,
            session=event.session,
            requested_event=event,
            requested_at=event.occurred_at,
        )
        question.full_clean()
        question.save(force_insert=True)
    elif event.type == "question.resolved":
        _require_payload(event, {"questionId", "resolution"})
        try:
            question = Question.objects.select_for_update().get(
                id=payload["questionId"],
                project=event.project,
                agent=event.agent,
                session=event.session,
                status=QuestionStatus.PENDING,
            )
        except Question.DoesNotExist as error:
            raise ValidationError(
                "The pending question was not found in this event scope."
            ) from error
        resolution = payload["resolution"]
        if resolution not in {QuestionStatus.ANSWERED, QuestionStatus.SKIPPED}:
            raise ValidationError({"payload": "Question resolution must be answered or skipped."})
        question.status = resolution
        question.resolved_event = event
        question.resolved_at = event.occurred_at
        question.full_clean()
        question.save(update_fields=["status", "resolved_event", "resolved_at"])


def _record_turn_usage(event: Event):
    payload = event.payload
    _require_payload(event, {"tokens", "estimatedTurnCostUsd", "outcome"})
    tokens = payload["tokens"]
    if not isinstance(tokens, dict) or set(tokens) != set(TOKEN_FIELDS):
        raise ValidationError({"payload": "Invalid token counts."})
    if not all(value is None or _is_whole_count(value) for value in tokens.values()):
        raise ValidationError({"payload": "Invalid token counts."})
    cost = payload["estimatedTurnCostUsd"]
    if cost is not None and not _is_count(cost):
        raise ValidationError({"payload": "Invalid estimated cost."})
    if payload["outcome"] not in TurnOutcome.values:
        raise ValidationError({"payload": "Unknown turn outcome."})
    usage = TurnUsage(
        project=event.project,
        agent=event.agent,
        session=event.session,
        event=event,
        provider=event.session.provider,
        outcome=payload["outcome"],
        estimated_cost_usd=cost,
        occurred_at=event.occurred_at,
        **{field: tokens[name] for name, field in TOKEN_FIELDS.items()},
    )
    usage.full_clean()
    usage.save(force_insert=True)


def _is_whole_count(value):
    return _is_count(value) and isinstance(value, int)


def _is_context_reading(payload):
    values = [payload[field] for field in CONTEXT_FIELDS]
    if all(value is None for value in values):
        return True
    return all(_is_count(value) for value in values) and payload["maxTokens"] > 0


def _is_count(value):
    # `bool` is an `int` in Python.
    if not isinstance(value, int | float) or isinstance(value, bool):
        return False
    return math.isfinite(value) and value >= 0


def _status_of_new_message(payload):
    """A message that the user sends while the agent works waits for its turn."""
    if payload.get("queued") is not True:
        return MessageStatus.DELIVERED
    if payload["role"] != MessageRole.USER:
        raise ValidationError({"payload": "Only a message of the user can wait for its turn."})
    return MessageStatus.QUEUED


def _change_message_status(event: Event):
    payload = event.payload
    _require_payload(event, {"messageEventId", "status"})
    status = payload["status"]
    if status not in PREVIOUS_MESSAGE_STATUSES:
        raise ValidationError({"payload": "Unknown message status."})
    if status == MessageStatus.DISCARDED and payload.get("reason") not in DISCARD_REASONS:
        raise ValidationError({"payload": "A discarded message needs a known reason."})
    try:
        message = Message.objects.select_for_update().get(
            event_id=payload["messageEventId"],
            project=event.project,
            agent=event.agent,
            session=event.session,
            status__in=PREVIOUS_MESSAGE_STATUSES[status],
        )
    except (Message.DoesNotExist, ValidationError) as error:
        raise ValidationError(
            "The message was not found in this event scope, or it no longer waits."
        ) from error
    message.status = status
    message.save(update_fields=["status"])


def _require_payload(event: Event, required: set[str]):
    missing = required - event.payload.keys()
    if missing:
        fields = ", ".join(sorted(missing))
        raise ValidationError({"payload": f"Missing fields for {event.type}: {fields}."})
