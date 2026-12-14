from django.core.exceptions import ValidationError

from agents.models import Session
from agents.models.session import ANOTHER_ACTIVE_SESSION, TERMINAL_RUNTIME_STATUSES


def require_no_other_active_session(agent_id, session_id=None):
    """Reject a session while the agent has an active one, which can be `session_id` itself.

    Transactions take the write lock when they start, so in the transaction that opens the session
    no other request can open one after this check."""
    active = Session.objects.filter(agent_id=agent_id).exclude(status__in=TERMINAL_RUNTIME_STATUSES)
    if active.exclude(id=session_id).exists():
        raise ValidationError({"session": ANOTHER_ACTIVE_SESSION})
