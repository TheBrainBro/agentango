"""The knowledge of a project: short entries that every agent of the project reads and writes, and
the user sees, edits and deletes. Nothing of it goes to the agents on its own: they search it.

Every change is an event, so the history stays. See docs/coordination.md#knowledge."""

import re
import uuid

from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from agents.models import CoordinationActor, KnowledgeEntry, KnowledgeKind, Project

from .coordination import PROTOCOL_VERSION, active_agent
from .event_writer import EventInput, append_events

MAX_TITLE_LENGTH = 120
MAX_CONTENT_LENGTH = 2000
# Short entries, not a wiki: past this the user or the agents merge or delete some.
MAX_ENTRIES = 500
MAX_RESULTS = 20


@transaction.atomic
def save_entry(*, project_id, kind, title, content, agent_id=None, entry_id=None):
    """Write an entry, or change the one of `entry_id`. Without `agent_id` the user writes it.

    An entry that would not change records nothing."""
    by, agent = _author(project_id, agent_id)
    fields = _fields(kind, title, content)
    if entry_id is None:
        if KnowledgeEntry.objects.for_project(project_id).count() >= MAX_ENTRIES:
            raise ValidationError(
                {
                    "entry": f"The project already has {MAX_ENTRIES} entries. Merge or delete "
                    "some first."
                }
            )
        event_type, entry_id = "knowledge.created", uuid.uuid4()
    else:
        entry = KnowledgeEntry.objects.for_project(project_id).get(id=entry_id)
        if all(getattr(entry, name) == value for name, value in fields.items()):
            return entry
        event_type = "knowledge.updated"
    _append(project_id, agent, by, event_type, {"entryId": str(entry_id), **fields})
    return KnowledgeEntry.objects.for_project(project_id).get(id=entry_id)


@transaction.atomic
def delete_entry(*, project_id, entry_id, agent_id=None):
    """Delete an entry. What it said stays in its events."""
    by, agent = _author(project_id, agent_id)
    entry = KnowledgeEntry.objects.for_project(project_id).get(id=entry_id)
    _append(project_id, agent, by, "knowledge.deleted", {"entryId": str(entry.id)})


def search_entries(*, project_id, query="", kind=None, limit=MAX_RESULTS):
    """The entries that have the most words of `query`, and the latest first among them. Without
    a query, the latest ones."""
    entries = KnowledgeEntry.objects.for_project(project_id)
    if kind:
        entries = entries.filter(kind=kind)
    terms = {term for term in re.findall(r"\w+", query.lower()) if len(term) > 1}
    if not terms:
        return list(entries.order_by("-updated_at", "id")[:limit])
    scored = []
    for entry in entries.order_by("-updated_at", "id"):
        text = f"{entry.title} {entry.content}".lower()
        title = entry.title.lower()
        score = sum(2 if term in title else 1 for term in terms if term in text)
        if score:
            scored.append((score, entry))
    # Python's sort is stable, so the latest stays first among the same score.
    scored.sort(key=lambda pair: -pair[0])
    return [entry for _, entry in scored[:limit]]


def _author(project_id, agent_id):
    if agent_id is None:
        if not Project.objects.filter(id=project_id).exists():
            raise ValidationError({"project": "This project does not exist."})
        return CoordinationActor.USER, None
    return CoordinationActor.AGENT, active_agent(project_id, agent_id, "agent")


def _fields(kind, title, content):
    if kind not in KnowledgeKind.values:
        raise ValidationError({"kind": "Choose decision, finding, convention or pitfall."})
    title, content = " ".join(str(title).split()), str(content).strip()
    if not title:
        raise ValidationError({"title": "Write a title."})
    if not content:
        raise ValidationError({"content": "Write something."})
    if len(title) > MAX_TITLE_LENGTH:
        raise ValidationError({"title": f"Use {MAX_TITLE_LENGTH} characters at most."})
    if len(content) > MAX_CONTENT_LENGTH:
        raise ValidationError({"content": f"Use {MAX_CONTENT_LENGTH} characters at most."})
    return {"kind": kind, "title": title, "content": content}


def _append(project_id, agent, by, event_type, payload):
    append_events(
        project_id=project_id,
        agent_id=agent.id if agent else None,
        session_id=None,
        events=[
            EventInput(
                type=event_type,
                occurred_at=timezone.now(),
                payload={
                    "protocolVersion": PROTOCOL_VERSION,
                    **payload,
                    "by": by,
                    # The entry keeps it when the agent is deleted.
                    "authorName": agent.name if agent else "",
                },
            )
        ],
    )
