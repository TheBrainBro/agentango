import uuid

from django.core.exceptions import ValidationError
from django.db import models

from .agent import Agent
from .coordination import CoordinationActor
from .managers import ProjectScopedManager
from .project import Project


class KnowledgeKind(models.TextChoices):
    DECISION = "decision", "Decision"
    FINDING = "finding", "Finding"
    CONVENTION = "convention", "Convention"
    PITFALL = "pitfall", "Pitfall"


class KnowledgeEntry(models.Model):
    """Something that every agent of a project should know: a decision of the user, a finding
    about the code, a convention or a pitfall. The `knowledge.*` events change it.

    Who wrote it is the user or an agent. The name of the agent stays when the agent is deleted."""

    AUTHORS = (CoordinationActor.USER, CoordinationActor.AGENT)

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="knowledge")
    kind = models.CharField(max_length=16, choices=KnowledgeKind)
    title = models.CharField(max_length=120)
    content = models.TextField(max_length=2000)
    created_by = models.CharField(max_length=16, choices=CoordinationActor)
    created_by_agent = models.ForeignKey(
        Agent, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    created_by_name = models.CharField(max_length=255, blank=True)
    updated_by = models.CharField(max_length=16, choices=CoordinationActor)
    updated_by_agent = models.ForeignKey(
        Agent, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    updated_by_name = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField()
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "-updated_at", "id"]
        indexes = [
            models.Index(fields=["project", "updated_at"], name="knowledge_project_time_idx"),
        ]

    def clean(self):
        super().clean()
        for field in ("created_by", "updated_by"):
            if getattr(self, field) not in self.AUTHORS:
                raise ValidationError({field: "The user or an agent writes it."})
        for field in ("created_by_agent", "updated_by_agent"):
            agent = getattr(self, field)
            if agent is not None and agent.project_id != self.project_id:
                raise ValidationError({field: "The agent must belong to this project."})
