import uuid

from django.core.exceptions import ValidationError
from django.db import models

from .managers import ProjectScopedManager
from .project import Project


class EnvironmentGraph(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(
        Project, on_delete=models.PROTECT, related_name="environment_graphs"
    )
    name = models.CharField(max_length=200)
    version = models.PositiveIntegerField(default=1)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    objects = ProjectScopedManager()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["project", "name", "version"], name="env_graph_unique_version"
            )
        ]
        indexes = [
            models.Index(fields=["project", "is_active"], name="env_graph_project_active_idx")
        ]


class Environment(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="environments")
    graph = models.ForeignKey(
        EnvironmentGraph, on_delete=models.PROTECT, related_name="environments"
    )
    key = models.SlugField(max_length=100)
    name = models.CharField(max_length=200)
    # The Git branch that holds what is in this environment, the same in every codebase.
    branch = models.CharField(max_length=255, blank=True)
    # Where it goes in the list, from the first environment that receives the work.
    position = models.PositiveIntegerField(default=0)
    metadata = models.JSONField(default=dict, blank=True)
    objects = ProjectScopedManager()

    class Meta:
        ordering = ["graph_id", "position", "key"]
        constraints = [
            models.UniqueConstraint(fields=["graph", "key"], name="environment_unique_key_graph")
        ]

    def clean(self):
        super().clean()
        if self.graph_id and self.graph.project_id != self.project_id:
            raise ValidationError({"graph": "The graph must belong to the environment project."})
        if not isinstance(self.metadata, dict):
            raise ValidationError({"metadata": "Environment metadata must be a JSON object."})


class EnvironmentTransition(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(
        Project, on_delete=models.PROTECT, related_name="environment_transitions"
    )
    graph = models.ForeignKey(
        EnvironmentGraph, on_delete=models.PROTECT, related_name="transitions"
    )
    source = models.ForeignKey(
        Environment, on_delete=models.PROTECT, related_name="outgoing_transitions"
    )
    target = models.ForeignKey(
        Environment, on_delete=models.PROTECT, related_name="incoming_transitions"
    )
    name = models.CharField(max_length=200)
    requires_approval = models.BooleanField(default=True)
    objects = ProjectScopedManager()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["graph", "source", "target"], name="env_transition_unique_edge"
            ),
            models.CheckConstraint(
                condition=~models.Q(source=models.F("target")), name="env_transition_not_self"
            ),
        ]

    def clean(self):
        super().clean()
        if self.source_id == self.target_id:
            raise ValidationError({"target": "Environment transitions cannot target themselves."})
        for field_name in ("graph", "source", "target"):
            reference = getattr(self, field_name)
            if reference.project_id != self.project_id:
                raise ValidationError(
                    {field_name: "The reference must belong to the transition project."}
                )
        if self.source.graph_id != self.graph_id or self.target.graph_id != self.graph_id:
            raise ValidationError("Transition endpoints must belong to the transition graph.")
