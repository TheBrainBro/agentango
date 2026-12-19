"""Where each agent works: the folder of its codebase, or its own Git branch and worktree."""

import filecmp
import logging
import os
import shutil
import threading
from collections import defaultdict
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone
from django.utils.text import slugify

from agents.models import Agent, AgentStatus, Repository, Session, WorkspaceMode
from agents.models.session import TERMINAL_RUNTIME_STATUSES

from .event_writer import EventInput, append_events
from .git import GitError, run_git

logger = logging.getLogger(__name__)

# A large repository takes a while to check out.
CHECKOUT_TIMEOUT_SECONDS = 300
# A new conversation waits for it, so a slow remote only costs it a fresher base.
FETCH_TIMEOUT_SECONDS = 20

BRANCH_PREFIX = "agentango"
# The same file that Claude Code reads: the ignored files that a new worktree needs.
INCLUDE_FILE = ".worktreeinclude"
WORKSPACE_FIELDS = [
    "workspace_mode",
    "workspace_path",
    "branch",
    "base_branch",
    "base_commit",
    "kept_branch",
    "kept_reason",
]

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


class WorktreeGone(ValidationError):
    """The folder of a worktree does not exist."""

    def __init__(self, reason, lost=None):
        super().__init__({"workspace": reason})
        # What it takes to create it again, or None when it is not possible.
        self.lost = lost


@dataclass(frozen=True)
class LostWorktree:
    root: Path
    # Where the agent was: a branch or, without one, a commit.
    branch: str | None
    commit: str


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


def require_own_folder(agent_id, repository, created_before=None):
    """Reject an agent in the folder of a codebase where another agent already works: at the same
    time, they would overwrite each other's files. With `created_before`, only the agents created
    earlier count, so the first one keeps the folder."""
    if repository is None or not repository.local_path:
        return
    try:
        folder = resolve_codebase(repository.local_path)
    except ValueError:
        return
    # In every project: two projects can have the same folder.
    others = (
        Agent.objects.filter(workspace_mode=WorkspaceMode.FOLDER, repository__isnull=False)
        .exclude(status=AgentStatus.ARCHIVED)
        .exclude(id=agent_id)
        .select_related("repository")
        .order_by("created_at", "id")
    )
    if created_before is not None:
        others = others.filter(created_at__lt=created_before)
    for other in others:
        try:
            same = resolve_codebase(other.repository.local_path) == folder
        except ValueError:
            continue
        if same:
            who = (
                other.name
                if other.project_id == repository.project_id
                else "An agent of another project"
            )
            raise ValidationError(
                {
                    "workspace_mode": f"{who} already works in this folder. Give this agent its "
                    "own branch and folder, or archive the other one."
                }
            )


def require_worktree_support(repository, base_branch):
    """Reject an agent whose worktree could not be created, before it exists."""
    if repository is None:
        raise ValidationError({"workspace_mode": "Choose a codebase to have a worktree."})
    try:
        checkout = _checkout_of(repository)
        _require_subfolder(checkout, *_base(checkout, base_branch))
    except GitError as error:
        raise _creation_error(error) from error


def open_workspace(agent, new_conversation=False):
    """Return the folder where the agent works. The first time, create its worktree.

    A new conversation begins from the base again, when nothing would be lost. It never falls back
    to the folder of the project: the agent would change the files of others."""
    if not agent.repository or not agent.repository.local_path:
        reason = f"{agent.provider} requires a local codebase location."
        raise ValidationError({"repository": reason})
    try:
        folder = resolve_codebase(agent.repository.local_path)
    except ValueError as error:
        raise ValidationError({"repository": str(error)}) from error
    if agent.workspace_mode != WorkspaceMode.WORKTREE:
        require_own_folder(agent.id, agent.repository, created_before=agent.created_at)
        return folder
    try:
        checkout = _checkout_of(agent.repository)
    except GitError as error:
        raise _unusable(error) from error
    with _lock_of(checkout):
        # Another request can have created it in the meantime.
        agent.refresh_from_db(fields=WORKSPACE_FIELDS)
        if not agent.workspace_path:
            _create_worktree(agent, checkout)
        else:
            own = _require_own_worktree(agent, checkout)
            if new_conversation:
                _begin_from_base(agent, checkout, own)
    return Path(agent.workspace_path)


