import uuid

from django.db import models

from .managers import ProjectScopedManager
from .project import Project


class BrainBroConnection(models.Model):
    """The BrainBro that the agents of a project use as memory. Optional: without one, nothing
    changes.

    The token is a personal token of BrainBro, best limited to the collections of this project. It
    stays in this local database, and the API never returns it."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.OneToOneField(
        Project, on_delete=models.PROTECT, related_name="brainbro_connection"
    )
    url = models.URLField(max_length=2048)
    token = models.CharField(max_length=500)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    objects = ProjectScopedManager()

    def __str__(self):
        return self.url
