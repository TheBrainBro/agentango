import uuid

from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q

from .agent import Agent
from .managers import ProjectScopedManager
from .project import Project
from .repository import Repository


class CoordinationKind(models.TextChoices):
    MESSAGE = "message", "Message"
    HANDOFF = "handoff", "Handoff"
    REVIEW = "review", "Review"
    BLOCKER = "blocker", "Blocker"


class CoordinationStatus(models.TextChoices):
    # It waits for the user.
    REQUESTED = "requested", "Requested"
    # It waits until its agent can receive it.
    PENDING = "pending", "Pending"
    DELIVERED = "delivered", "Delivered"
    ACCEPTED = "accepted", "Accepted"
    COMPLETED = "completed", "Completed"
    # By the agent that received it.
    REJECTED = "rejected", "Rejected"
    # By the user, before any agent received it.
    DECLINED = "declined", "Declined"
    CANCELLED = "cancelled", "Cancelled"


class CoordinationActor(models.TextChoices):
    USER = "user", "User"
    AGENT = "agent", "Agent"
    SYSTEM = "system", "System"


class ArtifactKind(models.TextChoices):
    BRANCH = "branch", "Branch"
    COMMIT = "commit", "Commit"
    FILE = "file", "File"
    PULL_REQUEST = "pull_request", "Pull request"
    ISSUE = "issue", "Issue"
    URL = "url", "Link"
    OTHER = "other", "Other"


class CoordinationItem(models.Model):
    """What an agent sends to another one, or to the user. Its history is in the events."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(
        Project, on_delete=models.PROTECT, related_name="coordination_items"
    )
    kind = models.CharField(max_length=16, choices=CoordinationKind)
    sender = models.ForeignKey(Agent, on_delete=models.PROTECT, related_name="sent_items")
    # Without one, it is for the user.
    recipient = models.ForeignKey(
        Agent, on_delete=models.PROTECT, related_name="received_items", null=True, blank=True
    )
    requested_by = models.CharField(max_length=16, choices=CoordinationActor)
    content = models.TextField()
    # References, as they were when it was sent. Never the content of the files.
    artifacts = models.JSONField(default=list, blank=True)
    # What was not committed in the folder of the sender, if it is known.
    uncommitted_changes = models.PositiveIntegerField(null=True, blank=True)
    status = models.CharField(max_length=16, choices=CoordinationStatus)
    # What the last change of status said: a result, or the reason.
    note = models.TextField(blank=True)
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField()
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "created_at", "id"]
        indexes = [
            models.Index(
                fields=["recipient", "created_at"],
                condition=Q(status="pending"),
                name="coordination_pending_idx",
            ),
            models.Index(fields=["project", "-created_at"], name="coordination_project_idx"),
        ]

    def clean(self):
        super().clean()
        if self.sender_id and self.sender.project_id != self.project_id:
            raise ValidationError({"sender": "The sender must belong to this project."})
        if self.recipient_id and self.recipient.project_id != self.project_id:
            raise ValidationError({"recipient": "The recipient must belong to this project."})
        if self.recipient_id and self.recipient_id == self.sender_id:
            raise ValidationError({"recipient": "An agent cannot send this to itself."})
        for_user = {CoordinationKind.BLOCKER, CoordinationKind.REVIEW}
        if not self.recipient_id and self.kind not in for_user:
            raise ValidationError({"recipient": "Choose the agent that receives this."})
        if self.recipient_id and self.kind == CoordinationKind.BLOCKER:
            raise ValidationError({"recipient": "A blocker is for the user."})


class Artifact(models.Model):
    """A reference to a piece of work that an agent shares with the others of its project."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="artifacts")
    agent = models.ForeignKey(Agent, on_delete=models.PROTECT, related_name="artifacts")
    kind = models.CharField(max_length=16, choices=ArtifactKind)
    title = models.CharField(max_length=200)
    reference = models.CharField(max_length=1024)
    created_at = models.DateTimeField()
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "created_at", "id"]

    def clean(self):
        super().clean()
        if self.agent_id and self.agent.project_id != self.project_id:
            raise ValidationError({"agent": "The agent must belong to this project."})


class TaskClaim(models.Model):
    """An agent works on an issue of its codebase, so the others leave it alone."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="task_claims")
    repository = models.ForeignKey(Repository, on_delete=models.PROTECT, related_name="task_claims")
    agent = models.ForeignKey(Agent, on_delete=models.PROTECT, related_name="task_claims")
    issue = models.PositiveIntegerField()
    claimed_at = models.DateTimeField()
    released_at = models.DateTimeField(null=True, blank=True)
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "claimed_at", "id"]
        constraints = [
            models.CheckConstraint(condition=Q(issue__gte=1), name="task_claim_issue_positive"),
            models.UniqueConstraint(
                fields=["repository", "issue"],
                condition=Q(released_at__isnull=True),
                name="task_claim_one_agent_per_issue",
                violation_error_message="Another agent already works on this issue.",
            ),
        ]

    def clean(self):
        super().clean()
        if self.agent_id and self.agent.project_id != self.project_id:
            raise ValidationError({"agent": "The agent must belong to this project."})
        if self.repository_id and self.repository.project_id != self.project_id:
            raise ValidationError({"repository": "The codebase must belong to this project."})
