"""What the coordination events change in the database. Only `append_events` calls it.

The rules of the protocol are here, so no path can skip them. See docs/coordination.md."""

from django.core.exceptions import ValidationError

from agents.models import (
    Agent,
    Artifact,
    CoordinationItem,
    CoordinationKind,
    CoordinationStatus,
    TaskClaim,
)

S = CoordinationStatus

# Where each status can go.
TRANSITIONS = {
    S.REQUESTED: {S.PENDING, S.DECLINED, S.CANCELLED},
    S.PENDING: {S.DELIVERED, S.CANCELLED},
    # Back to pending only when the user sends it again.
    S.DELIVERED: {
        S.ACCEPTED,
        S.REJECTED,
        S.COMPLETED,
        S.NEEDS_CHANGES,
        S.CANCELLED,
        S.PENDING,
    },
    S.ACCEPTED: {S.COMPLETED, S.NEEDS_CHANGES, S.CANCELLED},
}
# Nobody answers a message.
MESSAGE_TRANSITIONS = {S.PENDING: {S.DELIVERED, S.CANCELLED}}
# No agent receives what is for the user.
USER_TRANSITIONS = {S.REQUESTED: {S.COMPLETED, S.CANCELLED}}


def transitions_of(item):
    if item.kind == CoordinationKind.MESSAGE:
        return MESSAGE_TRANSITIONS
    return TRANSITIONS if item.recipient_id else USER_TRANSITIONS


def is_open(item):
    return bool(transitions_of(item).get(item.status))


def apply_coordination_event(event):
    COORDINATION_EVENTS[event.type](event, event.payload)


def _item_created(event, payload):
    item = CoordinationItem(
        id=payload["itemId"],
        project=event.project,
        kind=payload["kind"],
        sender=event.agent,
        recipient_id=payload["recipientId"],
        requested_by=payload["requestedBy"],
        content=payload["content"],
        artifacts=payload["artifacts"],
        uncommitted_changes=payload["uncommittedChanges"],
        # Events of version 1 before relationships do not have them.
        sender_request=payload.get("senderRequest", ""),
        sender_response=payload.get("senderResponse", ""),
        relationship_id=payload.get("relationshipId"),
        chain=payload.get("chain"),
        # Events before version 4 do not have it.
        round=payload.get("round", 1),
        status=payload["status"],
        created_at=event.occurred_at,
        updated_at=event.occurred_at,
    )
    item.full_clean()
    item.save(force_insert=True)


def _item_changed(event, payload):
    item = CoordinationItem.objects.select_for_update().get(
        id=payload["itemId"], project=event.project, sender=event.agent
    )
    status = payload["status"]
    if status not in transitions_of(item).get(item.status, set()):
        raise ValidationError(
            {"status": f"This {item.kind} is {item.status}, so it cannot be {status}."}
        )
    item.status = status
    item.note = payload["note"]
    item.updated_at = event.occurred_at
    item.full_clean()
    item.save(update_fields=["status", "note", "updated_at"])


def _artifact_published(event, payload):
    artifact = Artifact(
        id=payload["artifactId"],
        project=event.project,
        agent=event.agent,
        kind=payload["kind"],
        title=payload["title"],
        reference=payload["reference"],
        created_at=event.occurred_at,
    )
    artifact.full_clean()
    artifact.save(force_insert=True)


def _task_claimed(event, payload):
    claim = TaskClaim(
        id=payload["claimId"],
        project=event.project,
        repository_id=payload["repositoryId"],
        agent=event.agent,
        issue=payload["issue"],
        # Claims of before GitHub was asked do not have them.
        title=payload.get("title", ""),
        url=payload.get("url", ""),
        claimed_at=event.occurred_at,
    )
    claim.full_clean()
    claim.save(force_insert=True)


def _task_released(event, payload):
    claim = (
        TaskClaim.objects.select_for_update()
        .filter(id=payload["claimId"], project=event.project, agent=event.agent)
        .first()
    )
    if claim is None or claim.released_at is not None:
        raise ValidationError({"issue": "This issue is not claimed."})
    claim.released_at = event.occurred_at
    claim.save(update_fields=["released_at"])


def _focus_changed(event, payload):
    focus, conversation_id = payload.get("focus"), payload.get("conversationId")
    if not isinstance(focus, str) or not (
        conversation_id is None or isinstance(conversation_id, str)
    ):
        raise ValidationError({"payload": "Invalid focus."})
    agent = Agent.objects.get(id=event.agent_id, project_id=event.project_id)
    agent.focus = focus
    agent.focus_session_id = conversation_id if focus else None
    agent.full_clean()
    agent.save(update_fields=["focus", "focus_session_id", "updated_at"])


COORDINATION_EVENTS = {
    "coordination.created": _item_created,
    "coordination.status_changed": _item_changed,
    "artifact.published": _artifact_published,
    "task.claimed": _task_claimed,
    "task.released": _task_released,
    "agent.focus_changed": _focus_changed,
}
