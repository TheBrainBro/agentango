"""Relationships that last: each time an agent ends a turn well, the agents it points to get its
work. See docs/coordination.md."""

import uuid

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction

from agents.models import (
    Agent,
    AgentStatus,
    CoordinationActor,
    CoordinationItem,
    CoordinationKind,
    Relationship,
)

from .coordination import (
    MAX_CONTENT_LENGTH,
    active_agent,
    create_item,
    describe_work,
    last_turn,
)


def create_relationship(*, project_id, kind, source_id, target_id, instructions):
    active_agent(project_id, source_id, "source")
    active_agent(project_id, target_id, "target")
    relationship = Relationship(
        project_id=project_id,
        kind=kind,
        source_id=source_id,
        target_id=target_id,
        instructions=_instructions(instructions),
    )
    relationship.full_clean()
    try:
        with transaction.atomic():
            relationship.save(force_insert=True)
            if kind == CoordinationKind.REVIEW:
                # Each review piled onto the last one would fill its context. The user can still
                # turn it off.
                Agent.objects.for_project(project_id).filter(id=target_id).update(
                    new_conversation_per_task=True
                )
    except IntegrityError as error:
        # Two requests at once passed the check of `full_clean`.
        raise ValidationError("This relationship already exists.") from error
    return relationship


def change_relationship(*, project_id, relationship_id, **fields):
    """Pause it, resume it or change its instructions."""
    relationship = Relationship.objects.for_project(project_id).get(id=relationship_id)
    if "instructions" in fields:
        relationship.instructions = _instructions(fields["instructions"])
    if "paused" in fields:
        relationship.paused = fields["paused"]
    relationship.full_clean()
    relationship.save()
    return relationship


def delete_relationship(*, project_id, relationship_id):
    """What it already sent goes on: the agent that received it finishes its work."""
    Relationship.objects.for_project(project_id).filter(id=relationship_id).delete()


def follow_relationships(*, project_id, agent_id, session_id, command_id, item_id=None):
    """Send what the relationships of an agent ask for, after one of its turns ended well.

    `command_id` is the one of the turn, and `item_id` the handoff or review that began it, if one
    did: what follows belongs to its
    work, where each relationship sends once at most. A turn of the user begins a new one. Returns
    the items it sent. It runs Git: never call it in a transaction."""
    relationships = list(
        Relationship.objects.for_project(project_id)
        .filter(source_id=agent_id, paused=False)
        .exclude(target__status=AgentStatus.ARCHIVED)
        .select_related("source")
    )
    if not relationships:
        return []
    origin = (
        CoordinationItem.objects.for_project(project_id).filter(id=item_id).first()
        if item_id
        else None
    )
    chain = (origin.chain or origin.id) if origin else uuid.uuid4()
    request, response = last_turn(session_id, command_id)
    artifacts, changes = [], None
    if any(relationship.kind != CoordinationKind.MESSAGE for relationship in relationships):
        artifacts, changes = describe_work(project_id=project_id, agent_id=agent_id)
    sent = []
    for relationship in relationships:
        with transaction.atomic():
            fired = CoordinationItem.objects.filter(relationship=relationship, chain=chain)
            # It can be deleted while the turn ran.
            still_there = Relationship.objects.filter(id=relationship.id, paused=False).exists()
            if fired.exists() or not still_there:
                continue
            sent.append(
                create_item(
                    project_id=project_id,
                    sender_id=agent_id,
                    recipient_id=relationship.target_id,
                    kind=relationship.kind,
                    content=relationship.instructions,
                    requested_by=CoordinationActor.RELATIONSHIP,
                    sender_request=request,
                    sender_response=response
                    or f"{relationship.source.name} ended its turn without an answer.",
                    artifacts=[] if relationship.kind == CoordinationKind.MESSAGE else artifacts,
                    uncommitted_changes=None
                    if relationship.kind == CoordinationKind.MESSAGE
                    else changes,
                    relationship_id=relationship.id,
                    chain=chain,
                )
            )
    return sent


def _instructions(value):
    value = (value or "").strip()
    if not value:
        raise ValidationError({"instructions": "Say what the other agent should do each time."})
    if len(value) > MAX_CONTENT_LENGTH:
        raise ValidationError({"instructions": f"Use {MAX_CONTENT_LENGTH} characters at most."})
    return value
