import asyncio
import logging

from asgiref.sync import sync_to_async
from django.db.models import Q
from django.utils import timezone

from agents.mcp.connections import connections
from agents.models import DataOrigin, Message, MessageStatus, RuntimeStatus, Session
from agents.services.event_writer import EventInput, append_events
from agents.services.queued_messages import discard_messages

from .processes import end_orphan_processes
from .service import deliver_all_work
from .supervisor import supervisor

logger = logging.getLogger(__name__)

# The provider was doing something, or waiting for an answer, when its process ended. A session
# that waits for input has nothing to recover: the next instruction reconnects it.
INTERRUPTED_STATUSES = {
    RuntimeStatus.STARTING,
    RuntimeStatus.RUNNING,
    RuntimeStatus.WAITING_FOR_APPROVAL,
    RuntimeStatus.CANCELLING,
}


def recover_interrupted_sessions():
    """Close what a previous run of the backend left open. Provider processes end with it."""
    # Without an id of the provider there is no conversation to reconnect, whatever the status.
    cannot_reconnect = Q(status=RuntimeStatus.WAITING_FOR_INPUT, provider_session_id="")
    sessions = Session.objects.filter(
        Q(status__in=INTERRUPTED_STATUSES) | cannot_reconnect, origin=DataOrigin.LIVE
    )
    for session in sessions:
        if supervisor.get(session.id) is None:
            append_events(
                project_id=session.project_id,
                agent_id=session.agent_id,
                session_id=session.id,
                events=_closing_events(session),
            )
    # Their turns waited in the memory of the backend that stopped.
    queued = Message.objects.filter(
        status=MessageStatus.QUEUED, session__origin=DataOrigin.LIVE
    ).values_list("project_id", "agent_id", "session_id")
    for project_id, agent_id, session_id in set(queued):
        if supervisor.get(session_id) is None:
            discard_messages(
                project_id=project_id,
                agent_id=agent_id,
                session_id=session_id,
                reason="restarted",
            )


def _closing_events(session):
    now = timezone.now()

    def status(value):
        return EventInput(type="session.status_changed", occurred_at=now, payload={"status": value})

    if session.status == RuntimeStatus.CANCELLING:
        return [
            EventInput(type="session.cancelled", occurred_at=now),
            status(RuntimeStatus.CANCELLED),
        ]
    if not session.provider_session_id:
        # The provider never gave the conversation an id, so there is nothing to go back to.
        return [
            EventInput(
                type="session.failed",
                occurred_at=now,
                payload={
                    "code": "backend_restarted",
                    "message": (
                        "Agentango restarted before the agent could start. Send your message again."
                    ),
                    "recoverable": True,
                },
            ),
            status(RuntimeStatus.FAILED),
        ]
    summary = "Agentango restarted while the agent was working. Send a message to continue."
    return [
        EventInput(type="activity.reported", occurred_at=now, payload={"summary": summary}),
        status(RuntimeStatus.DISCONNECTED),
    ]


class RecoverBeforeFirstRequest:
    """ASGI wrapper that recovers sessions before the first request.

    Not when the process starts: a second backend started by mistake fails to take the port, but
    only after its startup, and it would close the sessions of the one that is running."""

    def __init__(self, application):
        self.application = application
        self.lock = asyncio.Lock()
        self.recovered = False

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            connections.remember_port(scope)
        if scope["type"] == "http" and not self.recovered:
            async with self.lock:
                if not self.recovered:
                    await self._recover()
        await self.application(scope, receive, send)

    async def _recover(self):
        try:
            # First, because a conversation must not open again while its old process uses it.
            await sync_to_async(end_orphan_processes)()
            await sync_to_async(recover_interrupted_sessions)()
            self.recovered = True
            await sync_to_async(deliver_all_work)()
        except Exception:
            # The next request tries again.
            logger.exception("Could not recover the sessions of the previous run")
