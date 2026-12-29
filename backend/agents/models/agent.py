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


class WorkspaceMode(models.TextChoices):
    FOLDER = "folder", "Project folder"
    WORKTREE = "worktree", "Own worktree"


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
    approval_mode = models.CharField(max_length=16, choices=ApprovalMode, default=ApprovalMode.ASK)
    definition = models.TextField(blank=True)
    # Each handoff or review that it receives starts in a conversation of its own, never messages.
    new_conversation_per_task = models.BooleanField(default=False)
    # The work that its relationships bring in the same chain starts one turn, when all of it
    # arrived, instead of one turn for each.
    wait_for_all = models.BooleanField(default=False)
    workspace_mode = models.CharField(
        max_length=16, choices=WorkspaceMode, default=WorkspaceMode.FOLDER
    )
    # Where its worktree begins. Empty is the commit that the folder of the project is in.
    base_branch = models.CharField(max_length=255, blank=True)
    # These are empty until its first task creates the worktree. `workspace_path` is where the agent
    # works inside it. The user or the agent can change to another branch later.
    branch = models.CharField(max_length=255, blank=True)
    base_commit = models.CharField(max_length=64, blank=True)
    workspace_path = models.CharField(max_length=1024, blank=True)
    # Why a new conversation did not move the worktree to its base, and the branch it stayed in.
    # Only the event `workspace.changed` changes them.
    kept_branch = models.CharField(max_length=255, blank=True)
    kept_reason = models.CharField(max_length=500, blank=True)
    # What the agent said it does, for the other agents, and the conversation where it said it. It
    # counts only in that conversation: a new one is new work. Only `agent.focus_changed` changes
    # them.
    focus = models.CharField(max_length=200, blank=True)
    focus_session_id = models.UUIDField(null=True, blank=True)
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
        # Before the unique constraint, to name the agent in the message.
        taken = Agent.objects.filter(project_id=self.project_id, name=self.name).exclude(id=self.id)
        if self.project_id and taken.exists():
            raise ValidationError({"name": f"Another agent in this project is called {self.name}."})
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

    @property
    def working_folder(self):
        """Where the agent works, or empty when it does not have a folder yet."""
        if self.workspace_mode == WorkspaceMode.WORKTREE:
            return self.workspace_path
        return self.repository.local_path if self.repository else ""

    def __str__(self):
        return self.name