def begin_from_base_after_close(agent):
    """Move the worktree to its base once the user closed a conversation, as the next one would.

    So the interface stops showing the branch of the last one. Never while another conversation is
    open: its provider works in the folder."""
    if agent.workspace_mode != WorkspaceMode.WORKTREE:
        return
    try:
        checkout = _checkout_of(agent.repository)
    except GitError:
        return
    with _lock_of(checkout):
        agent.refresh_from_db(fields=WORKSPACE_FIELDS)
        open_sessions = Session.objects.filter(agent_id=agent.id).exclude(
            status__in=TERMINAL_RUNTIME_STATUSES
        )
        # A new conversation that started first already moved it, in `open_workspace`.
        if not agent.workspace_path or open_sessions.exists():
            return
        try:
            own = _require_own_worktree(agent, checkout)
        except ValidationError:
            # Its folder is gone: the interface already says so.
            return
        _begin_from_base(agent, checkout, own)


def _begin_from_base(agent, checkout, own):
    """Move the worktree to the own branch of the agent, on its base as it is now.

    Only when nothing would be lost: a conversation can also be new to keep working on a branch
    that is not merged yet, with room in its context. Then it records why, for the user."""
    try:
        current, changes = _status(own.root)
        if not agent.branch:
            return
        where = f"branch {current}" if current else "its commit"
        kept = f"This conversation keeps {where}"
        base = agent.base_branch or "the base"
        if changes:
            _record_kept(agent, current, f"{kept} because it has uncommitted changes.")
            return
        commit = _fresh_base(checkout, agent.base_branch)
        # Commits that are not in the base yet, in the branch where the last conversation ended.
        if _count_commits(own.root, "HEAD", commit):
            reason = f"{kept} because it has commits that are not in {base} yet."
            _record_kept(agent, current, reason)
            return
        if current != agent.branch and _own_commits(agent, checkout, commit):
            reason = f"{kept} because branch {agent.branch} has commits that are not in {base}."
            _record_kept(agent, current, reason)
            return
        # The folder of the agent would not exist in a base that moved or deleted it.
        _require_subfolder(checkout, commit, "the base")
        moved = current != agent.branch or _commit_of(own, "HEAD") != commit
        if moved:
            run_git(
                own.root,
                *("-c", "core.hooksPath=/dev/null", "switch", "--quiet", "--no-track"),
                *("--force-create", agent.branch, commit),
                timeout=CHECKOUT_TIMEOUT_SECONDS,
            )
    except GitError:
        # The conversation can still begin where the last one ended.
        logger.warning("Could not move agent %s to its base", agent.id, exc_info=True)
        return
    Agent.objects.filter(id=agent.id, project_id=agent.project_id).update(base_commit=commit)
    agent.base_commit = commit
    _record_kept(agent, agent.branch, "", moved)


def _record_kept(agent, branch, reason, moved=False):
    """Say why the worktree stayed where it was, or that it did not, with `workspace.changed`.

    Only when something changed, so the interface asks Git again."""
    branch = branch or ""
    stored = (branch, reason) if reason else ("", "")
    if not moved and (agent.kept_branch, agent.kept_reason) == stored:
        return
    append_events(
        project_id=agent.project_id,
        agent_id=agent.id,
        session_id=None,
        events=[
            EventInput(
                type="workspace.changed",
                occurred_at=timezone.now(),
                payload={"branch": branch or None, "keptReason": reason or None},
            )
        ],
    )
    agent.kept_branch, agent.kept_reason = (branch, reason) if reason else ("", "")


def _own_commits(agent, checkout, commit):
    """Whether the first branch of the agent has commits that are only there."""
    if agent.branch not in _local_branches(checkout):
        return False
    # Like in `_kept_branches`, its copy in a remote does not count.
    others = (
        f"--exclude={agent.branch}",
        "--branches",
        f"--exclude=*/{agent.branch}",
        "--remotes",
        "--tags",
    )
    return bool(_count_commits(checkout.root, f"refs/heads/{agent.branch}", commit, *others))


