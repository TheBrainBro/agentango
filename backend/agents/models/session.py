import uuid

from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q

from .agent import Agent
from .managers import ProjectScopedManager
from .project import Project


class DataOrigin(models.TextChoices):
    LIVE = "live", "Live"
    SIMULATED = "simulated", "Simulated"
    UNAVAILABLE = "unavailable", "Unavailable"


class RuntimeStatus(models.TextChoices):
    STARTING = "starting", "Starting"
    RUNNING = "running", "Running"
    WAITING_FOR_INPUT = "waiting_for_input", "Waiting for input"
    WAITING_FOR_APPROVAL = "waiting_for_approval", "Waiting for approval"
    CANCELLING = "cancelling", "Cancelling"
    CANCELLED = "cancelled", "Cancelled"
    COMPLETED = "completed", "Completed"
    FAILED = "failed", "Failed"
    DISCONNECTED = "disconnected", "Disconnected"


TERMINAL_RUNTIME_STATUSES = {
    RuntimeStatus.CANCELLED,
    RuntimeStatus.COMPLETED,
    RuntimeStatus.FAILED,
}

ANOTHER_ACTIVE_SESSION = (
    "This agent already has an open conversation. "
    "Continue it, or close it before starting another one."
)


class Session(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="sessions")
    agent = models.ForeignKey(Agent, on_delete=models.PROTECT, related_name="sessions")
    provider = models.CharField(max_length=100)
    provider_session_id = models.CharField(max_length=255, blank=True)
    status = models.CharField(max_length=32, choices=RuntimeStatus, default=RuntimeStatus.STARTING)
    origin = models.CharField(max_length=16, choices=DataOrigin, default=DataOrigin.LIVE)
    # The process of the provider, to end it if the backend dies without doing it.
    process_id = models.PositiveIntegerField(null=True, blank=True)
    process_started_at = models.DateTimeField(null=True, blank=True)
    next_event_sequence = models.PositiveBigIntegerField(default=1)
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True, blank=True)
    last_event_at = models.DateTimeField(null=True, blank=True)
    # The last `context.reported`: the events that the browser loads first can be newer.
    context_usage = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "-started_at", "id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(next_event_sequence__gte=1), name="session_next_sequence_positive"
            ),
            models.UniqueConstraint(
                fields=["project", "provider", "provider_session_id"],
                condition=~Q(provider_session_id=""),
                name="session_unique_provider_id_project",
            ),
            # Two sessions of an agent would work in the same folder at once.
            models.UniqueConstraint(
                fields=["agent"],
                condition=~Q(status__in=sorted(TERMINAL_RUNTIME_STATUSES)),
                name="session_one_active_per_agent",
                violation_error_message=ANOTHER_ACTIVE_SESSION,
            ),
        ]
        indexes = [
            models.Index(fields=["project", "status"], name="session_project_status_idx"),
            models.Index(fields=["agent", "-started_at"], name="session_agent_started_idx"),
        ]

    def clean(self):
        super().clean()
        if self.agent_id and self.agent.project_id != self.project_id:
            raise ValidationError({"agent": "The agent must belong to the session project."})
        if self.status in TERMINAL_RUNTIME_STATUSES and self.ended_at is None:
            raise ValidationError({"ended_at": "Terminal sessions require an end timestamp."})
        if self.status not in TERMINAL_RUNTIME_STATUSES and self.ended_at is not None:
            raise ValidationError({"ended_at": "Only terminal sessions may have an end timestamp."})
