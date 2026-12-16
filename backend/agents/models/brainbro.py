import uuid

from django.db import models

from .managers import ProjectScopedManager
from .project import Project


class BrainBroAccount(models.Model):
    """The BrainBro that Agentango uses as memory, one for every project. Optional: without one,
    nothing changes.

    It belongs to the app, not to a project, like the providers. The token is a personal token of
    BrainBro. It stays in this local database, and the API never returns it."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    # Only one row: the constraint keeps a second one out.
    singleton = models.BooleanField(default=True, unique=True, editable=False)
    url = models.URLField(max_length=2048)
    token = models.CharField(max_length=500)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.url


class ProjectMemory(models.Model):
    """What the agents of a project do with BrainBro. Without a row, they use all of it."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.OneToOneField(Project, on_delete=models.PROTECT, related_name="memory")
    enabled = models.BooleanField(default=True)
    # The collection of BrainBro where they read and write. Blank: anywhere.
    collection_id = models.CharField(max_length=100, blank=True)
    # Its name when it was chosen, for the interface and the instructions of the agents.
    collection_name = models.CharField(max_length=500, blank=True)
    updated_at = models.DateTimeField(auto_now=True)
    objects = ProjectScopedManager()

    def __str__(self):
        return self.collection_name or ("BrainBro" if self.enabled else "Off")
