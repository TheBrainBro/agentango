from django.db import models


class ProjectScopedQuerySet(models.QuerySet):
    def for_project(self, project_id):
        return self.filter(project_id=project_id)


ProjectScopedManager = models.Manager.from_queryset(ProjectScopedQuerySet)
