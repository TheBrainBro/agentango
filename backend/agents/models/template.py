import uuid

from django.db import models


class Template(models.Model):
    """A group of agents and their relationships, to create it again in any project.

    It is a setting of the user and it is not of a project: it has no ids of agents, only the shape
    of the group. What was created from it does not depend on it."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=100, unique=True)
    description = models.CharField(max_length=300, blank=True)
    # `services/templates.py` says what each one has.
    agents = models.JSONField()
    relationships = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name", "id"]

    def __str__(self):
        return self.name
