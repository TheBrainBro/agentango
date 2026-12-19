"""Which Codex runs. Everything that starts Codex asks here, so it is always the same one."""

import os
import shlex

from .environment import find_executable

NOT_INSTALLED = "Codex is not installed."

# The ChatGPT app for macOS includes Codex and does not add it to the PATH.
CHATGPT_APP_CODEX = "Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"


def find_codex() -> str | None:
    """The Codex in the PATH or, without one, the one in the ChatGPT app."""
    for command in ("codex", *_bundled_paths()):
        if executable := find_executable(command):
            return executable
    return None


def login_command(executable: str) -> str:
    """What to type in a terminal, where `codex` does not exist if only the app has it."""
    command = executable if executable in _bundled_paths() else "codex"
    return shlex.join([command, "login"])


def _bundled_paths():
    # Unlike `Path.home`, this does not fail without a home folder: it leaves a path that does not
    # exist.
    return [f"/{CHATGPT_APP_CODEX}", os.path.expanduser(f"~/{CHATGPT_APP_CODEX}")]
