import asyncio
import json

from asgiref.sync import sync_to_async
from django.conf import settings
from django.utils import timezone

from agents.api.serializers import EventSerializer
from agents.models import Event
from agents.services.timing import log_streamed

PROJECT_BATCH_SIZE = 100


def encode_sse(event):
    # Without an `id`: it could only hold the position of one project, and the browser would send it
    # back for all of them. The client keeps the position of each project instead.
    data = EventSerializer(event).data
    if settings.AGENTANGO_TIMING:
        # The interface measures from here how long it took to receive and show the event.
        data["sentAt"] = timezone.now().isoformat()
    payload = json.dumps(data, separators=(",", ":"))
    return f"event: runtime-event\ndata: {payload}\n\n"


def read_new_events(cursors):
    """The next events of each project. One query per project, so they never mix and a busy project
    does not hold back the others. Outside a transaction, because SQLite has one writer."""
    events = []
    for project_id, cursor in cursors.items():
        events.extend(
            Event.objects.for_project(project_id)
            .filter(project_sequence__gt=cursor)
            .order_by("project_sequence")[:PROJECT_BATCH_SIZE]
        )
    return events


async def stream_events(cursors, *, poll_interval=0.5):
    """Follow several projects, each one from its own `project_sequence`. A project that does not
    exist, or is deleted meanwhile, has no events and does not affect the others."""
    cursors = dict(cursors)
    idle_ticks = 0
    while True:
        events = await sync_to_async(read_new_events)(cursors)
        if events:
            idle_ticks = 0
            for event in events:
                cursors[event.project_id] = event.project_sequence
                log_streamed(event)
                yield encode_sse(event)
            continue
        idle_ticks += 1
        if idle_ticks >= 30:
            idle_ticks = 0
            yield ": keep-alive\n\n"
        await asyncio.sleep(poll_interval)
