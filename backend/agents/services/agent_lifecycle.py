from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from agents.models import (
    Agent,
    Approval,
    Artifact,
    CoordinationItem,
    Event,
    Message,
    Promotion,
    PullRequestStatus,
    Question,
    Relationship,
    Session,
    TaskClaim,
    TurnUsage,
)
from agents.models.session import TERMINAL_RUNTIME_STATUSES

from .attachments import delete_agent_attachments
from .coordination import close_coordination
from .workspace import remove_worktree


@transaction.atomic
def archive_agent(*, project_id, agent_id):
    agent = Agent.objects.select_for_update().get(id=agent_id, project_id=project_id)
    _require_inactive(agent)
    close_coordination(project_id=project_id, agent_id=agent_id)
    # It will not work again, so nothing can follow from it or go to it.
    _relationships_of(project_id, agent_id).delete()
    agent.status = "archived"
    agent.archived_at = timezone.now()
    agent.full_clean()
    agent.save(update_fields=["status", "archived_at", "updated_at"])
    return agent


@transaction.atomic
def delete_agent(*, project_id, agent_id):
    """Delete an agent and its history. Its worktree and its branch stay: they can have work.

    `delete_agent_worktree` deletes them first, when the user asks for it."""
    agent = Agent.objects.select_for_update().get(id=agent_id, project_id=project_id)
    _require_inactive(agent)
    # Also what it received, because the rows protect the agent.
    CoordinationItem.objects.for_project(project_id).filter(
        Q(sender_id=agent_id) | Q(recipient_id=agent_id)
    ).delete()
    _relationships_of(project_id, agent_id).delete()
    Artifact.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    TaskClaim.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    PullRequestStatus.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    Promotion.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    Approval.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    Question.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    Message.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    TurnUsage.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    # The knowledge that it wrote belongs to the project, so its history stays, with its name.
    Event.objects.filter(
        project_id=project_id, agent_id=agent_id, type__startswith="knowledge."
    ).update(agent=None)
    Event.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    delete_agent_attachments(project_id=project_id, agent_id=agent_id)
    Session.objects.filter(project_id=project_id, agent_id=agent_id).delete()
    agent.delete()


def delete_agent_worktree(*, project_id, agent_id):
    """Delete the folder of an agent that is not working. It runs Git: never in a transaction."""
    agent = Agent.objects.select_related("repository").get(id=agent_id, project_id=project_id)
    _require_inactive(agent)
    remove_worktree(agent)


def _relationships_of(project_id, agent_id):
    return Relationship.objects.for_project(project_id).filter(
        Q(source_id=agent_id) | Q(target_id=agent_id)
    )


def _require_inactive(agent):
    if agent.sessions.exclude(status__in=TERMINAL_RUNTIME_STATUSES).exists():
        raise ValidationError({"agent": "Stop this agent before archiving or deleting it."})
