import uuid

from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q

from .agent import Agent
from .managers import ProjectScopedManager
from .project import Project
from .session import DataOrigin, Session


class ProjectEventCursor(models.Model):
    project = models.OneToOneField(Project, on_delete=models.PROTECT, primary_key=True)
    next_sequence = models.PositiveBigIntegerField(default=1)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(next_sequence__gte=1), name="project_cursor_sequence_positive"
            )
        ]


class Event(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    schema_version = models.PositiveSmallIntegerField(default=1)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="events")
    # Only the project knowledge has events without an agent: the ones of the user.
    agent = models.ForeignKey(
        Agent, on_delete=models.PROTECT, related_name="events", null=True, blank=True
    )
    # The coordination between agents is not part of any conversation, so it has neither.
    session = models.ForeignKey(
        Session, on_delete=models.PROTECT, related_name="events", null=True, blank=True
    )
    session_sequence = models.PositiveBigIntegerField(null=True, blank=True)
    project_sequence = models.PositiveBigIntegerField()
    type = models.CharField(max_length=100)
    origin = models.CharField(max_length=16, choices=DataOrigin)
    occurred_at = models.DateTimeField()
    recorded_at = models.DateTimeField(auto_now_add=True)
    command_id = models.CharField(max_length=255, blank=True)
    payload = models.JSONField(default=dict, blank=True)
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "project_sequence"]
        constraints = [
            models.CheckConstraint(
                condition=Q(schema_version__gte=1), name="event_schema_positive"
            ),
            models.CheckConstraint(
                condition=Q(session_sequence__gte=1), name="event_session_sequence_positive"
            ),
            models.CheckConstraint(
                condition=Q(project_sequence__gte=1), name="event_project_sequence_positive"
            ),
            models.CheckConstraint(
                condition=(
                    Q(session__isnull=True, session_sequence__isnull=True)
                    | Q(session__isnull=False, session_sequence__isnull=False)
                ),
                name="event_sequence_with_session",
            ),
            models.CheckConstraint(
                condition=Q(agent__isnull=False) | Q(type__startswith="knowledge."),
                name="event_agent_unless_knowledge",
            ),
            models.UniqueConstraint(
                fields=["session", "session_sequence"], name="event_unique_session_sequence"
            ),
            models.UniqueConstraint(
                fields=["project", "project_sequence"], name="event_unique_project_sequence"
            ),
            models.UniqueConstraint(
                fields=["session", "command_id", "type"],
                condition=~Q(command_id=""),
                name="event_unique_session_command_type",
            ),
        ]
        indexes = [
            models.Index(fields=["project", "project_sequence"], name="event_project_order_idx"),
            models.Index(fields=["session", "session_sequence"], name="event_session_order_idx"),
            models.Index(fields=["project", "occurred_at"], name="event_project_time_idx"),
            models.Index(fields=["agent", "occurred_at"], name="event_agent_time_idx"),
            models.Index(fields=["project", "type", "occurred_at"], name="event_project_type_idx"),
            models.Index(
                fields=["session", "command_id"],
                condition=~Q(command_id=""),
                name="event_session_command_idx",
            ),
        ]

    def clean(self):
        super().clean()
        if self.session_id and self.session.project_id != self.project_id:
            raise ValidationError({"session": "The session must belong to the event project."})
        if self.agent_id and self.agent.project_id != self.project_id:
            raise ValidationError({"agent": "The agent must belong to the event project."})
        if self.session_id and self.agent_id and self.session.agent_id != self.agent_id:
            raise ValidationError({"agent": "The agent must own the event session."})
        if not isinstance(self.payload, dict):
            raise ValidationError({"payload": "Event payloads must be JSON objects."})


class MessageRole(models.TextChoices):
    USER = "user", "User"
    ASSISTANT = "assistant", "Assistant"
    SYSTEM = "system", "System"


class MessageStatus(models.TextChoices):
    """Whether the agent received a message. Only a message sent while it works waits."""

    QUEUED = "queued", "Queued"
    DELIVERED = "delivered", "Delivered"
    WITHDRAWN = "withdrawn", "Withdrawn"
    DISCARDED = "discarded", "Discarded"


class Message(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="messages")
    agent = models.ForeignKey(Agent, on_delete=models.PROTECT, related_name="messages")
    session = models.ForeignKey(Session, on_delete=models.PROTECT, related_name="messages")
    event = models.OneToOneField(Event, on_delete=models.PROTECT, related_name="message")
    role = models.CharField(max_length=16, choices=MessageRole)
    # Empty when the user only sent images.
    content = models.TextField(blank=True)
    command_id = models.CharField(max_length=255)
    status = models.CharField(max_length=16, choices=MessageStatus, default=MessageStatus.DELIVERED)
    created_at = models.DateTimeField()
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["session_id", "event__session_sequence"]
        indexes = [
            models.Index(fields=["session", "created_at"], name="message_session_time_idx"),
            models.Index(fields=["project", "created_at"], name="message_project_time_idx"),
        ]

    def clean(self):
        super().clean()
        if self.event_id and self.event.type != "message.created":
            raise ValidationError({"event": "Messages require a message.created event."})
        self._validate_scope()

    def _validate_scope(self):
        if self.session_id and self.session.project_id != self.project_id:
            raise ValidationError({"session": "The session must belong to the message project."})
        if self.agent_id and self.agent.project_id != self.project_id:
            raise ValidationError({"agent": "The agent must belong to the message project."})
        if self.event_id and (
            self.event.project_id != self.project_id
            or self.event.session_id != self.session_id
            or self.event.agent_id != self.agent_id
        ):
            raise ValidationError({"event": "The event must match the message scope."})


class ApprovalStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    APPROVED = "approved", "Approved"
    REJECTED = "rejected", "Rejected"
    CANCELLED = "cancelled", "Cancelled"


class Approval(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="approvals")
    agent = models.ForeignKey(Agent, on_delete=models.PROTECT, related_name="approvals")
    session = models.ForeignKey(Session, on_delete=models.PROTECT, related_name="approvals")
    requested_event = models.OneToOneField(
        Event, on_delete=models.PROTECT, related_name="requested_approval"
    )
    resolved_event = models.OneToOneField(
        Event,
        on_delete=models.PROTECT,
        related_name="resolved_approval",
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=255)
    summary = models.TextField()
    status = models.CharField(max_length=16, choices=ApprovalStatus, default=ApprovalStatus.PENDING)
    requested_at = models.DateTimeField()
    resolved_at = models.DateTimeField(null=True, blank=True)
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "-requested_at"]
        constraints = [
            models.CheckConstraint(
                condition=(Q(status="pending", resolved_at__isnull=True) | ~Q(status="pending")),
                name="approval_pending_unresolved",
            ),
            models.CheckConstraint(
                condition=(Q(status="pending") | Q(resolved_at__isnull=False)),
                name="approval_resolution_timestamp",
            ),
        ]
        indexes = [
            models.Index(
                fields=["project", "requested_at"],
                condition=Q(status="pending"),
                name="approval_pending_project_idx",
            )
        ]

    def clean(self):
        super().clean()
        if self.requested_event_id and self.requested_event.type != "approval.requested":
            raise ValidationError(
                {"requested_event": "Approvals require an approval.requested event."}
            )
        if self.resolved_event_id and self.resolved_event.type != "approval.resolved":
            raise ValidationError(
                {"resolved_event": "Resolved approvals require an approval.resolved event."}
            )
        if self.status == ApprovalStatus.PENDING and (
            self.resolved_event_id or self.resolved_at is not None
        ):
            raise ValidationError("Pending approvals cannot be resolved.")
        if self.status != ApprovalStatus.PENDING and self.resolved_at is None:
            raise ValidationError("Resolved approvals require a timestamp.")
        # A cancelled approval was never answered: it closed with its session.
        if (
            self.status in {ApprovalStatus.APPROVED, ApprovalStatus.REJECTED}
            and not self.resolved_event_id
        ):
            raise ValidationError("Resolved approvals require an event.")
        for field_name in ("agent", "session", "requested_event", "resolved_event"):
            object_id = getattr(self, f"{field_name}_id")
            if object_id and getattr(self, field_name).project_id != self.project_id:
                raise ValidationError(
                    {field_name: "The reference must belong to the approval project."}
                )


class QuestionStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    ANSWERED = "answered", "Answered"
    SKIPPED = "skipped", "Skipped"
    CANCELLED = "cancelled", "Cancelled"


class Question(models.Model):
    """One or more questions that an agent asked at once. Their text and their answers are in the
    events."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="questions")
    agent = models.ForeignKey(Agent, on_delete=models.PROTECT, related_name="questions")
    session = models.ForeignKey(Session, on_delete=models.PROTECT, related_name="questions")
    requested_event = models.OneToOneField(
        Event, on_delete=models.PROTECT, related_name="requested_question"
    )
    resolved_event = models.OneToOneField(
        Event,
        on_delete=models.PROTECT,
        related_name="resolved_question",
        null=True,
        blank=True,
    )
    status = models.CharField(max_length=16, choices=QuestionStatus, default=QuestionStatus.PENDING)
    requested_at = models.DateTimeField()
    resolved_at = models.DateTimeField(null=True, blank=True)
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "-requested_at"]
        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(status="pending", resolved_at__isnull=True)
                    | (~Q(status="pending") & Q(resolved_at__isnull=False))
                ),
                name="question_resolution_timestamp",
            ),
        ]
        indexes = [
            models.Index(
                fields=["project", "requested_at"],
                condition=Q(status="pending"),
                name="question_pending_project_idx",
            )
        ]

    def clean(self):
        super().clean()
        if self.requested_event_id and self.requested_event.type != "question.requested":
            raise ValidationError(
                {"requested_event": "Questions require a question.requested event."}
            )
        if self.resolved_event_id and self.resolved_event.type != "question.resolved":
            raise ValidationError(
                {"resolved_event": "Resolved questions require a question.resolved event."}
            )
        if self.status == QuestionStatus.PENDING and self.resolved_event_id:
            raise ValidationError("Pending questions cannot be resolved.")
        # A cancelled question was never answered: it closed with its session.
        if (
            self.status in {QuestionStatus.ANSWERED, QuestionStatus.SKIPPED}
            and not self.resolved_event_id
        ):
            raise ValidationError("Resolved questions require an event.")
        for field_name in ("agent", "session", "requested_event", "resolved_event"):
            object_id = getattr(self, f"{field_name}_id")
            if object_id and getattr(self, field_name).project_id != self.project_id:
                raise ValidationError(
                    {field_name: "The reference must belong to the question project."}
                )
