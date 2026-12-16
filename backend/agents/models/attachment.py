import uuid

from django.db import models

from .agent import Agent
from .managers import ProjectScopedManager
from .project import Project


class Attachment(models.Model):
    """A file that the user sent with a message. Its bytes are in a folder outside the database."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="attachments")
    agent = models.ForeignKey(Agent, on_delete=models.PROTECT, related_name="attachments")
    name = models.CharField(max_length=255)
    media_type = models.CharField(max_length=100)
    size = models.PositiveIntegerField()
    created_at = models.DateTimeField(auto_now_add=True)
    objects = ProjectScopedManager()

    class Meta:
        indexes = [models.Index(fields=["project", "agent"], name="attachment_agent_idx")]

    def __str__(self):
        return self.name
