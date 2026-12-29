"""How long an action of the user takes to reach the interface, in the log of the backend.

Off unless `AGENTANGO_TIMING=1`. It writes kinds, routes, ids and durations, never what the user or
the agents wrote."""

import logging
import time

from django.conf import settings
from django.utils import timezone

logger = logging.getLogger("agentango.timing")


def log_request(request, response, started):
    route = request.resolver_match.route if request.resolver_match else "unresolved"
    logger.info(
        "request %s %s status=%s took=%dms",
        request.method,
        route,
        response.status_code,
        (time.monotonic() - started) * 1000,
    )


def log_streamed(event):
    """`written` goes from the moment the event happened to its row: it includes the wait for the
    write lock. `sent` goes from the row to the event stream."""
    if not settings.AGENTANGO_TIMING:
        return
    logger.info(
        "event %s project=%s sequence=%s written=%dms sent=%dms",
        event.type,
        event.project_id,
        event.project_sequence,
        _ms(event.recorded_at - event.occurred_at),
        _ms(timezone.now() - event.recorded_at),
    )


def log_shown(sample):
    """What the interface measured: `received` goes from the moment the backend sent the event to
    the moment the tab got it, and `shown` to the first paint after it."""
    logger.info(
        "shown %s project=%s sequence=%s received=%dms shown=%dms",
        sample["type"],
        sample["project_id"],
        sample["project_sequence"],
        sample["received_ms"],
        sample["shown_ms"],
    )


def _ms(delta):
    return delta.total_seconds() * 1000
