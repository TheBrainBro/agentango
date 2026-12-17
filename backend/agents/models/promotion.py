import uuid

from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q

from .agent import Agent
from .coordination import CoordinationActor
from .environment import EnvironmentTransition
from .managers import ProjectScopedManager
from .project import Project
from .repository import Repository


class PromotionStatus(models.TextChoices):
    # The transition needs the approval of the user, and it has not come yet.
    AWAITING_APPROVAL = "awaiting_approval", "Awaiting approval"
    # It can go ahead, but its pull request is not open yet: GitHub could not open it.
    APPROVED = "approved", "Approved"
    REJECTED = "rejected", "Rejected"
    # Its pull request is open, waiting for someone to merge it on GitHub.
    OPENED = "opened", "Opened"
    MERGED = "merged", "Merged"
    # Its pull request was closed without a merge.
    CLOSED = "closed", "Closed"


# Until one of them ends, another promotion between the same branches returns the same one.
ACTIVE_PROMOTION_STATUSES = (
    PromotionStatus.AWAITING_APPROVAL,
    PromotionStatus.APPROVED,
    PromotionStatus.OPENED,
)


class Promotion(models.Model):
    """A request to move what one environment has to the next one, through a pull request.

    Only the events `promotion.requested` and `promotion.status_changed` change it. Agentango
    never merges it: someone does it on GitHub, and Agentango sees it."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="promotions")
    # The agent that asked for it, or for which the user asked.
    agent = models.ForeignKey(Agent, on_delete=models.PROTECT, related_name="promotions")
    repository = models.ForeignKey(Repository, on_delete=models.PROTECT, related_name="promotions")
    transition = models.ForeignKey(
        EnvironmentTransition, on_delete=models.PROTECT, related_name="promotions"
    )
    # The branches as they were when it was asked, whatever the graph says later.
    source_branch = models.CharField(max_length=255)
    target_branch = models.CharField(max_length=255)
    requires_approval = models.BooleanField(default=True)
    requested_by = models.CharField(max_length=16, choices=CoordinationActor)
    summary = models.TextField(blank=True)
    status = models.CharField(max_length=24, choices=PromotionStatus)
    # Why it was rejected, or why GitHub could not open its pull request.
    note = models.TextField(blank=True)
    pull_request_number = models.PositiveIntegerField(null=True, blank=True)
    pull_request_url = models.URLField(max_length=2048, blank=True)
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField()
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "-created_at", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["repository", "source_branch", "target_branch"],
                condition=Q(status__in=ACTIVE_PROMOTION_STATUSES),
                name="promotion_one_active",
            ),
            models.CheckConstraint(
                condition=~Q(source_branch=models.F("target_branch")),
                name="promotion_not_self",
            ),
        ]
        indexes = [
            models.Index(fields=["project", "status"], name="promotion_project_status_idx"),
            models.Index(fields=["agent", "created_at"], name="promotion_agent_time_idx"),
        ]

    def clean(self):
        super().clean()
        for field_name in ("agent", "repository", "transition"):
            reference = getattr(self, field_name)
            if reference.project_id != self.project_id:
                raise ValidationError(
                    {field_name: "The reference must belong to the promotion project."}
                )
