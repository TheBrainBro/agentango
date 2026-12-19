"""What GitHub knows about a codebase, through the `gh` command of the user.

Agentango keeps no token: `gh` uses its own login. Agentango only reads, except to open the pull
request of a promotion. Nothing here may run inside a database transaction, because GitHub can take
seconds to answer."""

import json
import os
import re
import signal
import subprocess
import time
from contextlib import suppress
from dataclasses import dataclass
from urllib.parse import quote

from agents.runtime.environment import find_executable

from .git import GitError, run_git

HOST = "github.com"
TIMEOUT_SECONDS = 20
# What GitHub says of a repository changes rarely, and each look costs a request.
DETAILS_SECONDS = 600

# The owner and the name go into the path of a request: nothing else may.
_NAME = r"[A-Za-z0-9_.-]+"
_REMOTE = re.compile(
    rf"^(?:https?://(?:[^@/]+@)?|ssh://(?:[^@/]+@)?|[^@/:]+@)?{re.escape(HOST)}[:/]"
    rf"(?P<owner>{_NAME})/(?P<name>{_NAME}?)(?:\.git)?/?$",
    re.IGNORECASE,
)

# The commits of a promotion that the review shows, the oldest first.
MAX_COMMITS = 50

FAILING = {"failure", "timed_out", "cancelled", "action_required", "startup_failure", "error"}
SKIPPED = {"skipped", "neutral", "stale"}

_details = {}


