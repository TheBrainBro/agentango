import uuid

from django.core.exceptions import ValidationError
from django.db import models

from .managers import ProjectScopedManager
from .project import Project
from .repository import Repository


class AgentStatus(models.TextChoices):
    IDLE = "idle", "Idle"
    ACTIVE = "active", "Active"
    ARCHIVED = "archived", "Archived"


class ApprovalMode(models.TextChoices):
    ASK = "ask", "Ask"
    AUTO_REVIEW = "auto_review", "Auto review"


class Agent(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="agents")
    repository = models.ForeignKey(
        Repository, on_delete=models.PROTECT, related_name="agents", null=True, blank=True
    )
    name = models.CharField(max_length=200)
    provider = models.CharField(max_length=100)
    model = models.CharField(max_length=100, blank=True)
    reasoning_effort = models.CharField(max_length=32, blank=True)
    approval_mode = models.CharField(
        max_length=16, choices=ApprovalMode, default=ApprovalMode.ASK
    )
    definition = models.TextField(blank=True)
    status = models.CharField(max_length=16, choices=AgentStatus, default=AgentStatus.IDLE)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    archived_at = models.DateTimeField(null=True, blank=True)
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "name", "id"]
        constraints = [
            models.UniqueConstraint(fields=["project", "name"], name="agent_unique_name_project")
        ]
        indexes = [models.Index(fields=["project", "status"], name="agent_project_status_idx")]

    def clean(self):
        super().clean()
        if self.repository_id and self.repository.project_id != self.project_id:
            raise ValidationError(
                {"repository": "The repository must belong to the agent project."}
            )
        if self.status == AgentStatus.ARCHIVED and self.archived_at is None:
            raise ValidationError({"archived_at": "Archived agents require an archive timestamp."})
        if self.status != AgentStatus.ARCHIVED and self.archived_at is not None:
            raise ValidationError(
                {"archived_at": "Only archived agents may have an archive timestamp."}
            )

    def __str__(self):
        return self.name
