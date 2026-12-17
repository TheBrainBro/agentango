"""The pull request and checks of the branch of an agent, and the issues that it claims.

It asks GitHub and runs Git: never call it inside a database transaction."""

import re

from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from agents.models import Agent, CoordinationActor, PullRequestStatus, Repository

from .coordination import active_agent, claim_issue
from .event_writer import EventInput, append_events
from .github import (
    GitHubError,
    NotFound,
    find_checks,
    find_issue,
    find_pull_request,
    find_repository,
    repository_details,
)
from .workspace import workspace_status

_SHA = re.compile(r"[0-9a-f]{7,64}")
# The names of the checks that failed that an event keeps.
MAX_FAILING_NAMES = 20


def reserve_issue(*, project_id, agent_id, issue, by=CoordinationActor.AGENT):
    """Claim an issue after GitHub confirms that it exists. Returns the claim and a warning or None.

    An issue that GitHub does not have is rejected. When GitHub cannot be asked, the claim is made
    anyway with a warning, so Agentango keeps working without a connection."""
    agent = active_agent(project_id, agent_id, "agent")
    if agent.repository_id is None:
        raise ValidationError({"issue": "This agent has no codebase."})
    details, warning = _look_up(agent.repository, issue)
    claim = claim_issue(
        project_id=project_id, agent_id=agent.id, issue=issue, details=details, by=by
    )
    return claim, warning


def _look_up(repository, issue):
    github = find_repository(repository)
    if github is None:
        # Its issues are somewhere else, and nobody can check them.
        return None, None
    try:
        details = find_issue(github, issue)
    except NotFound as error:
        raise ValidationError({"issue": error.message}) from error
    except GitHubError as error:
        return None, f"GitHub could not confirm #{issue}. {error.message}"
    if details["state"] == "closed":
        return details, f"#{issue} is closed on GitHub."
    return details, None


def agent_github(*, project_id, agent_id):
    """What GitHub says of the branch of an agent now. A change from the last look is recorded as
    an event, so it stays in the history."""
    agents = Agent.objects.for_project(project_id).select_related("repository")
    agent = agents.get(id=agent_id)
    result = {
        "repository": None,
        "branch": None,
        "pullRequest": None,
        "checks": None,
        "problem": None,
        "checkedAt": timezone.now(),
    }
    github = find_repository(agent.repository)
    if github is None:
        return {
            **result,
            "problem": _problem("no_remote", "This codebase has no remote on GitHub."),
        }
    result["repository"] = {"fullName": github.full_name, "url": github.url, "defaultBranch": ""}
    result["branch"] = workspace_status(agent)["branch"]
    try:
        result["repository"] = repository_details(github)
        _remember(agent.repository, github, result["repository"])
        if result["branch"]:
            result["pullRequest"] = find_pull_request(github, result["branch"])
        sha = (result["pullRequest"] or {}).get("headSha", "")
        if _SHA.fullmatch(sha):
            result["checks"] = find_checks(github, sha)
    except GitHubError as error:
        return {**result, "problem": _problem(error.code, error.message)}
    if result["pullRequest"]:
        _record(agent, result["pullRequest"], result["checks"])
    return result


def _problem(code, message):
    return {"code": code, "message": message}


def _remember(repository, github, details):
    """Fill what the codebase does not say yet. What the user set stays."""
    changes = {}
    if not repository.remote_url:
        changes["remote_url"] = github.url
    if not repository.default_branch and details["defaultBranch"]:
        changes["default_branch"] = details["defaultBranch"]
    if changes:
        Repository.objects.filter(id=repository.id).update(**changes)


@transaction.atomic
def _record(agent, pull, checks):
    current = PullRequestStatus.objects.select_for_update().filter(agent_id=agent.id).first()
    now = timezone.now()
    events = []
    same_pull = current is not None and current.number == pull["number"]
    if not same_pull or (current.state, current.draft) != (pull["state"], pull["draft"]):
        events.append(
            EventInput(
                type="github.pull_request.changed",
                occurred_at=now,
                payload={
                    "repositoryId": str(agent.repository_id),
                    "number": pull["number"],
                    "title": pull["title"],
                    "url": pull["url"],
                    "state": pull["state"],
                    "previousState": current.state if same_pull else None,
                    "draft": pull["draft"],
                    "baseBranch": pull["baseBranch"],
                    "headBranch": pull["headBranch"],
                    "headSha": pull["headSha"],
                },
            )
        )
    known = current.checks_state if same_pull else "none"
    state = checks["state"] if checks else "none"
    # Each commit has its own checks: a new one is recorded also when it has none yet, so the state
    # of the old one does not stay.
    new_commit = same_pull and current.head_sha != pull["headSha"]
    if state != known or new_commit:
        runs = checks["runs"] if checks else []
        failing = [run["name"] for run in runs if run["state"] == "failing"]
        events.append(
            EventInput(
                type="github.checks.changed",
                occurred_at=now,
                payload={
                    "repositoryId": str(agent.repository_id),
                    "number": pull["number"],
                    "headSha": pull["headSha"],
                    "state": state,
                    "previousState": known,
                    "failing": failing[:MAX_FAILING_NAMES],
                },
            )
        )
    append_events(project_id=agent.project_id, agent_id=agent.id, session_id=None, events=events)
