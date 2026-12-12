import asyncio
import json

from asgiref.sync import sync_to_async

from agents.api.serializers import EventSerializer
from agents.models import Event


def encode_sse(event):
    payload = json.dumps(EventSerializer(event).data, separators=(",", ":"))
    return f"id: {event.project_sequence}\nevent: runtime-event\ndata: {payload}\n\n"


async def stream_project_events(project_id, after_sequence, *, poll_interval=0.5):
    cursor = after_sequence
    idle_ticks = 0
    while True:
        events = await sync_to_async(list)(
            Event.objects.for_project(project_id)
            .filter(project_sequence__gt=cursor)
            .order_by("project_sequence")[:100]
        )
        if events:
            idle_ticks = 0
            for event in events:
                cursor = event.project_sequence
                yield encode_sse(event)
            continue
        idle_ticks += 1
        if idle_ticks >= 30:
            idle_ticks = 0
            yield ": keep-alive\n\n"
        await asyncio.sleep(poll_interval)
