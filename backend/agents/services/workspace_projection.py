"""What the workspace events of an agent change. They belong to the project, not a conversation."""

from django.core.exceptions import ValidationError

from agents.models import Agent


def _workspace_changed(event, payload):
    branch, reason = payload.get("branch"), payload.get("keptReason")
    if not all(value is None or isinstance(value, str) for value in (branch, reason)):
        raise ValidationError({"payload": "Invalid workspace change."})
    Agent.objects.filter(id=event.agent_id, project_id=event.project_id).update(
        kept_branch=(branch or "") if reason else "", kept_reason=reason or ""
    )


WORKSPACE_EVENTS = {"workspace.changed": _workspace_changed}


def apply_workspace_event(event):
    WORKSPACE_EVENTS[event.type](event, event.payload)