def _fresh_base(checkout, base_branch):
    """The commit of the base, after asking its remote. Without a connection, the one Git has."""
    commit = _base(checkout, base_branch)[0]
    if not base_branch:
        return commit
    upstream = _upstream_of(checkout, base_branch)
    remote = _remote_of(checkout, base_branch, upstream)
    if remote:
        try:
            run_git(
                checkout.root,
                *("-c", "core.hooksPath=/dev/null", "fetch", "--quiet", "--no-tags", remote),
                timeout=FETCH_TIMEOUT_SECONDS,
            )
        except GitError:
            logger.info("Could not fetch %s, so the base is the one Git has", remote, exc_info=True)
        commit = _base(checkout, base_branch)[0]
    if upstream:
        try:
            newer = _commit_of(checkout, upstream)
        except GitError:
            return commit
        # A local base that is behind its remote, as when it is not the branch of the user.
        if not _count_commits(checkout.root, commit, newer):
            return newer
    return commit


def _upstream_of(checkout, branch):
    """The remote branch that a local branch follows, or an empty string.

    Without one, the branch with the same name in the only remote that has it."""
    upstream = run_git(
        checkout.root, "for-each-ref", "--format=%(upstream)", f"refs/heads/{branch}"
    ).strip()
    if upstream or branch not in _local_branches(checkout):
        return upstream
    same = [
        f"refs/remotes/{remote}/{branch}"
        for remote in run_git(checkout.root, "remote").split()
        if _has_reference(checkout, f"refs/remotes/{remote}/{branch}")
    ]
    return same[0] if len(same) == 1 else ""


def _has_reference(checkout, reference):
    try:
        _commit_of(checkout, reference)
    except GitError:
        return False
    return True


def _remote_of(checkout, branch, upstream):
    """The remote to ask for the base: the one its local branch follows, or the one in its name."""
    remotes = run_git(checkout.root, "remote").split()
    if upstream.startswith("refs/remotes/"):
        name = upstream.removeprefix("refs/remotes/")
    elif branch in _local_branches(checkout):
        return None
    else:
        name = branch
    return next((remote for remote in remotes if name.startswith(f"{remote}/")), None)


