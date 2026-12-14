from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from agents.models import Agent, Approval, Event, Message, Question, Session
from agents.models.session import TERMINAL_RUNTIME_STATUSES


@transaction.atomic
def archive_agent(*, project_id, agent_id):
    agent = Agent.objects.select_for_update().get(id=agent_id, project_id=project_id)
    _require_inactive(agent)
    agent.status = "archived"
    agent.archived_at = timezone.now()
    agent.full_clean()
    agent.save(update_fields=["status", "archived_at", "updated_at"])
    return agent


@transaction.atomic
def delete_agent(*, project_id, agent_id):
    """Delete an agent and its history. Its worktree and its branch stay: they can have work."""
    agent = Agent.objects.select_for_update().get(id=agent_id, project_id=project_id)
    _require_inactive(agent)
    Approval.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    Question.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    Message.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    Event.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    Session.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    agent.delete()


def _require_inactive(agent):
    if agent.sessions.exclude(status__in=TERMINAL_RUNTIME_STATUSES).exists():
        raise ValidationError({"agent": "Stop this agent before archiving or deleting it."})
