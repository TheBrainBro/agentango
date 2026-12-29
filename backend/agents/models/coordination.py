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
    # The agent that received it did it, and the work is not right yet.
    NEEDS_CHANGES = "needs_changes", "Needs changes"
    # By the agent that received it.
    REJECTED = "rejected", "Rejected"
    # By the user, before any agent received it.
    DECLINED = "declined", "Declined"
    CANCELLED = "cancelled", "Cancelled"


class CoordinationActor(models.TextChoices):
    USER = "user", "User"
    AGENT = "agent", "Agent"
    SYSTEM = "system", "System"
    # A relationship that the user created sends it on its own when a turn ends.
    RELATIONSHIP = "relationship", "Relationship"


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
    # What the sender was asked in its last turn, and what it answered, so the recipient sees the
    # work and can judge it.
    sender_request = models.TextField(blank=True)
    sender_response = models.TextField(blank=True)
    status = models.CharField(max_length=16, choices=CoordinationStatus)
    # What the last change of status said: a result, or the reason.
    note = models.TextField(blank=True)
    # The relationship that sent it, while it exists.
    relationship = models.ForeignKey(
        "Relationship",
        on_delete=models.SET_NULL,
        related_name="items",
        null=True,
        blank=True,
    )
    # The work that began with one message of the user. Each relationship sends one item in each
    # round of it at most, so a cycle of relationships ends.
    chain = models.UUIDField(null=True, blank=True)
    # It grows each time the work goes back to be changed.
    round = models.PositiveSmallIntegerField(default=1)
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField()
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "created_at", "id"]
        indexes = [
            models.Index(fields=["relationship", "chain"], name="coordination_chain_idx"),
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


class Relationship(models.Model):
    """An arrow of the canvas that lasts: each time its source ends a turn well, its target gets
    a message, a handoff or a review with the last answer of the source.

    It is a setting of the user, like an agent, so it changes without events. What it sends is
    recorded as any other item."""

    KINDS = (CoordinationKind.MESSAGE, CoordinationKind.HANDOFF, CoordinationKind.REVIEW)
    MAX_ROUNDS = 10

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="relationships")
    kind = models.CharField(max_length=16, choices=CoordinationKind)
    source = models.ForeignKey(Agent, on_delete=models.CASCADE, related_name="outgoing")
    target = models.ForeignKey(Agent, on_delete=models.CASCADE, related_name="incoming")
    # What the user asks the target to do each time.
    instructions = models.TextField()
    # With it, the relationship is a cycle, and this is how many times it sends in one chain at
    # most. A review goes back to its source while the reviewer asks for changes. A handoff only
    # goes when its source asks for changes in the work that it received.
    max_rounds = models.PositiveSmallIntegerField(null=True, blank=True)
    paused = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "created_at", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["source", "target", "kind"],
                name="relationship_unique_kind",
                violation_error_message="This relationship already exists.",
            ),
        ]

    def clean(self):
        super().clean()
        if self.kind not in self.KINDS:
            raise ValidationError({"kind": "Choose message, handoff or review."})
        if self.source_id and self.source.project_id != self.project_id:
            raise ValidationError({"source": "The agent must belong to this project."})
        if self.target_id and self.target.project_id != self.project_id:
            raise ValidationError({"target": "The agent must belong to this project."})
        if self.source_id and self.source_id == self.target_id:
            raise ValidationError({"target": "An agent cannot relate to itself."})
        if self.max_rounds is not None:
            if self.kind == CoordinationKind.MESSAGE:
                raise ValidationError({"max_rounds": "A message starts no work to repeat."})
            if not 1 <= self.max_rounds <= self.MAX_ROUNDS:
                raise ValidationError({"max_rounds": f"Choose from 1 to {self.MAX_ROUNDS} rounds."})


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
    # As GitHub showed the issue when it was claimed. Empty when GitHub could not be asked.
    title = models.CharField(max_length=500, blank=True)
    url = models.URLField(max_length=2048, blank=True)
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