def workspace_status(agent):
    """Where the agent works now, as Git says. The user or the agent can change the branch."""
    result = {
        "mode": agent.workspace_mode,
        "path": agent.working_folder or None,
        "branch": agent.branch or None,
        "uncommittedChanges": None,
        "problem": None,
        "canRestore": False,
        "kept": None,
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
    except WorktreeGone as error:
        branch = error.lost.branch if error.lost else result["branch"]
        problem = " ".join(error.messages)
        return {**result, "branch": branch, "problem": problem, "canRestore": bool(error.lost)}
    except ValidationError as error:
        return {**result, "problem": " ".join(error.messages)}
    except GitError as error:
        return {**result, "problem": f"Git cannot read this folder. {error}"}
    if agent.kept_reason and (branch or "") != agent.kept_branch:
        # It left the branch where it stayed, so the reason no longer applies, not even if it
        # comes back.
        _record_kept(agent, branch, "")
    kept = agent.kept_reason or None
    return {**result, "branch": branch, "uncommittedChanges": changes, "kept": kept}


def touched_files(agent, limit):
    """The branch where the agent works, as Git says, and up to `limit` files that it changed since
    its worktree began, committed or not. Without a folder that Git can read, the saved branch and
    no files: the other agents only need a hint, never an error."""
    folder = agent.working_folder
    if not folder or not os.path.isdir(folder):
        return agent.branch or None, []
    try:
        if agent.workspace_mode == WorkspaceMode.WORKTREE:
            _require_own_worktree(agent, _checkout_of(agent.repository))
        elif not _is_repository(folder):
            return agent.branch or None, []
        branch, _ = _status(folder)
        # Names as they are, not quoted.
        plain = ("-c", "core.quotePath=false")
        output = run_git(folder, *plain, "status", "--porcelain=v1", "--untracked-files=normal")
        files = [_changed_path(line) for line in output.splitlines() if line]
        if agent.base_commit:
            committed = run_git(folder, *plain, "diff", "--name-only", agent.base_commit, "HEAD")
            files += committed.splitlines()
    except (GitError, ValidationError):
        return agent.branch or None, []
    return branch, list(dict.fromkeys(files))[:limit]


def _changed_path(line):
    path = line[3:]
    # A renamed file says where it came from and where it went.
    return path.split(" -> ")[-1]


def restore_worktree(agent):
    """Create again the worktree whose folder was deleted, where the agent was.

    What was not committed there cannot come back."""
    with _own_checkout(agent) as checkout:
        try:
            _require_own_worktree(agent, checkout)
        except WorktreeGone as error:
            if error.lost is None:
                raise
            lost = error.lost
        else:
            raise ValidationError({"workspace": "The folder of this agent already exists."})
        try:
            _add_again(checkout, lost)
        except GitError as error:
            raise ValidationError(
                {"workspace": f"The folder could not be created again. {error}"}
            ) from error
        try:
            _copy_ignored_files(checkout.root, lost.root)
        except (GitError, OSError) as error:
            # The agent can work, so the folder stays.
            reason = f"The folder is back, but its ignored files could not be copied. {error}"
            raise ValidationError({"workspace": reason}) from error


def describe_removal(agent):
    """Whether the worktree of an agent can be deleted without losing work, and what goes."""
    result = {"available": False, "reason": None, "ignoredFiles": [], "keptBranches": []}
    try:
        with _own_checkout(agent) as checkout:
            own = _require_removable(agent, checkout)
            return {
                **result,
                "available": True,
                "ignoredFiles": _only_there(checkout.root, own.root),
                "keptBranches": _kept_branches(agent, checkout, own),
            }
    except ValidationError as error:
        return {**result, "reason": " ".join(error.messages)}
    except GitError as error:
        return {**result, "reason": f"Git cannot read its folder. {error}"}


def remove_worktree(agent):
    """Delete the worktree of an agent, and its branch if it does not have commits of its own."""
    with _own_checkout(agent) as checkout:
        try:
            own = _require_removable(agent, checkout)
            kept = _kept_branches(agent, checkout, own)
            # Without --force, so Git also checks that everything is committed.
            run_git(
                checkout.root,
                "worktree",
                "remove",
                str(own.root),
                timeout=CHECKOUT_TIMEOUT_SECONDS,
            )
        except GitError as error:
            raise ValidationError(
                {"workspace": f"The folder could not be deleted. {error}"}
            ) from error
        if agent.branch not in kept and agent.branch in _local_branches(checkout):
            try:
                run_git(checkout.root, "branch", "--delete", "--force", agent.branch)
            except GitError:
                # Such as a branch that the user has in another worktree.
                logger.warning("Could not remove the branch %s", agent.branch, exc_info=True)
        # If the agent is not deleted after all, its next task creates another worktree.
        Agent.objects.filter(id=agent.id, project_id=agent.project_id).update(
            workspace_path="", branch="", base_commit="", kept_branch="", kept_reason=""
        )


@contextmanager
def _own_checkout(agent):
    """The repository of an agent with a worktree, while no other command changes its worktrees."""
    if agent.workspace_mode != WorkspaceMode.WORKTREE:
        raise ValidationError({"workspace": "This agent works in the folder of the project."})
    try:
        checkout = _checkout_of(agent.repository)
    except GitError as error:
        raise _unusable(error) from error
    with _lock_of(checkout):
        agent.refresh_from_db(fields=WORKSPACE_FIELDS)
        if not agent.workspace_path:
            raise ValidationError({"workspace": "This agent does not have a folder yet."})
        yield checkout


def _require_removable(agent, checkout):
    """The worktree of the agent, if nothing that is not committed would be lost."""
    own = _require_own_worktree(agent, checkout)
    branch, changes = _status(own.root)
    if changes:
        raise ValidationError({"workspace": "It has changes that are not committed."})
    # Git deletes these without asking.
    if branch is None and _count_commits(own.root, "HEAD", "--branches", "--remotes", "--tags"):
        raise ValidationError({"workspace": "It has commits that are not in any branch."})
    return own


def _kept_branches(agent, checkout, own):
    """The branches that stay: the one the agent is in, and its first one if it has commits."""
    current = _status(own.root)[0]
    kept = [current] if current and current != agent.branch else []
    # It can be renamed or deleted by now.
    if agent.branch not in _local_branches(checkout):
        return kept
    # The copy of a remote does not count, because it goes away when it is merged there.
    others = (
        f"--exclude={agent.branch}",
        "--branches",
        f"--exclude=*/{agent.branch}",
        "--remotes",
        "--tags",
    )
    if _count_commits(checkout.root, f"refs/heads/{agent.branch}", *others):
        kept.append(agent.branch)
    return kept


def _count_commits(folder, revision, *others):
    """How many commits of a revision are not in the other ones."""
    return int(run_git(folder, "rev-list", "--count", revision, "--not", *others))


def _only_there(source, root):
    """The ignored files and folders of a worktree that are not the same in the project folder."""
    output = run_git(
        root,
        *("ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"),
        timeout=CHECKOUT_TIMEOUT_SECONDS,
    )
    return [
        path.encode("utf-8", "replace").decode()
        for path in _split(output)
        if not _same_file(source / path, root / path)
    ]


def _same_file(one, other):
    try:
        return one.is_file() and filecmp.cmp(one, other, shallow=False)
    except OSError:
        return False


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
        raise _worktree_gone(agent, checkout)
    try:
        own = _find_checkout(path)
    except GitError:
        own = None
    # Without its `.git`, Git would find the repository of a parent folder.
    if own is None or own.common_dir != checkout.common_dir or own.root == checkout.root:
        reason = f"The folder of this agent is not a worktree of its project anymore: {path}"
        raise ValidationError({"workspace": reason})
    return own


def _worktree_gone(agent, checkout):
    path = Path(agent.workspace_path)
    root = path
    reason = f"The folder of this agent does not exist: {path}."
    if checkout.subfolder:
        root = path.parents[len(Path(checkout.subfolder).parts) - 1]
    if os.path.lexists(root):
        return WorktreeGone(f"{reason} Its worktree is still in {root}.")
    reason += " If you moved it, move it back."
    try:
        lost = _find_lost(agent, checkout, root)
    except GitError as error:
        return WorktreeGone(f"{reason} {error}")
    if lost is None:
        return WorktreeGone(f"{reason} Its branch {agent.branch} does not exist either.")
    place = f"the branch {lost.branch}" if lost.branch else f"the commit {lost.commit[:10]}"
    return WorktreeGone(f"{reason} If it was deleted, its commits are still in {place}.", lost)


def _find_lost(agent, checkout, root):
    for entry in _registered_worktrees(checkout):
        # Git remembers where it was, which can be another branch than the first one.
        if Path(entry["worktree"]) == root and set(entry["HEAD"]) != {"0"}:
            branch = entry.get("branch", "").removeprefix("refs/heads/") or None
            return LostWorktree(root, branch, entry["HEAD"])
    if agent.branch in _local_branches(checkout):
        commit = _commit_of(checkout, f"refs/heads/{agent.branch}")
        return LostWorktree(root, agent.branch, commit)
    return None


def _registered_worktrees(checkout):
    output = run_git(checkout.root, "worktree", "list", "--porcelain", "-z")
    for block in output.split("\0\0"):
        lines = (line.partition(" ") for line in _split(block))
        entry = {name: value for name, _, value in lines}
        if "HEAD" in entry:
            yield entry


def _local_branches(checkout):
    return run_git(
        checkout.root, "for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads"
    ).splitlines()


def _unusable(error):
    return ValidationError({"workspace": f"The worktree cannot be used. {error}"})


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
        _add_worktree(checkout, created_folder, created_branch)
        _copy_ignored_files(checkout.root, created_folder)
        path = created_folder / checkout.subfolder
        _save_worktree(agent, path, created_branch, commit)
    except Exception as error:
        _undo(checkout, created_folder, created_branch, commit if created_branch else None)
        if isinstance(error, (GitError, OSError)):
            raise _creation_error(error) from error
        raise


def _add_worktree(checkout, *arguments):
    run_git(
        checkout.root,
        # A hook of the project could fail, or take minutes installing packages.
        "-c",
        "core.hooksPath=/dev/null",
        "worktree",
        "add",
        *map(str, arguments),
        timeout=CHECKOUT_TIMEOUT_SECONDS,
    )


def _add_again(checkout, lost):
    if lost.branch:
        for entry in _registered_worktrees(checkout):
            # With --force, Git would let two worktrees have the same branch.
            same = entry.get("branch") == f"refs/heads/{lost.branch}"
            if same and Path(entry["worktree"]) != lost.root:
                raise GitError(f"The branch {lost.branch} is in use in {entry['worktree']}.")
    target = [lost.branch] if lost.branch else ["--detach", lost.commit]
    # Git still has the deleted folder registered, and --force is how it takes its place.
    _add_worktree(checkout, "--force", lost.root, *target)


def _create_branch(checkout, agent, commit):
    taken = {branch.casefold() for branch in _local_branches(checkout)}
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
