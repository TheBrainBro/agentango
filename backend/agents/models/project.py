import uuid

from django.db import models


class ProjectStatus(models.TextChoices):
    ACTIVE = "active", "Active"
    ARCHIVED = "archived", "Archived"


class ProjectIconSource(models.TextChoices):
    """Where the icon of a project comes from. Blank until its folder is first looked at."""

    NONE = "none", "None"
    DETECTED = "detected", "Detected"
    UPLOADED = "uploaded", "Uploaded"


class Project(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=200)
    slug = models.SlugField(max_length=200, unique=True)
    status = models.CharField(max_length=16, choices=ProjectStatus, default=ProjectStatus.ACTIVE)
    # The file is in `AGENTANGO_PROJECT_ICONS_DIR`, named after the project.
    icon_source = models.CharField(max_length=16, choices=ProjectIconSource, blank=True)
    icon_media_type = models.CharField(max_length=100, blank=True)
    icon_updated_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name", "id"]

    def __str__(self):
        return self.name
