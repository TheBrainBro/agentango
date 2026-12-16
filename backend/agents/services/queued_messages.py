"""The messages that the user sent while the agent worked, and that wait for their turn.

Their status changes only with `message.status_changed` events. Each change checks, inside its
transaction, that the message still has the status it needs: the user can withdraw a message while
its turn begins, and only one of the two wins."""

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Q
from django.http import Http404
from django.utils import timezone

from agents.models import Message, MessageStatus

from .event_writer import EventInput, append_events


def is_queued(event_id):
    return Message.objects.filter(event_id=event_id, status=MessageStatus.QUEUED).exists()


@transaction.atomic
def receive_message(*, project_id, agent_id, session_id, event_id):
    """Mark the message as received by the agent. Returns False if it no longer waits."""
    message = (
        Message.objects.for_project(project_id)
        .select_for_update()
        .filter(session_id=session_id, event_id=event_id, status=MessageStatus.QUEUED)
        .first()
    )
    if message is None:
        return False
    _change(project_id, agent_id, session_id, [message], MessageStatus.DELIVERED)
    return True


@transaction.atomic
def withdraw_message(*, project_id, agent_id, session_id, event_id, command_id):
    """The user takes back a message before the agent receives it."""
    message = (
        Message.objects.for_project(project_id)
        .select_for_update()
        .filter(session_id=session_id, agent_id=agent_id, event_id=event_id)
        .first()
    )
    if message is None:
        raise Http404("This message was not found.")
    if message.status != MessageStatus.QUEUED:
        reason = (
            "The agent already received this message."
            if message.status == MessageStatus.DELIVERED
            else "This message no longer waits."
        )
        raise ValidationError({"message": reason})
    _change(
        project_id,
        agent_id,
        session_id,
        [message],
        MessageStatus.WITHDRAWN,
        command_id=str(command_id),
    )


@transaction.atomic
def discard_messages(*, project_id, agent_id, session_id, reason, event_ids=None):
    """The agent will not receive these messages, given by the ids of their events, or else every
    message that waits in the session.

    A provider can give one that the agent received for a turn that did not run."""
    waiting = Q(status=MessageStatus.QUEUED)
    if event_ids is not None:
        waiting = Q(event_id__in=list(event_ids)) & (waiting | Q(status=MessageStatus.DELIVERED))
    messages = list(
        Message.objects.for_project(project_id)
        .select_for_update()
        .filter(waiting, session_id=session_id)
        .order_by("event__session_sequence")
    )
    _change(project_id, agent_id, session_id, messages, MessageStatus.DISCARDED, reason=reason)
    return len(messages)


def _change(project_id, agent_id, session_id, messages, status, *, reason="", command_id=""):
    now = timezone.now()
    events = []
    for message in messages:
        payload = {"messageEventId": str(message.event_id), "status": status}
        if reason:
            payload["reason"] = reason
        events.append(
            EventInput(
                type="message.status_changed",
                occurred_at=now,
                command_id=command_id,
                payload=payload,
            )
        )
    append_events(project_id=project_id, agent_id=agent_id, session_id=session_id, events=events)
