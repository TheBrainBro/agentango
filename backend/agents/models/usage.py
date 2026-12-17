import uuid

from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q

from .agent import Agent
from .event import Event
from .managers import ProjectScopedManager
from .project import Project
from .session import Session


class TurnOutcome(models.TextChoices):
    COMPLETED = "completed", "Completed"
    FAILED = "failed", "Failed"
    INTERRUPTED = "interrupted", "Interrupted"
    # Turns reported before Agentango kept how they ended.
    UNKNOWN = "unknown", "Unknown"


class TurnUsage(models.Model):
    """What one turn of an agent used, from its `usage.reported` event.

    A null count is one that the provider did not report, never zero. The cost is an estimate of
    what the turn would cost at API prices, which is not what a subscription bills."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="turn_usages")
    agent = models.ForeignKey(Agent, on_delete=models.PROTECT, related_name="turn_usages")
    session = models.ForeignKey(Session, on_delete=models.PROTECT, related_name="turn_usages")
    event = models.OneToOneField(Event, on_delete=models.PROTECT, related_name="turn_usage")
    provider = models.CharField(max_length=100)
    outcome = models.CharField(max_length=16, choices=TurnOutcome)
    # Input that the model read without a cache.
    input_tokens = models.PositiveBigIntegerField(null=True, blank=True)
    output_tokens = models.PositiveBigIntegerField(null=True, blank=True)
    cache_read_tokens = models.PositiveBigIntegerField(null=True, blank=True)
    cache_write_tokens = models.PositiveBigIntegerField(null=True, blank=True)
    # Part of the output: the model thinking.
    reasoning_tokens = models.PositiveBigIntegerField(null=True, blank=True)
    estimated_cost_usd = models.FloatField(null=True, blank=True)
    occurred_at = models.DateTimeField()
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "occurred_at"]
        constraints = [
            models.CheckConstraint(
                condition=Q(estimated_cost_usd__isnull=True) | Q(estimated_cost_usd__gte=0),
                name="turn_usage_cost_not_negative",
            ),
        ]
        indexes = [
            models.Index(fields=["project", "occurred_at"], name="turn_usage_project_time_idx"),
        ]

    def clean(self):
        super().clean()
        if self.event_id and self.event.type != "usage.reported":
            raise ValidationError({"event": "Turn usage requires a usage.reported event."})
        if self.session_id and self.session.project_id != self.project_id:
            raise ValidationError({"session": "The session must belong to the project."})
        if self.agent_id and self.agent.project_id != self.project_id:
            raise ValidationError({"agent": "The agent must belong to the project."})
        if self.session_id and self.agent_id and self.session.agent_id != self.agent_id:
            raise ValidationError({"agent": "The agent must own the session."})
