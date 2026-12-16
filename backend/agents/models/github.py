import uuid

from django.core.exceptions import ValidationError
from django.db import models

from .agent import Agent
from .managers import ProjectScopedManager
from .project import Project
from .repository import Repository


class PullRequestState(models.TextChoices):
    OPEN = "open", "Open"
    MERGED = "merged", "Merged"
    CLOSED = "closed", "Closed"


class ChecksState(models.TextChoices):
    PASSING = "passing", "Passing"
    FAILING = "failing", "Failing"
    PENDING = "pending", "Pending"
    # The commit has no checks.
    NONE = "none", "None"


class PullRequestStatus(models.Model):
    """The last pull request and checks that Agentango saw for the branch of an agent.

    Only the events `github.pull_request.changed` and `github.checks.changed` change it, so a new
    look at GitHub records something only when it is different."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(
        Project, on_delete=models.PROTECT, related_name="pull_request_statuses"
    )
    repository = models.ForeignKey(
        Repository, on_delete=models.PROTECT, related_name="pull_request_statuses"
    )
    agent = models.OneToOneField(
        Agent, on_delete=models.PROTECT, related_name="pull_request_status"
    )
    number = models.PositiveIntegerField()
    title = models.CharField(max_length=500, blank=True)
    url = models.URLField(max_length=2048, blank=True)
    state = models.CharField(max_length=16, choices=PullRequestState)
    draft = models.BooleanField(default=False)
    head_sha = models.CharField(max_length=64, blank=True)
    checks_state = models.CharField(max_length=16, choices=ChecksState, default=ChecksState.NONE)
    updated_at = models.DateTimeField()
    objects = ProjectScopedManager()

    def clean(self):
        super().clean()
        if self.agent_id and self.agent.project_id != self.project_id:
            raise ValidationError({"agent": "The agent must belong to this project."})
        if self.repository_id and self.repository.project_id != self.project_id:
            raise ValidationError({"repository": "The codebase must belong to this project."})
