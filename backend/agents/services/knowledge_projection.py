"""What the knowledge events change in the database. Only `append_events` calls it.

See docs/coordination.md#knowledge."""

from django.core.exceptions import ValidationError

from agents.models import CoordinationActor, KnowledgeEntry


def apply_knowledge_event(event):
    KNOWLEDGE_EVENTS[event.type](event, event.payload)


def _author(event, payload):
    """The user writes without an agent, and an agent always with its own."""
    by = payload.get("by")
    if by == CoordinationActor.USER and event.agent_id is None:
        return by, None
    if by == CoordinationActor.AGENT and event.agent_id is not None:
        return by, event.agent_id
    raise ValidationError({"payload": "The user or an agent writes knowledge."})


def _created(event, payload):
    by, agent_id = _author(event, payload)
    entry = KnowledgeEntry(
        id=payload["entryId"],
        project_id=event.project_id,
        kind=payload["kind"],
        title=payload["title"],
        content=payload["content"],
        created_by=by,
        created_by_agent_id=agent_id,
        created_by_name=payload.get("authorName", ""),
        updated_by=by,
        updated_by_agent_id=agent_id,
        updated_by_name=payload.get("authorName", ""),
        created_at=event.occurred_at,
        updated_at=event.occurred_at,
    )
    entry.full_clean()
    entry.save(force_insert=True)


def _updated(event, payload):
    by, agent_id = _author(event, payload)
    entry = _entry(event, payload)
    entry.kind = payload["kind"]
    entry.title = payload["title"]
    entry.content = payload["content"]
    entry.updated_by = by
    entry.updated_by_agent_id = agent_id
    entry.updated_by_name = payload.get("authorName", "")
    entry.updated_at = event.occurred_at
    entry.full_clean()
    entry.save()


def _deleted(event, payload):
    _author(event, payload)
    _entry(event, payload).delete()


def _entry(event, payload):
    entry = (
        KnowledgeEntry.objects.select_for_update()
        .filter(id=payload["entryId"], project_id=event.project_id)
        .first()
    )
    if entry is None:
        raise ValidationError({"entry": "This entry is not in the project."})
    return entry


KNOWLEDGE_EVENTS = {
    "knowledge.created": _created,
    "knowledge.updated": _updated,
    "knowledge.deleted": _deleted,
}
