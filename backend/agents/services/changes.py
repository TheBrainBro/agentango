"""What an agent changed: its commits and what it has not committed, from where its work began.

It runs Git: never call it inside a database transaction."""

import os

from django.core.exceptions import ValidationError

from .git import GitError, run_git

# A diff larger than this is cut, so the interface stays fast.
MAX_FILES = 500
MAX_PATCH_CHARACTERS = 400_000
# A new file larger than this is not read to count its lines.
MAX_COUNTED_BYTES = 2_000_000

STATUSES = {"A": "added", "D": "deleted", "M": "modified", "T": "modified"}


def agent_changes(agent):
    """The files that the agent changed, with the lines added and deleted in each one."""
    try:
        folder, base = _base_of(agent)
        files = _files(folder, base["commit"])
    except _NoChanges as reason:
        return {"base": None, "files": [], "truncated": False, "problem": str(reason)}
    except GitError as error:
        return {
            "base": None,
            "files": [],
            "truncated": False,
            "problem": f"Git cannot read this folder. {error}",
        }
    return {
        "base": base,
        "files": [_public(file) for file in files[:MAX_FILES]],
        "truncated": len(files) > MAX_FILES,
        "problem": None,
    }


def agent_file_diff(agent, path):
    """The diff of one of the files that the agent changed. Any other path is rejected, so this
    never shows a file that the agent did not change."""
    try:
        folder, base = _base_of(agent)
        files = _files(folder, base["commit"])
    except (_NoChanges, GitError) as error:
        raise ValidationError({"path": str(error)}) from error
    file = next((file for file in files if file["path"] == path), None)
    if file is None:
        raise ValidationError({"path": "The agent did not change this file."})
    if file["untracked"]:
        patch = run_git(
            folder,
            "diff",
            "--no-color",
            "--no-index",
            "--",
            "/dev/null",
            file["raw"],
            accept=(0, 1),
        )
    else:
        patch = run_git(
            folder, "diff", "--no-color", "--no-renames", base["commit"], "--", file["raw"]
        )
    patch = _readable(patch)
    truncated = len(patch) > MAX_PATCH_CHARACTERS
    return {
        "path": file["path"],
        "patch": patch[:MAX_PATCH_CHARACTERS],
        "truncated": truncated,
        "binary": file["binary"],
    }


class _NoChanges(Exception):
    """Agentango cannot know what the agent changed. The message says why."""


def _base_of(agent):
    """The folder where the agent works and the commit where its work began."""
    folder = agent.working_folder
    if not folder:
        raise _NoChanges("The agent has not started to work yet.")
    if not os.path.isdir(folder):
        raise _NoChanges(f"This folder does not exist: {folder}")
    try:
        run_git(folder, "rev-parse", "--verify", "--quiet", "HEAD^{commit}")
    except GitError as error:
        raise _NoChanges("This folder has no Git commits.") from error
    # The paths of every command are from the root, also when the agent works in a subfolder.
    folder = run_git(folder, "rev-parse", "--show-toplevel").strip()
    name, start = _start_of(agent, folder)
    commit = run_git(folder, "merge-base", start, "HEAD", accept=(0, 1)).strip()
    if not commit:
        raise _NoChanges(f"The branch of the agent has nothing in common with {name}.")
    return folder, {"name": name, "commit": commit}


def _start_of(agent, folder):
    """The branch or commit that the work of the agent goes back to, and its name."""
    candidates = []
    if agent.base_branch:
        candidates.append(agent.base_branch)
    elif agent.base_commit:
        return agent.base_commit[:12], agent.base_commit
    default = agent.repository.default_branch if agent.repository else ""
    if default:
        candidates.append(default)
    for branch in candidates:
        for reference in (f"refs/heads/{branch}", *_remote_references(folder, branch)):
            if _exists(folder, reference):
                return branch, reference
    for reference in _remote_heads(folder):
        return reference.removeprefix("refs/remotes/"), reference
    raise _NoChanges("Agentango does not know which branch the work of this agent starts from.")


def _remote_references(folder, branch):
    return [f"refs/remotes/{remote}/{branch}" for remote in _remotes(folder)]


def _remotes(folder):
    return sorted(run_git(folder, "remote").split(), key=lambda name: (name != "origin", name))


def _remote_heads(folder):
    """The default branch of each remote, as the last fetch left it. `origin` first."""
    found = []
    for remote in _remotes(folder):
        target = run_git(
            folder, "symbolic-ref", "--quiet", f"refs/remotes/{remote}/HEAD", accept=(0, 1)
        ).strip()
        if target:
            found.append(target)
    return found


def _exists(folder, reference):
    try:
        run_git(folder, "rev-parse", "--verify", "--quiet", f"{reference}^{{commit}}")
    except GitError:
        return False
    return True


def _files(folder, base):
    """Each file that changed from the base to what is in the folder now, also the new files."""
    statuses = _split(run_git(folder, "diff", "--name-status", "-z", "--no-renames", base))
    counts = _split(run_git(folder, "diff", "--numstat", "-z", "--no-renames", base))
    lines = {}
    for entry in counts:
        added, deleted, path = entry.split("\t", 2)
        lines[path] = (added, deleted)
    files = []
    for code, path in zip(statuses[::2], statuses[1::2], strict=False):
        added, deleted = lines.get(path, ("0", "0"))
        binary = added == "-"
        files.append(
            {
                "raw": path,
                "path": _readable(path),
                "status": STATUSES.get(code[:1], "modified"),
                "additions": 0 if binary else int(added),
                "deletions": 0 if binary else int(deleted),
                "binary": binary,
                "untracked": False,
            }
        )
    untracked = _split(run_git(folder, "ls-files", "--others", "--exclude-standard", "-z"))
    for path in untracked:
        added, binary = _count_lines(folder, path)
        files.append(
            {
                "raw": path,
                "path": _readable(path),
                "status": "added",
                "additions": added,
                "deletions": 0,
                "binary": binary,
                "untracked": True,
            }
        )
    files.sort(key=lambda file: file["path"])
    return files


def _count_lines(folder, path):
    """The lines of a new file, and whether it is binary, as Git would say."""
    try:
        with open(os.path.join(folder, path), "rb") as handle:
            content = handle.read(MAX_COUNTED_BYTES + 1)
    except OSError:
        return 0, False
    if b"\0" in content[:8000]:
        return 0, True
    if len(content) > MAX_COUNTED_BYTES:
        return 0, False
    return content.count(b"\n") + (0 if content.endswith(b"\n") or not content else 1), False


def _split(output):
    return [part for part in output.split("\0") if part]


def _readable(text):
    """File names and diffs can have any bytes. The interface gets text."""
    return text.encode("utf-8", "surrogateescape").decode("utf-8", "replace")


def _public(file):
    return {key: value for key, value in file.items() if key not in ("raw", "untracked")}
