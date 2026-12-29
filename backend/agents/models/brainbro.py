import uuid

from django.db import models

from .managers import ProjectScopedManager
from .project import Project


class BrainBroAuth(models.TextChoices):
    TOKEN = "token", "Personal token"
    OAUTH = "oauth", "Sign in with BrainBro"


class BrainBroAccount(models.Model):
    """The BrainBro that Agentango uses as memory, one for every project. Optional: without one,
    nothing changes.

    It belongs to the app, not to a project, like the providers. The token is a personal token of
    BrainBro, or the access token of a sign-in with OAuth, renewed with its refresh token. They stay
    in this local database, and the API never returns them."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    # Only one row: the constraint keeps a second one out.
    singleton = models.BooleanField(default=True, unique=True, editable=False)
    url = models.URLField(max_length=2048)
    auth = models.CharField(max_length=10, choices=BrainBroAuth.choices, default=BrainBroAuth.TOKEN)
    token = models.CharField(max_length=500)
    # Only with OAuth: what renews the token, and the app that Agentango registered in BrainBro.
    refresh_token = models.CharField(max_length=500, blank=True)
    expires_at = models.DateTimeField(null=True, blank=True)
    client_id = models.CharField(max_length=200, blank=True)
    token_endpoint = models.URLField(max_length=2048, blank=True)
    redirect_uri = models.URLField(max_length=2048, blank=True)
    # Where Agentango ends its sign-in in BrainBro on disconnecting (RFC 7009). Blank when BrainBro
    # has none, or for a sign-in from before Agentango kept it.
    revocation_endpoint = models.URLField(max_length=2048, blank=True)
    # BrainBro refused the refresh token: the sign-in expired or was disconnected there.
    signed_out = models.BooleanField(default=False)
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
