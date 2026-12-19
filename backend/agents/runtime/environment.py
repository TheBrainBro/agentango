"""The environment that the agents inherit from the backend."""

import os
import shutil
import sys
from pathlib import Path

# Only for Agentango: its settings, and what `make dev` tells its own commands.
OWN_VARIABLES = (
    "AGENTANGO_ALLOWED_ORIGINS",
    "AGENTANGO_ATTACHMENTS_DIR",
    "AGENTANGO_DATA_DIR",
    "AGENTANGO_PORT",
    "AGENTANGO_PROJECT_ICONS_DIR",
    "AGENTANGO_WORKTREES_DIR",
    "DJANGO_DEBUG",
    "DJANGO_SECRET_KEY",
    "DJANGO_SETTINGS_MODULE",
    "MAKEFLAGS",
    "MAKELEVEL",
    "MAKE_TERMERR",
    "MAKE_TERMOUT",
    "MFLAGS",
)


def release_environment():
    """Remove from this process what would make an agent work on Agentango instead of its project.

    With the virtual environment of Agentango active, `poetry install` in another project would
    replace the packages of the backend. Everything the backend starts inherits its environment, so
    this covers every provider. Call it once Django is ready, because it reads some of these.
    """
    for name in OWN_VARIABLES:
        os.environ.pop(name, None)
    os.environ.pop("VIRTUAL_ENV_PROMPT", None)
    active = os.environ.pop("VIRTUAL_ENV", None)
    # The one that runs the backend can also be in the PATH without being active.
    environments = [active] if active else []
    if sys.prefix != sys.base_prefix:
        environments.append(sys.prefix)
    folders = {os.path.realpath(Path(environment, "bin")) for environment in environments}
    if "PATH" in os.environ:
        paths = os.environ["PATH"].split(os.pathsep)
        os.environ["PATH"] = os.pathsep.join(
            # A relative path belongs to the folder of each agent, not to the one of the backend.
            path
            for path in paths
            if not os.path.isabs(path) or os.path.realpath(path) not in folders
        )


def find_executable(name):
    """The absolute path of a command, looked up only in the absolute folders of the PATH, or None.

    Agentango runs commands inside the folders of the projects. A relative folder of the PATH, such
    as `.venv/bin`, would then be inside the repository, and a repository could replace `git` or a
    provider with a program of its own."""
    folders = [
        folder for folder in os.environ.get("PATH", "").split(os.pathsep) if os.path.isabs(folder)
    ]
    return shutil.which(name, path=os.pathsep.join(folders))
