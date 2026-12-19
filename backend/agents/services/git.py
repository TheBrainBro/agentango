"""Runs Git for Agentango. Never inside a database transaction: it can take seconds."""

import os
import signal
import subprocess
from contextlib import suppress

from agents.runtime.environment import find_executable

TIMEOUT_SECONDS = 30

# They would point Git to another repository than the one of the folder.
LOCATION_VARIABLES = (
    "GIT_COMMON_DIR",
    "GIT_DIR",
    "GIT_INDEX_FILE",
    "GIT_NAMESPACE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_PREFIX",
    "GIT_WORK_TREE",
)


class GitError(Exception):
    """Git could not do it. The message is the reason that Git gave."""


def run_git(folder, *arguments, stdin=None, timeout=TIMEOUT_SECONDS, accept=(0,)):
    """Run Git in a folder and return what it prints, or raise GitError."""
    executable = find_executable("git")
    if executable is None:
        raise GitError("Git is not installed.")
    try:
        process = subprocess.Popen(
            [executable, *arguments],
            cwd=folder,
            env=_environment(),
            stdin=subprocess.DEVNULL if stdin is None else subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            encoding="utf-8",
            # File names can have any bytes, and they go back to Git as they came.
            errors="surrogateescape",
            # Its own group, to end also the processes that Git starts.
            start_new_session=True,
        )
    except OSError as error:
        raise GitError(str(error)) from error
    with process:
        try:
            output, errors = process.communicate(stdin, timeout=timeout)
        except subprocess.TimeoutExpired as error:
            # It can end at the same time.
            with suppress(ProcessLookupError, PermissionError):
                os.killpg(process.pid, signal.SIGKILL)
            raise GitError(f"Git took more than {timeout} seconds.") from error
    if process.returncode not in accept:
        raise GitError(_reason(errors) or f"Git failed with code {process.returncode}.")
    return output


def _environment():
    environment = {
        name: value for name, value in os.environ.items() if name not in LOCATION_VARIABLES
    }
    return {
        **environment,
        "LC_ALL": "C",
        # There is no terminal to answer in.
        "GIT_TERMINAL_PROMPT": "0",
        # Reading the state must not lock the index while an agent uses it.
        "GIT_OPTIONAL_LOCKS": "0",
    }


def _reason(errors):
    """The lines that say what went wrong, without the progress and the hints."""
    lines = [line.strip() for line in errors.splitlines()]
    reasons = [line.partition(": ")[2] for line in lines if line.startswith(("fatal: ", "error: "))]
    reason = " ".join(reasons or lines[-1:])
    return reason.encode("utf-8", "replace").decode()
