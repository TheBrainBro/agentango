"""Where each agent works: the folder of its codebase, or its own Git branch and worktree."""

import logging
import os
import shutil
import threading
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils.text import slugify

from agents.models import Agent, Repository, WorkspaceMode

from .git import GitError, run_git

logger = logging.getLogger(__name__)

# A large repository takes a while to check out.
CHECKOUT_TIMEOUT_SECONDS = 300

BRANCH_PREFIX = "agentango"
# The same file that Claude Code reads: the ignored files that a new worktree needs.
INCLUDE_FILE = ".worktreeinclude"
WORKSPACE_FIELDS = ["workspace_mode", "workspace_path", "branch", "base_branch", "base_commit"]

# Two agents can create their worktrees in the same repository at once.
_locks = defaultdict(threading.Lock)
_locks_guard = threading.Lock()


@dataclass(frozen=True)
class Checkout:
    """The working copy that contains a folder."""

    root: Path
    # The folder inside the root, or empty when it is the root.
    subfolder: str
    # Shared by every worktree of the same repository.
    common_dir: Path


def resolve_codebase(value):
    """Return the absolute codebase folder, or raise ValueError if it is not usable."""
    # An empty path would be the folder of the backend.
    if not value:
        raise ValueError("The agent has no folder to work in.")
    path = Path(value).expanduser()
    if not path.is_dir():
        raise ValueError(f"The codebase folder does not exist: {path}")
    return path.resolve()


def describe_repository(repository):
    """Whether the agents of a codebase can have their own worktree, and from which branches."""
    try:
        checkout = _checkout_of(repository)
        commit = _last_commit(checkout)
        _require_subfolder(checkout, commit, "the last commit")
        branches = _branches(checkout.root)
        current = run_git(checkout.root, "branch", "--show-current").strip()
        changes = _status(checkout.root)[1]
    except GitError as error:
        return {
            "available": False,
            "reason": str(error),
            "currentBranch": None,
            "branches": [],
            "uncommittedChanges": None,
        }
    return {
        "available": True,
        "reason": None,
        # A folder can be in a commit without being in a branch.
        "currentBranch": current or None,
        "branches": branches,
        "uncommittedChanges": changes,
    }


def require_worktree_support(repository, base_branch):
    """Reject an agent whose worktree could not be created, before it exists."""
    if repository is None:
        raise ValidationError({"workspace_mode": "Choose a codebase to have a worktree."})
    try:
        checkout = _checkout_of(repository)
        _require_subfolder(checkout, *_base(checkout, base_branch))
    except GitError as error:
        raise _creation_error(error) from error


def open_workspace(agent):
    """Return the folder where the agent works. The first time, create its worktree.

    It never falls back to the folder of the project: the agent would change the files of others."""
    if not agent.repository or not agent.repository.local_path:
        reason = f"{agent.provider} requires a local codebase location."
        raise ValidationError({"repository": reason})
    try:
        folder = resolve_codebase(agent.repository.local_path)
    except ValueError as error:
        raise ValidationError({"repository": str(error)}) from error
    if agent.workspace_mode != WorkspaceMode.WORKTREE:
        return folder
    try:
        checkout = _checkout_of(agent.repository)
    except GitError as error:
        raise ValidationError({"workspace": f"The worktree cannot be used. {error}"}) from error
    with _lock_of(checkout):
        # Another request can have created it in the meantime.
        agent.refresh_from_db(fields=WORKSPACE_FIELDS)
        if not agent.workspace_path:
            _create_worktree(agent, checkout)
        else:
            _require_own_worktree(agent, checkout)
    return Path(agent.workspace_path)


def workspace_status(agent):
    """Where the agent works now, as Git says. The user or the agent can change the branch."""
    result = {
        "mode": agent.workspace_mode,
        "path": agent.working_folder or None,
        "branch": agent.branch or None,
        "uncommittedChanges": None,
        "problem": None,
    }
    # Its worktree is created with its first task.
    if not agent.working_folder:
        return result
    try:
        if agent.workspace_mode == WorkspaceMode.WORKTREE:
            _require_own_worktree(agent, _checkout_of(agent.repository))
        elif not _is_repository(agent.working_folder):
            return result
        branch, changes = _status(agent.working_folder)
    except ValidationError as error:
        return {**result, "problem": " ".join(error.messages)}
    except GitError as error:
        return {**result, "problem": f"Git cannot read this folder. {error}"}
    return {**result, "branch": branch, "uncommittedChanges": changes}


