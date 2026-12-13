import os
from pathlib import Path

from django.core.exceptions import ValidationError
from django.db import transaction

from agents.models import Repository


def create_project_with_codebase(project, local_path):
    """Save a new project with the folder of its code, or neither of them.

    Both are created at once because a project without a usable folder cannot run any agent.
    """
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
    path = path.resolve()
    # A folder name can be longer than the name of a codebase.
    name = (path.name or project.name)[: Repository._meta.get_field("name").max_length]
    repository = Repository(project=project, name=name, local_path=str(path))
    with transaction.atomic():
        project.full_clean()
        project.save()
        repository.full_clean()
        repository.save()
    return project
