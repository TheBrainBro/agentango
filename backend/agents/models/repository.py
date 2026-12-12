import uuid
from pathlib import Path

from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q

from .managers import ProjectScopedManager
from .project import Project


class RepositoryStatus(models.TextChoices):
    ACTIVE = "active", "Active"
    UNAVAILABLE = "unavailable", "Unavailable"
    ARCHIVED = "archived", "Archived"


class Repository(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="repositories")
    name = models.CharField(max_length=200)
    local_path = models.CharField(max_length=1024, blank=True)
    remote_url = models.URLField(max_length=2048, blank=True)
    default_branch = models.CharField(max_length=255, blank=True)
    status = models.CharField(
        max_length=16, choices=RepositoryStatus, default=RepositoryStatus.ACTIVE
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["project_id", "name", "id"]
        constraints = [
            models.UniqueConstraint(fields=["project", "name"], name="repo_unique_name_project"),
            models.UniqueConstraint(
                fields=["project", "local_path"],
                condition=~Q(local_path=""),
                name="repo_unique_path_project",
            ),
        ]
        indexes = [models.Index(fields=["project", "status"], name="repo_project_status_idx")]

    def clean(self):
        super().clean()
        if self.local_path:
            path = Path(self.local_path).expanduser()
            if not path.is_absolute():
                raise ValidationError({"local_path": "Repository paths must be absolute."})
            self.local_path = str(path.resolve(strict=False))

    def __str__(self):
        return self.name
