"""How the agents of a project work together. The protocol is in docs/coordination.md.

Every function takes the project, and an agent never says who it is: its connection does."""

import uuid

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from agents.models import (
    Agent,
    AgentStatus,
    Artifact,
    ArtifactKind,
    CoordinationActor,
    CoordinationItem,
    CoordinationKind,
    CoordinationStatus,
    TaskClaim,
)

from .coordination_projection import is_open
from .event_writer import EventInput, append_events

PROTOCOL_VERSION = 1

# A summary and references, never a whole conversation.
MAX_CONTENT_LENGTH = 8000
MAX_ARTIFACTS = 20
# An agent in a loop must not fill the Inbox or the context of the others.
MAX_WAITING_ITEMS = 20

WAITING = {CoordinationStatus.REQUESTED, CoordinationStatus.PENDING}
OPEN = {*WAITING, CoordinationStatus.DELIVERED, CoordinationStatus.ACCEPTED}

# What the agent that received a handoff or a review can answer.
RESPONSES = {
    CoordinationStatus.ACCEPTED,
    CoordinationStatus.REJECTED,
    CoordinationStatus.COMPLETED,
}


@transaction.atomic
def create_item(
    *,
    project_id,
    sender_id,
    kind,
    content,
    requested_by,
    recipient_id=None,
    artifacts=(),
    uncommitted_changes=None,
    item_id=None,
):
    """Send something to another agent, or to the user without a recipient.

    What an agent asks another one to do waits for the user. Messages do not: they give nobody
    work, and are read with the next turn."""
    sender = _active_agent(project_id, sender_id, "sender")
    if recipient_id is not None:
        _active_agent(project_id, recipient_id, "recipient")
    content = _text(content, "content", required=True)
    if len(artifacts) > MAX_ARTIFACTS:
        raise ValidationError({"artifacts": f"Attach {MAX_ARTIFACTS} artifacts at most."})
    waiting = CoordinationItem.objects.for_project(project_id).filter(
        sender=sender, requested_by=CoordinationActor.AGENT, status__in=WAITING
    )
    by_agent = requested_by == CoordinationActor.AGENT
    if by_agent and waiting.count() >= MAX_WAITING_ITEMS:
        raise ValidationError("Too many of your requests are still waiting. Do not send more.")
    waits_for_user = recipient_id is None or (by_agent and kind != CoordinationKind.MESSAGE)
    item_id = item_id or uuid.uuid4()
    _append(
        project_id,
        sender.id,
        "coordination.created",
        {
            "itemId": str(item_id),
            "kind": kind,
            "recipientId": str(recipient_id) if recipient_id else None,
            "requestedBy": requested_by,
            "content": content,
            "artifacts": [_artifact_fields(artifact) for artifact in artifacts],
            "uncommittedChanges": uncommitted_changes,
            "status": CoordinationStatus.REQUESTED
            if waits_for_user
            else CoordinationStatus.PENDING,
        },
    )
    return CoordinationItem.objects.for_project(project_id).get(id=item_id)


@transaction.atomic
def change_item(*, project_id, item_id, status, by, note=""):
    """Move an item to another status. Raises ValidationError if it cannot go there."""
    item = CoordinationItem.objects.for_project(project_id).get(id=item_id)
    _append(
        project_id,
        item.sender_id,
        "coordination.status_changed",
        {
            "itemId": str(item.id),
            "previousStatus": item.status,
            "status": status,
            "by": by,
            "note": _text(note, "note"),
        },
    )
    item.refresh_from_db()
    return item


@transaction.atomic
def respond_to_item(*, project_id, agent_id, item_id, status, note=""):
    """The agent that received a handoff or a review accepts, rejects or completes it.

    The agent that sent it reads the result with its next turn."""
    item = (
        CoordinationItem.objects.for_project(project_id)
        .select_related("recipient")
        .filter(id=item_id, recipient_id=agent_id)
        .exclude(kind=CoordinationKind.MESSAGE)
        .first()
    )
    if item is None:
        raise ValidationError("You did not receive this handoff.")
    if status not in RESPONSES:
        raise ValidationError({"status": "Choose accepted, rejected or completed."})
    if status != CoordinationStatus.ACCEPTED and not note.strip():
        raise ValidationError({"note": "Say the result, or why you reject it."})
    name = item.recipient.name
    item = change_item(
        project_id=project_id,
        item_id=item.id,
        status=status,
        by=CoordinationActor.AGENT,
        note=note,
    )
    sender = Agent.objects.for_project(project_id).get(id=item.sender_id)
    if status != CoordinationStatus.ACCEPTED and sender.status != AgentStatus.ARCHIVED:
        # Not from the recipient in its own words: it does not count against its limit.
        result = f"{name} {status} your {item.kind} {item.id}.\n\n{item.note}"
        create_item(
            project_id=project_id,
            sender_id=agent_id,
            recipient_id=item.sender_id,
            kind=CoordinationKind.MESSAGE,
            content=result[:MAX_CONTENT_LENGTH],
            requested_by=CoordinationActor.SYSTEM,
        )
    return item