def _is_repository(folder):
    try:
        _find_checkout(folder)
    except GitError:
        return False
    return True


def _lock_of(checkout):
    with _locks_guard:
        return _locks[str(checkout.common_dir)]


def _checkout_of(repository):
    if not repository or not repository.local_path:
        raise GitError("The project has no folder.")
    return _find_checkout(repository.local_path)


def _find_checkout(folder):
    if not os.path.isdir(folder):
        raise GitError(f"This folder does not exist: {folder}")
    try:
        output = run_git(
            folder,
            "rev-parse",
            "--path-format=absolute",
            "--show-toplevel",
            "--git-common-dir",
            "--show-prefix",
        )
    except GitError as error:
        if "not a git repository" in str(error):
            raise GitError("This folder is not a Git repository.") from error
        raise
    root, common_dir, subfolder = output.split("\n")[:3]
    return Checkout(Path(root).resolve(), subfolder.rstrip("/"), Path(common_dir).resolve())


def _last_commit(checkout):
    try:
        return _commit_of(checkout, "HEAD")
    except GitError as error:
        raise GitError("This repository has no commits yet.") from error


def _commit_of(checkout, reference):
    return run_git(
        checkout.root,
        "rev-parse",
        "--verify",
        "--quiet",
        "--end-of-options",
        reference + "^{commit}",
    ).strip()


def _base(checkout, base_branch):
    """The commit where a worktree begins, and how to call it."""
    if not base_branch:
        return _last_commit(checkout), "the last commit"
    for namespace in ("refs/heads", "refs/remotes"):
        try:
            return _commit_of(checkout, f"{namespace}/{base_branch}"), f"the branch {base_branch}"
        except GitError:
            continue
    raise GitError(f"The branch {base_branch} does not exist.")


def _require_subfolder(checkout, commit, name):
    if not checkout.subfolder:
        return
    try:
        kind = run_git(checkout.root, "cat-file", "-t", f"{commit}:{checkout.subfolder}").strip()
    except GitError:
        kind = None
    if kind != "tree":
        raise GitError(f"The folder {checkout.subfolder} is not in {name} of its repository.")


def _branches(root):
    """Local and remote branches, the ones with the latest commits first."""
    output = run_git(
        root,
        "for-each-ref",
        "--sort=-committerdate",
        "--format=%(refname) %(symref)",
        "refs/heads",
        "refs/remotes",
    )
    names = []
    for line in output.splitlines():
        reference, _, target = line.partition(" ")
        # The default branch of a remote is already in the list with its name.
        if target:
            continue
        names.append(reference.split("/", 2)[2])
    # A local branch can have the same name as a remote one, and it goes first.
    return list(dict.fromkeys(names))


def _status(folder):
    """The branch, or None without one, and how many files have uncommitted changes."""
    output = run_git(folder, "status", "--porcelain=v2", "--branch", "--untracked-files=normal")
    branch = None
    changes = 0
    for line in output.splitlines():
        if line.startswith("# branch.head "):
            branch = line.removeprefix("# branch.head ")
        elif not line.startswith("#"):
            changes += 1
    return (None if branch == "(detached)" else branch), changes


def _require_own_worktree(agent, checkout):
    path = agent.workspace_path
    if not os.path.isdir(path):
        reason = (
            f"The folder of this agent does not exist: {path}. If you moved it, move it back. If "
            f"it was deleted, its commits are still in the branch {agent.branch}."
        )
        raise ValidationError({"workspace": reason})
    try:
        own = _find_checkout(path)
    except GitError:
        own = None
    # Without its `.git`, Git would find the repository of a parent folder.
    if own is None or own.common_dir != checkout.common_dir or own.root == checkout.root:
        reason = f"The folder of this agent is not a worktree of its project anymore: {path}"
        raise ValidationError({"workspace": reason})


def _creation_error(error):
    return ValidationError({"workspace": f"The worktree could not be created. {error}"})


def _create_worktree(agent, checkout):
    """Create the branch and the folder of an agent, or leave nothing behind."""
    created_branch = created_folder = None
    try:
        commit, name = _base(checkout, agent.base_branch)
        _require_subfolder(checkout, commit, name)
        created_branch = _create_branch(checkout, agent, commit)
        created_folder = _create_folder(agent)
        run_git(
            checkout.root,
            # A hook of the project could fail, or take minutes installing packages.
            "-c",
            "core.hooksPath=/dev/null",
            "worktree",
            "add",
            str(created_folder),
            created_branch,
            timeout=CHECKOUT_TIMEOUT_SECONDS,
        )
        _copy_ignored_files(checkout.root, created_folder)
        path = created_folder / checkout.subfolder
        _save_worktree(agent, path, created_branch, commit)
    except Exception as error:
        _undo(checkout, created_folder, created_branch, commit if created_branch else None)
        if isinstance(error, (GitError, OSError)):
            raise _creation_error(error) from error
        raise