class GitHubError(Exception):
    """GitHub could not answer. `code` says why, for the interface."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


class NotFound(GitHubError):
    def __init__(self, message="GitHub does not have it."):
        super().__init__("not_found", message)


@dataclass(frozen=True)
class GitHubRepository:
    owner: str
    name: str

    @property
    def full_name(self):
        return f"{self.owner}/{self.name}"

    @property
    def url(self):
        return f"https://{HOST}/{self.full_name}"

    @property
    def path(self):
        return f"repos/{self.owner}/{self.name}"


def parse_remote(url):
    """The repository of a GitHub remote, or None for any other host."""
    match = _REMOTE.match(url.strip())
    if match is None or match["name"] in ("", ".", ".."):
        return None
    return GitHubRepository(match["owner"], match["name"])


def find_repository(repository):
    """The GitHub repository of a codebase, from the remotes of its folder.

    `origin` first, then the others by name. None when the folder has no remote on GitHub."""
    if repository is None or not repository.local_path:
        return None
    if not os.path.isdir(repository.local_path):
        return None
    try:
        output = run_git(
            repository.local_path, "config", "--get-regexp", r"^remote\..*\.url$", accept=(0, 1)
        )
    except GitError:
        return None
    remotes = {}
    for line in output.splitlines():
        key, _, url = line.partition(" ")
        remotes[key.removeprefix("remote.").removesuffix(".url")] = url
    for name in sorted(remotes, key=lambda name: (name != "origin", name)):
        found = parse_remote(remotes[name])
        if found is not None:
            return found
    return None


def run_gh(path, **fields):
    """GET a path of the REST API of GitHub and return its JSON."""
    return _call_gh(path, "GET", fields, None)


def _call_gh(path, method, fields, body):
    executable = find_executable("gh")
    if executable is None:
        raise GitHubError(
            "gh_missing", "Install the GitHub CLI (gh) and sign in to see GitHub here."
        )
    query = "&".join(f"{key}={quote(str(value), safe='')}" for key, value in fields.items())
    arguments = [executable, "api", "--hostname", HOST, "--method", method]
    arguments.append(f"{path}?{query}" if query else path)
    if body is not None:
        # The fields go as JSON on the standard input, never as arguments.
        arguments += ["--input", "-"]
    try:
        process = subprocess.Popen(
            arguments,
            env={
                **os.environ,
                "GH_PROMPT_DISABLED": "1",
                "GH_NO_UPDATE_NOTIFIER": "1",
                "NO_COLOR": "1",
            },
            stdin=subprocess.DEVNULL if body is None else subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            encoding="utf-8",
            errors="replace",
            start_new_session=True,
        )
    except OSError as error:
        raise GitHubError("unreachable", f"The GitHub CLI could not start. {error}") from error
    with process:
        try:
            output, errors = process.communicate(
                None if body is None else json.dumps(body), timeout=TIMEOUT_SECONDS
            )
        except subprocess.TimeoutExpired as error:
            with suppress(ProcessLookupError, PermissionError):
                os.killpg(process.pid, signal.SIGKILL)
            raise GitHubError(
                "unreachable", f"GitHub did not answer in {TIMEOUT_SECONDS} seconds."
            ) from error
    if process.returncode != 0:
        raise _error(process.returncode, errors)
    try:
        return json.loads(output)
    except json.JSONDecodeError as error:
        raise GitHubError("failed", "GitHub sent an answer that Agentango cannot read.") from error


def _error(code, errors):
    text = errors.strip()
    lowered = text.lower()
    if code == 4 or "gh auth login" in lowered or "http 401" in lowered:
        return GitHubError("signed_out", "Sign in with gh auth login to see GitHub here.")
    if "http 404" in lowered:
        return NotFound()
    if "http 422" in lowered:
        return GitHubError("rejected", "GitHub did not accept it. " + _last_line(text))
    if "http 403" in lowered or "http 429" in lowered:
        return GitHubError("forbidden", "GitHub refused it. " + _last_line(text))
    if "connecting to" in lowered or "dial tcp" in lowered or "no such host" in lowered:
        return GitHubError("unreachable", "GitHub cannot be reached. Check the connection.")
    return GitHubError("failed", _last_line(text) or f"The GitHub CLI failed with code {code}.")


def _last_line(text):
    lines = [line for line in text.splitlines() if line.strip()]
    return lines[-1][:300] if lines else ""


def github_account():
    """The account that the GitHub CLI signed in with, or the problem that hides it."""
    try:
        data = run_gh("user")
    except GitHubError as error:
        problem = {"code": error.code, "message": error.message}
        return {"login": None, "url": None, "problem": problem}
    return {"login": data.get("login"), "url": data.get("html_url"), "problem": None}


def repository_details(github):
    """Its default branch and address. GitHub is asked again every few minutes at most."""
    now = time.monotonic()
    cached = _details.get(github)
    if cached and now - cached[0] < DETAILS_SECONDS:
        return cached[1]
    try:
        data = run_gh(github.path)
    except NotFound as error:
        raise GitHubError(
            "no_access", f"GitHub does not show {github.full_name} to your account."
        ) from error
    details = {
        "fullName": data.get("full_name") or github.full_name,
        "url": data.get("html_url") or github.url,
        "defaultBranch": data.get("default_branch") or "",
    }
    _details[github] = (now, details)
    return details


def find_issue(github, number):
    """The issue with this number. Raises NotFound when there is none, or it is a pull request."""
    try:
        data = run_gh(f"{github.path}/issues/{int(number)}")
    except NotFound:
        # The repository can be what is missing.
        repository_details(github)
        raise NotFound(f"{github.full_name} has no issue #{number}.") from None
    if data.get("pull_request"):
        raise NotFound(f"#{number} of {github.full_name} is a pull request, not an issue.")
    return {
        "number": data["number"],
        "title": (data.get("title") or "")[:500],
        "state": "closed" if data.get("state") == "closed" else "open",
        "url": data.get("html_url") or f"{github.url}/issues/{number}",
    }


def find_pull_request(github, branch):
    """The pull request of a branch: the open one, or else the last one. None without any."""
    pulls = run_gh(
        f"{github.path}/pulls",
        head=f"{github.owner}:{branch}",
        state="all",
        sort="updated",
        direction="desc",
        per_page=10,
    )
    if not pulls:
        return None
    pull = next((pull for pull in pulls if pull.get("state") == "open"), pulls[0])
    found = _pull(github, pull)
    return {**found, "headBranch": found["headBranch"] or branch}


def find_checks(github, sha):
    """The checks and commit statuses of a commit, and what they add up to."""
    runs = run_gh(f"{github.path}/commits/{sha}/check-runs", per_page=100).get("check_runs", [])
    statuses = run_gh(f"{github.path}/commits/{sha}/status", per_page=100).get("statuses", [])
    checks = [
        {
            "name": run.get("name") or "Check",
            "state": _run_state(run),
            "url": run.get("html_url") or run.get("details_url") or "",
        }
        for run in runs
    ]
    checks += [
        {
            "name": status.get("context") or "Status",
            "state": _status_state(status.get("state")),
            "url": status.get("target_url") or "",
        }
        for status in statuses
    ]
    checks.sort(key=lambda check: (_ORDER[check["state"]], check["name"].lower()))
    return {"state": summarize(check["state"] for check in checks), "runs": checks}


_ORDER = {"failing": 0, "pending": 1, "passing": 2, "skipped": 3}


def _run_state(run):
    if run.get("status") != "completed":
        return "pending"
    conclusion = run.get("conclusion")
    if conclusion in FAILING:
        return "failing"
    if conclusion in SKIPPED:
        return "skipped"
    return "passing"


def _status_state(state):
    if state in ("failure", "error"):
        return "failing"
    return "passing" if state == "success" else "pending"


def summarize(states):
    states = set(states)
    for state in ("failing", "pending", "passing"):
        if state in states:
            return state
    return "none"


def _branch(name):
    return quote(name, safe="")


def compare_branches(github, base, head):
    """What `head` has that `base` does not: its first commits, the oldest first, and the size of
    the change. Raises NotFound when one of the branches is missing."""
    try:
        data = run_gh(f"{github.path}/compare/{_branch(base)}...{_branch(head)}", per_page=100)
    except NotFound:
        raise NotFound(f"{github.full_name} has no branch {base} or {head}.") from None
    files = data.get("files") or []
    commits = [
        {
            "sha": commit.get("sha") or "",
            "title": ((commit.get("commit") or {}).get("message") or "").partition("\n")[0][:300],
            "author": _author(commit),
            "url": commit.get("html_url") or "",
        }
        for commit in data.get("commits") or []
    ]
    return {
        "aheadBy": int(data.get("ahead_by") or 0),
        "behindBy": int(data.get("behind_by") or 0),
        "commits": commits[:MAX_COMMITS],
        "files": len(files),
        "additions": sum(int(item.get("additions") or 0) for item in files),
        "deletions": sum(int(item.get("deletions") or 0) for item in files),
        "url": data.get("html_url") or f"{github.url}/compare/{base}...{head}",
    }


def _author(commit):
    login = (commit.get("author") or {}).get("login")
    if login:
        return login
    return ((commit.get("commit") or {}).get("author") or {}).get("name") or ""


def branch_head(github, branch):
    """The last commit of a branch."""
    try:
        data = run_gh(f"{github.path}/branches/{_branch(branch)}")
    except NotFound:
        raise NotFound(f"{github.full_name} has no branch {branch}.") from None
    return (data.get("commit") or {}).get("sha") or ""


def find_open_pull_request(github, base, head):
    """The open pull request from `head` into `base`, or None."""
    pulls = run_gh(
        f"{github.path}/pulls", head=f"{github.owner}:{head}", base=base, state="open", per_page=5
    )
    return _pull(github, pulls[0]) if pulls else None


def find_pull_request_by_number(github, number):
    return _pull(github, run_gh(f"{github.path}/pulls/{int(number)}"))


def create_pull_request(github, *, base, head, title, body):
    """Open a pull request from `head` into `base`. The only write that Agentango sends."""
    data = _call_gh(
        f"{github.path}/pulls",
        "POST",
        {},
        {"base": base, "head": head, "title": title, "body": body, "maintainer_can_modify": False},
    )
    return _pull(github, data)


def _pull(github, pull):
    if pull.get("state") == "open":
        state = "open"
    else:
        state = "merged" if pull.get("merged_at") else "closed"
    return {
        "number": pull["number"],
        "title": (pull.get("title") or "")[:500],
        "state": state,
        "draft": bool(pull.get("draft")),
        "url": pull.get("html_url") or f"{github.url}/pull/{pull['number']}",
        "baseBranch": (pull.get("base") or {}).get("ref") or "",
        "headBranch": (pull.get("head") or {}).get("ref") or "",
        "headSha": (pull.get("head") or {}).get("sha") or "",
    }