@transaction.atomic
def publish_artifact(*, project_id, agent_id, kind, title, reference):
    if kind not in ArtifactKind.values:
        raise ValidationError({"kind": f"Choose one of: {', '.join(ArtifactKind.values)}."})
    agent = _active_agent(project_id, agent_id, "agent")
    artifact_id = uuid.uuid4()
    _append(
        project_id,
        agent.id,
        "artifact.published",
        {
            "artifactId": str(artifact_id),
            "kind": kind,
            "title": title.strip(),
            "reference": reference.strip(),
        },
    )
    return Artifact.objects.for_project(project_id).get(id=artifact_id)


def find_artifacts(*, project_id, artifact_ids):
    """The artifacts with these ids. Anything that is not in the project does not exist."""
    artifacts = []
    for artifact_id in artifact_ids:
        artifact = Artifact.objects.for_project(project_id).filter(id=artifact_id).first()
        if artifact is None:
            raise ValidationError({"artifacts": f"There is no artifact {artifact_id}."})
        artifacts.append(
            {"kind": artifact.kind, "title": artifact.title, "reference": artifact.reference}
        )
    return artifacts


@transaction.atomic
def claim_issue(*, project_id, agent_id, issue):
    """Reserve an issue of the codebase of the agent, for one agent at a time.

    Nobody checks that the issue exists. Claiming it again changes nothing."""
    agent = _active_agent(project_id, agent_id, "agent")
    if agent.repository_id is None:
        raise ValidationError({"issue": "This agent has no codebase."})
    current = (
        TaskClaim.objects.for_project(project_id)
        .select_for_update()
        .select_related("agent")
        .filter(repository_id=agent.repository_id, issue=issue, released_at__isnull=True)
        .first()
    )
    if current is not None:
        if current.agent_id == agent.id:
            return current
        raise ValidationError({"issue": f"{current.agent.name} already works on #{issue}."})
    claim_id = uuid.uuid4()
    _append(
        project_id,
        agent.id,
        "task.claimed",
        {"claimId": str(claim_id), "repositoryId": str(agent.repository_id), "issue": issue},
    )
    return TaskClaim.objects.for_project(project_id).get(id=claim_id)


def release_issue(*, project_id, agent_id, issue, by):
    claim = (
        TaskClaim.objects.for_project(project_id)
        .filter(agent_id=agent_id, issue=issue, released_at__isnull=True)
        .first()
    )
    if claim is None:
        raise ValidationError({"issue": f"This agent has not claimed #{issue}."})
    _release(claim, by)


@transaction.atomic
def close_coordination(*, project_id, agent_id):
    """Cancel what an agent has open and release its issues, because it will not continue."""
    items = CoordinationItem.objects.for_project(project_id).filter(
        Q(sender_id=agent_id) | Q(recipient_id=agent_id), status__in=OPEN
    )
    for item in items:
        if is_open(item):
            change_item(
                project_id=project_id,
                item_id=item.id,
                status=CoordinationStatus.CANCELLED,
                by=CoordinationActor.SYSTEM,
                note="The agent was archived.",
            )
    claims = TaskClaim.objects.for_project(project_id).filter(agent_id=agent_id)
    for claim in claims.filter(released_at__isnull=True):
        _release(claim, CoordinationActor.SYSTEM)


def _release(claim, by):
    _append(
        claim.project_id,
        claim.agent_id,
        "task.released",
        {"claimId": str(claim.id), "issue": claim.issue, "by": by},
    )


def _append(project_id, agent_id, event_type, payload):
    append_events(
        project_id=project_id,
        agent_id=agent_id,
        session_id=None,
        events=[
            EventInput(
                type=event_type,
                occurred_at=timezone.now(),
                payload={"protocolVersion": PROTOCOL_VERSION, **payload},
            )
        ],
    )


def _active_agent(project_id, agent_id, field):
    agent = (
        Agent.objects.for_project(project_id)
        .exclude(status=AgentStatus.ARCHIVED)
        .filter(id=agent_id)
        .first()
    )
    if agent is None:
        raise ValidationError({field: "This agent is not in the project."})
    return agent


def _text(value, field, required=False):
    value = value.strip()
    if required and not value:
        raise ValidationError({field: "Write something."})
    if len(value) > MAX_CONTENT_LENGTH:
        raise ValidationError({field: f"Use {MAX_CONTENT_LENGTH} characters at most."})
    return value


def _artifact_fields(artifact):
    if artifact.get("kind") not in ArtifactKind.values:
        raise ValidationError({"artifacts": "Unknown kind of artifact."})
    fields = {key: str(artifact.get(key) or "").strip() for key in ("title", "reference")}
    if not fields["reference"]:
        raise ValidationError({"artifacts": "Every artifact needs a reference."})
    if len(fields["title"]) > 200 or len(fields["reference"]) > 1024:
        raise ValidationError({"artifacts": "This artifact is too long."})
    return {"kind": artifact["kind"], **fields}