def _create_branch(checkout, agent, commit):
    taken = {
        reference.casefold()
        for reference in run_git(
            checkout.root, "for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads"
        ).splitlines()
    }
    # Git cannot have a branch and a folder of branches with the same name.
    separator = "-" if BRANCH_PREFIX in taken else "/"
    name = f"{BRANCH_PREFIX}{separator}{_short_name(agent.name, 'agent')}"
    branch = next(candidate for candidate in _candidates(name) if candidate.casefold() not in taken)
    # It fails if the branch exists, so the one that is undone is always ours.
    run_git(checkout.root, "branch", "--no-track", branch, commit)
    return branch


def _create_folder(agent):
    project = agent.project
    parent = (
        Path(settings.AGENTANGO_WORKTREES_DIR)
        / f"{_short_name(project.name, 'project')}-{project.id.hex[:8]}"
    )
    parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    for name in _candidates(f"{_short_name(agent.name, 'agent')}-{agent.id.hex[:8]}"):
        try:
            (parent / name).mkdir()
        except FileExistsError:
            continue
        return (parent / name).resolve()


def _candidates(name):
    yield name
    number = 2
    while True:
        yield f"{name}-{number}"
        number += 1


def _short_name(name, default):
    return slugify(name)[:40].strip("-_") or default


def _save_worktree(agent, path, branch, commit):
    with transaction.atomic():
        repository = Repository.objects.filter(id=agent.repository_id).first()
        if repository is None or repository.local_path != agent.repository.local_path:
            raise GitError("The folder of the project changed. Try again.")
        saved = Agent.objects.filter(id=agent.id, project_id=agent.project_id).update(
            workspace_path=str(path), branch=branch, base_commit=commit
        )
        if not saved:
            raise GitError("The agent was deleted.")
    agent.workspace_path, agent.branch, agent.base_commit = str(path), branch, commit


def _undo(checkout, folder, branch, commit):
    """Remove what was just created. No agent has worked there yet."""
    if folder is not None:
        try:
            run_git(checkout.root, "worktree", "remove", "--force", str(folder))
        except GitError:
            # Git did not get to register it.
            shutil.rmtree(folder, ignore_errors=True)
    if branch is not None:
        try:
            # Only if it did not move.
            run_git(checkout.root, "update-ref", "-d", f"refs/heads/{branch}", commit)
        except GitError:
            logger.warning("Could not remove the branch %s", branch, exc_info=True)


def _copy_ignored_files(source, target):
    """Copy the ignored files that the project needs to run, which Git does not bring."""
    candidates = [path for path in _needed_files(source) if _can_copy(source, target, path)]
    # The branch can have another .gitignore, and then the agent could commit a secret.
    for path in _ignored(target, candidates):
        (target / path).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source / path, target / path)


def _needed_files(root):
    listing = ("ls-files", "--others", "--ignored", "-z")
    if (root / INCLUDE_FILE).is_file():
        output = run_git(
            root, *listing, f"--exclude-from={INCLUDE_FILE}", timeout=CHECKOUT_TIMEOUT_SECONDS
        )
        return _ignored(root, _split(output))
    # Without entering the ignored folders, such as node_modules.
    output = run_git(
        root, *listing, "--exclude-standard", "--directory", timeout=CHECKOUT_TIMEOUT_SECONDS
    )
    return [path for path in _split(output) if _is_environment_file(path)]


def _is_environment_file(path):
    name = path.rpartition("/")[2]
    return name == ".env" or name.startswith(".env.")


def _can_copy(source, target, path):
    destination = target / path
    return (
        (source / path).is_file()
        and not os.path.lexists(destination)
        # A folder of the branch can be a link to somewhere else.
        and destination.parent.resolve() == destination.parent
    )


def _ignored(root, paths):
    if not paths:
        return []
    # It ends with 1 when none of them is ignored.
    output = run_git(root, "check-ignore", "-z", "--stdin", stdin="\0".join(paths), accept=(0, 1))
    return _split(output)


def _split(output):
    return [path for path in output.split("\0") if path]
