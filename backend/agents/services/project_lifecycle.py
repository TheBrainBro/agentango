import os
from pathlib import Path

from django.core.exceptions import ValidationError
from django.db import transaction

from agents.models import (
    Agent,
    AgentStatus,
    Approval,
    Artifact,
    CoordinationItem,
    Environment,
    EnvironmentGraph,
    EnvironmentTransition,
    Event,
    KnowledgeEntry,
    Message,
    Project,
    ProjectEventCursor,
    ProjectMemory,
    Promotion,
    PullRequestStatus,
    Question,
    Relationship,
    Repository,
    Session,
    TaskClaim,
    TurnUsage,
)
from agents.models.session import TERMINAL_RUNTIME_STATUSES

from .attachments import delete_project_attachments
from .project_icons import delete_project_icon, forget_detected_icon


def create_project_with_codebase(project, local_path):
    """Save a new project with the folder of its code, or neither of them.

    Both are created at once because a project without a usable folder cannot run any agent.
    """
    path = _resolve_folder(local_path)
    with transaction.atomic():
        project.full_clean()
        project.save()
        _save_codebase(Repository(project=project), path)
    return project


def update_project(*, project_id, local_path=None, **fields):
    """Change the name, the slug or the folder of a project, or nothing if any of them is wrong."""
    path = None if local_path is None else _resolve_folder(local_path)
    with transaction.atomic():
        project = Project.objects.select_for_update().get(id=project_id)
        for field, value in fields.items():
            setattr(project, field, value)
        project.full_clean()
        project.save()
        if path is not None and _change_codebase(project, path):
            forget_detected_icon(project)
    return project


@transaction.atomic
def delete_project(*, project_id):
    """Delete a project with its agents and their history. Its folder is never touched.

    The worktrees of its agents and their branches stay too, because they can have work."""
    project = Project.objects.select_for_update().get(id=project_id)
    if _open_sessions(project_id).exists():
        raise ValidationError({"project": "Stop the agents of this project before deleting it."})
    delete_project_attachments(project_id=project_id)
    delete_project_icon(project_id)
    # In this order because the rows protect what they point to.
    for model in (
        CoordinationItem,
        KnowledgeEntry,
        Relationship,
        Artifact,
        TaskClaim,
        PullRequestStatus,
        Promotion,
        Approval,
        Question,
        Message,
        TurnUsage,
        Event,
        Session,
        Agent,
        EnvironmentTransition,
        Environment,
        EnvironmentGraph,
        Repository,
        ProjectEventCursor,
        ProjectMemory,
    ):
        model.objects.filter(project_id=project_id).delete()
    project.delete()


def _open_sessions(project_id):
    return Session.objects.for_project(project_id).exclude(status__in=TERMINAL_RUNTIME_STATUSES)


def _resolve_folder(local_path):
    try:
        path = Path(local_path).expanduser()
    except RuntimeError as error:
        # "~name" with a user that does not exist.
        raise ValidationError({"localPath": "Enter the full path of the folder."}) from error
    if not path.is_absolute():
        raise ValidationError({"localPath": "Enter the full path of the folder."})
    # Before Python 3.14, Path.is_dir raises when the path is too long or cannot be read.
    if not os.path.isdir(path):
        raise ValidationError({"localPath": f"This folder does not exist: {path}"})
    return path.resolve()


def _change_codebase(project, path):
    repositories = list(Repository.objects.for_project(project.id)[:2])
    if len(repositories) > 1:
        raise ValidationError({"localPath": "This project has more than one codebase."})
    repository = repositories[0] if repositories else Repository(project=project)
    if repository.local_path == str(path):
        return False
    if _open_sessions(project.id).exists():
        # The provider keeps each conversation with the folder where it began.
        reason = "Close the conversations of this project before changing its folder."
        raise ValidationError({"localPath": reason})
    working = Agent.objects.for_project(project.id).exclude(status=AgentStatus.ARCHIVED)
    names = working.exclude(workspace_path="").values_list("name", flat=True)
    if names:
        # Their worktrees belong to the repository of the current folder.
        reason = (
            "These agents have a worktree of the current folder: "
            f"{', '.join(names)}. Archive or delete them before changing it."
        )
        raise ValidationError({"localPath": reason})
    _save_codebase(repository, path)
    return True


def _save_codebase(repository, path):
    # A folder name can be longer than the name of a codebase.
    name = path.name or repository.project.name
    repository.name = name[: Repository._meta.get_field("name").max_length]
    repository.local_path = str(path)
    repository.full_clean()
    repository.save()
