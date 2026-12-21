"""Relationships that last: each time an agent ends a turn well, the agents it points to get its
work. The ones with a number of rounds are cycles: the work goes back until the last agent says that
it is right. See docs/coordination.md."""

import itertools
import uuid

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction

from agents.models import (
    Agent,
    AgentStatus,
    CoordinationActor,
    CoordinationItem,
    CoordinationKind,
    CoordinationStatus,
    Message,
    Relationship,
)

from .coordination import (
    MAX_CONTENT_LENGTH,
    WAITING,
    active_agent,
    change_item,
    create_item,
    cycle_of,
    describe_work,
    is_return,
    last_turn,
    report_to_sender,
)

ANSWERED = {
    CoordinationStatus.COMPLETED,
    CoordinationStatus.NEEDS_CHANGES,
    CoordinationStatus.REJECTED,
}


def create_relationship(*, project_id, kind, source_id, target_id, instructions, max_rounds=None):
    active_agent(project_id, source_id, "source")
    active_agent(project_id, target_id, "target")
    relationship = Relationship(
        project_id=project_id,
        kind=kind,
        source_id=source_id,
        target_id=target_id,
        instructions=_instructions(instructions),
        max_rounds=max_rounds,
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
    """Pause it, resume it, or change its instructions or its rounds."""
    relationship = Relationship.objects.for_project(project_id).get(id=relationship_id)
    if "instructions" in fields:
        relationship.instructions = _instructions(fields["instructions"])
    for field in ("paused", "max_rounds"):
        if field in fields:
            setattr(relationship, field, fields[field])
    relationship.full_clean()
    relationship.save()
    return relationship


def delete_relationship(*, project_id, relationship_id):
    """What it already sent goes on: the agent that received it finishes its work."""
    Relationship.objects.for_project(project_id).filter(id=relationship_id).delete()


def follow_relationships(*, project_id, agent_id, session_id, command_id, item_id=None):
    """Send what the relationships of an agent ask for, after one of its turns ended well.

    `command_id` is the one of the turn, and `item_id` the handoff or review that began it, if one
    did: what follows belongs to its work, where each relationship sends once in each round at most.
    A turn of the user begins a new one. Returns the items it sent. It runs Git: never call it in a
    transaction."""
    relationships = list(
        Relationship.objects.for_project(project_id)
        .filter(source_id=agent_id, paused=False)
        .exclude(target__status=AgentStatus.ARCHIVED)
        .select_related("source")
    )
    origin = _origin(project_id, agent_id, session_id, command_id, item_id)
    cycle = cycle_of(origin) if origin else None
    if cycle is not None:
        step = _next_step(origin, cycle)
        if step is not None:
            return step
    elif origin and origin.status == CoordinationStatus.NEEDS_CHANGES:
        return []
    # The arrow that takes the work back only goes when its source asks for changes.
    relationships = [
        relationship
        for relationship in relationships
        if relationship.kind != CoordinationKind.HANDOFF or relationship.max_rounds is None
    ]
    if not relationships:
        return []
    chain = (origin.chain or origin.id) if origin else uuid.uuid4()
    request, response = last_turn(session_id, command_id)
    if origin and is_return(origin):
        request = _request_with_changes(origin, chain) or request
    if cycle is not None:
        request, response = _approved_work(origin)
    artifacts, changes = [], None
    if any(relationship.kind != CoordinationKind.MESSAGE for relationship in relationships):
        artifacts, changes = describe_work(project_id=project_id, agent_id=agent_id)
        if cycle is not None:
            artifacts = _together(origin.artifacts, artifacts)
    sent = []
    for relationship in relationships:
        with_work = relationship.kind != CoordinationKind.MESSAGE
        item = _send(
            relationship,
            chain=chain,
            round=origin.round if origin else 1,
            sender_id=agent_id,
            recipient_id=relationship.target_id,
            kind=relationship.kind,
            content=relationship.instructions,
            sender_request=request,
            sender_response=response
            or f"{relationship.source.name} ended its turn without an answer.",
            artifacts=artifacts if with_work else [],
            uncommitted_changes=changes if with_work else None,
        )
        if item is not None:
            sent.append(item)
    return sent


def _origin(project_id, agent_id, session_id, command_id, item_id):
    """The work of a turn. When the user began it, it is the one of a cycle that the agent answered
    in it: it can have ended the turn before without an answer."""
    items = (
        CoordinationItem.objects.for_project(project_id)
        .filter(recipient_id=agent_id)
        .select_related("sender", "recipient", "relationship")
    )
    if item_id:
        return items.filter(id=item_id).first()
    first = (
        Message.objects.filter(session_id=session_id, command_id=str(command_id))
        .order_by("created_at")
        .first()
    )
    if first is None:
        return None
    item = (
        items.filter(status__in=ANSWERED, updated_at__gte=first.created_at)
        .exclude(chain=None)
        .order_by("-updated_at")
        .first()
    )
    return item if item and cycle_of(item) else None


def _next_step(origin, cycle):
    """What a cycle does with the answer of its last agent. Returns what it sent, or None when the
    work is right and goes on."""
    chain = origin.chain or origin.id
    if _is_superseded(origin, chain):
        # The user gave its first agent something new, which has a cycle of its own.
        return []
    _clear_older(cycle, chain, notices_of_chain=True)
    judge = origin.recipient
    if origin.status == CoordinationStatus.COMPLETED:
        return None
    if cycle.paused:
        return []
    is_review = cycle.kind == CoordinationKind.REVIEW
    worker = cycle.source if is_review else cycle.target
    if origin.status == CoordinationStatus.REJECTED:
        _stop(cycle, origin, f"{judge.name} did not take the work, so the cycle stopped.")
        return []
    if origin.status != CoordinationStatus.NEEDS_CHANGES:
        _stop(
            cycle,
            origin,
            f"{judge.name} ended its turn without saying if the work is right, so the cycle "
            f"stopped. Ask {judge.name} for its answer to continue.",
        )
        return []
    sent = CoordinationItem.objects.filter(relationship=cycle, chain=chain, kind=cycle.kind)
    if sent.count() >= cycle.max_rounds:
        rounds = "1 round" if cycle.max_rounds == 1 else f"{cycle.max_rounds} rounds"
        _stop(
            cycle,
            origin,
            f"{judge.name} still asks for changes after {rounds}, so the cycle stopped. Write to "
            f"{worker.name} to begin again.",
        )
        if is_review:
            # It did not get them as work, and the user can ask it to continue.
            report_to_sender(
                origin, f"{judge.name} still asks for changes, and the cycle reached its limit."
            )
        return []
    artifacts, changes = [], None
    if not is_review:
        artifacts, changes = describe_work(project_id=origin.project_id, agent_id=judge.id)
        artifacts = _together(origin.artifacts, artifacts)
    item = _send(
        cycle,
        chain=chain,
        round=origin.round + 1,
        sender_id=judge.id,
        recipient_id=worker.id,
        kind=CoordinationKind.HANDOFF,
        content=f"Make the changes that {judge.name} asks for in your work. It goes back to "
        f"{judge.name} when you finish."
        if is_review
        else cycle.instructions,
        sender_response=origin.note,
        artifacts=artifacts,
        uncommitted_changes=changes,
    )
    return [item] if item else []


def _send(relationship, *, chain, round, kind, **fields):
    with transaction.atomic():
        # It can be deleted while the turn ran.
        still_there = Relationship.objects.filter(id=relationship.id, paused=False).exists()
        fired = CoordinationItem.objects.filter(
            relationship=relationship, chain=chain, round=round, kind=kind
        )
        if fired.exists() or not still_there:
            return None
        if relationship.max_rounds:
            _clear_older(relationship, chain)
        return create_item(
            project_id=relationship.project_id,
            requested_by=CoordinationActor.RELATIONSHIP,
            relationship_id=relationship.id,
            chain=chain,
            round=round,
            kind=kind,
            **fields,
        )


def _is_superseded(origin, chain):
    return bool(
        origin.relationship_id
        and CoordinationItem.objects.filter(
            relationship_id=origin.relationship_id,
            kind=origin.kind,
            created_at__gt=origin.created_at,
        )
        .exclude(chain=chain)
        .exists()
    )


@transaction.atomic
def _clear_older(cycle, chain, notices_of_chain=False):
    """Take back what a cycle still waits for from older work, which the new one replaces."""
    waiting = CoordinationItem.objects.filter(relationship=cycle, status__in=WAITING)
    for item in waiting:
        same = item.chain == chain
        if same and not (notices_of_chain and item.kind == CoordinationKind.BLOCKER):
            continue
        change_item(
            project_id=item.project_id,
            item_id=item.id,
            status=CoordinationStatus.CANCELLED,
            by=CoordinationActor.SYSTEM,
            note="The cycle continued." if same else "Newer work replaced it.",
        )


def _stop(cycle, origin, reason):
    """Tell the user that a cycle ended before its work was right."""
    note = f"\n\n{origin.note}" if origin.note else ""
    create_item(
        project_id=origin.project_id,
        sender_id=origin.recipient_id,
        kind=CoordinationKind.BLOCKER,
        content=f"{reason}{note}"[:MAX_CONTENT_LENGTH],
        requested_by=CoordinationActor.RELATIONSHIP,
        relationship_id=cycle.id,
        chain=origin.chain or origin.id,
        round=origin.round,
    )


def _request_with_changes(origin, chain):
    """What an agent was asked at first in a cycle, and the changes that it was asked for now. The
    last agent can judge the work only with both."""
    first = (
        CoordinationItem.objects.filter(
            chain=chain, sender_id=origin.recipient_id, requested_by=CoordinationActor.RELATIONSHIP
        )
        .exclude(sender_request="")
        .order_by("created_at", "id")
        .first()
    )
    if first is None:
        return ""
    # Half for each, so a long task does not hide the changes.
    half = MAX_CONTENT_LENGTH // 2 - 100
    return (
        f"{first.sender_request[:half]}\n\n{origin.sender.name} then asked for these changes:\n"
        f"{origin.sender_response[:half]}"
    )


def _approved_work(origin):
    """What goes on from a cycle: the work, and not only the answer of who judged it."""
    half = MAX_CONTENT_LENGTH // 2 - 100
    return origin.sender_request, (
        f"{origin.recipient.name} said that this is right:\n{origin.note[:half]}\n\n"
        f"What {origin.sender.name} answered about the work:\n{origin.sender_response[:half]}"
    )


def _together(*lists):
    """The artifacts of several agents, each one once."""
    artifacts = []
    for artifact in itertools.chain(*lists):
        if artifact["reference"] not in {other["reference"] for other in artifacts}:
            artifacts.append(artifact)
    return artifacts


def _instructions(value):
    value = (value or "").strip()
    if not value:
        raise ValidationError({"instructions": "Say what the other agent should do each time."})
    if len(value) > MAX_CONTENT_LENGTH:
        raise ValidationError({"instructions": f"Use {MAX_CONTENT_LENGTH} characters at most."})
    return value
