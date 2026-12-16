"""Promotions: what one environment has that the next one does not, the request to move it, the
approval of the user and the pull request that moves it.

Agentango never merges, pushes or deploys: someone merges the pull request on GitHub, and
Agentango sees it. It asks GitHub: never call it inside a database transaction. See
docs/architecture.md#promotions."""

import re
import uuid
from contextlib import suppress

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.utils import timezone

from agents.models import (
    ACTIVE_PROMOTION_STATUSES,
    Agent,
    CoordinationActor,
    Promotion,
    PromotionStatus,
)

from .coordination import active_agent
from .environment_graphs import active_graph, protected_branches
from .event_writer import EventInput, append_events
from .github import (
    GitHubError,
    NotFound,
    branch_head,
    compare_branches,
    create_pull_request,
    find_checks,
    find_open_pull_request,
    find_pull_request_by_number,
    find_repository,
    repository_details,
)

MAX_SUMMARY_LENGTH = 4000
MAX_NOTE_LENGTH = 2000
_SHA = re.compile(r"[0-9a-f]{7,64}")


class PromotionProblem(Exception):
    """GitHub could not open the pull request. The promotion stays approved, to try again."""

    def __init__(self, promotion, code, message):
        super().__init__(message)
        self.promotion = promotion
        self.code = code
        self.message = message


def agent_promotions(*, project_id, agent_id):
    """The promotions of the active environments, for the codebase of an agent: what each one would
    move, its checks, its pull request and the last request for it, as a `Promotion`. A pull request
    that was merged or closed since the last look is recorded, so this is a command, not a query."""
    agent = Agent.objects.for_project(project_id).select_related("repository").get(id=agent_id)
    graph = active_graph(project_id)
    result = {
        "repositoryId": str(agent.repository_id) if agent.repository_id else None,
        "repository": None,
        "transitions": [],
        "problem": None,
        "checkedAt": timezone.now(),
    }
    if graph is None:
        return {
            **result,
            "problem": _problem(
                "no_environments",
                "This project has no environments yet. Add them in Edit project, Environments.",
            ),
        }
    environments = {environment.id: environment for environment in graph.environments.all()}
    transitions = sorted(
        graph.transitions.all(),
        key=lambda item: (
            environments[item.source_id].position,
            environments[item.target_id].position,
        ),
    )
    github = find_repository(agent.repository)
    if github is None:
        return {
            **result,
            "problem": _problem("no_remote", "This codebase has no remote on GitHub."),
        }
    try:
        details = repository_details(github)
        result["repository"] = details
        _follow_pull_requests(project_id, agent.repository_id, github)
    except GitHubError as error:
        return {**result, "problem": _problem(error.code, error.message)}
    protected = set(protected_branches(project_id))
    if details["defaultBranch"]:
        protected.add(details["defaultBranch"])
    last = _last_promotions(agent.repository_id)
    for transition in transitions:
        source = environments[transition.source_id]
        target = environments[transition.target_id]
        item = {
            "id": str(transition.id),
            "source": _environment(source),
            "target": _environment(target),
            "requiresApproval": transition.requires_approval or target.branch in protected,
            "comparison": None,
            "checks": None,
            "pullRequest": None,
            "promotion": last.get((source.branch, target.branch)),
            "problem": None,
        }
        try:
            item["comparison"] = compare_branches(github, target.branch, source.branch)
            if item["comparison"]["aheadBy"]:
                sha = branch_head(github, source.branch)
                if _SHA.fullmatch(sha):
                    item["checks"] = find_checks(github, sha)
                item["pullRequest"] = find_open_pull_request(github, target.branch, source.branch)
        except GitHubError as error:
            item["problem"] = _problem(error.code, error.message)
        result["transitions"].append(item)
    return result


def _environment(environment):
    return {"key": environment.key, "name": environment.name, "branch": environment.branch}


def _problem(code, message):
    return {"code": code, "message": message}


def _last_promotions(repository_id):
    """The newest promotion between each pair of branches."""
    last = {}
    for promotion in Promotion.objects.filter(repository_id=repository_id).order_by(
        "-created_at", "-id"
    ):
        last.setdefault((promotion.source_branch, promotion.target_branch), promotion)
    return last


def _follow_pull_requests(project_id, repository_id, github):
    """Record the pull requests of promotions that were merged or closed on GitHub."""
    opened = Promotion.objects.for_project(project_id).filter(
        repository_id=repository_id, status=PromotionStatus.OPENED
    )
    for promotion in list(opened):
        try:
            pull = find_pull_request_by_number(github, promotion.pull_request_number)
        except NotFound:
            continue
        if pull["state"] == "open":
            continue
        status = PromotionStatus.MERGED if pull["state"] == "merged" else PromotionStatus.CLOSED
        # Another look recorded it at the same time.
        with suppress(ValidationError):
            _change(promotion, status, CoordinationActor.SYSTEM)


def request_promotion(
    *, project_id, agent_id, transition_id, by=CoordinationActor.AGENT, summary=""
):
    """Ask to promote a transition of the active environments for the codebase of an agent.

    Returns the promotion, whether it is new and a problem or None. While a promotion between the
    same branches is active, it is returned instead of a new one. A promotion that does not need
    approval opens its pull request at once."""
    agent = active_agent(project_id, agent_id, "agent")
    if agent.repository_id is None:
        raise ValidationError({"agent": "This agent has no codebase."})
    summary = summary.strip()
    if len(summary) > MAX_SUMMARY_LENGTH:
        raise ValidationError({"summary": f"Keep it under {MAX_SUMMARY_LENGTH} characters."})
    graph = active_graph(project_id)
    transition = None
    if graph is not None:
        transition = (
            graph.transitions.select_related("source", "target").filter(id=transition_id).first()
        )
    if transition is None:
        raise ValidationError(
            {"transition": "This promotion is not in the environments of the project."}
        )
    source, target = transition.source.branch, transition.target.branch
    requires = transition.requires_approval or target in protected_branches(project_id)
    promotion_id = uuid.uuid4()
    try:
        with transaction.atomic():
            existing = _active(agent.repository_id, source, target)
            if existing is not None:
                return existing, False, None
            append_events(
                project_id=project_id,
                agent_id=agent.id,
                session_id=None,
                events=[
                    EventInput(
                        type="promotion.requested",
                        occurred_at=timezone.now(),
                        payload={
                            "promotionId": str(promotion_id),
                            "repositoryId": str(agent.repository_id),
                            "transitionId": str(transition.id),
                            "sourceBranch": source,
                            "targetBranch": target,
                            "sourceName": transition.source.name,
                            "targetName": transition.target.name,
                            "requiresApproval": requires,
                            "requestedBy": by,
                            "summary": summary,
                            "status": PromotionStatus.AWAITING_APPROVAL
                            if requires
                            else PromotionStatus.APPROVED,
                        },
                    )
                ],
            )
    except IntegrityError:
        # Another request between the same branches was saved at the same time.
        existing = _active(agent.repository_id, source, target)
        if existing is None:
            raise
        return existing, False, None
    promotion = Promotion.objects.get(id=promotion_id)
    if requires:
        return promotion, True, None
    promotion, problem = _open_quietly(promotion)
    return promotion, True, problem


def find_transition(project_id, source, target):
    """The transition of the active environments between two environments, named by their key or
    their branch. The error lists the promotions that exist."""
    graph = active_graph(project_id)
    transitions = list(graph.transitions.select_related("source", "target")) if graph else []
    for transition in transitions:
        if source in (transition.source.key, transition.source.branch) and target in (
            transition.target.key,
            transition.target.branch,
        ):
            return transition
    if not transitions:
        raise ValidationError({"transition": "This project has no promotions."})
    known = ", ".join(f"{item.source.key} -> {item.target.key}" for item in transitions)
    raise ValidationError(
        {"transition": f"There is no promotion from {source} to {target}. These exist: {known}."}
    )


def _active(repository_id, source, target):
    return Promotion.objects.filter(
        repository_id=repository_id,
        source_branch=source,
        target_branch=target,
        status__in=ACTIVE_PROMOTION_STATUSES,
    ).first()


def decide_promotion(*, project_id, promotion_id, approve, note=""):
    """The user approves or rejects a promotion. An approved one opens its pull request.

    Returns the promotion and a problem or None. Only the user decides: agents have no way to."""
    note = note.strip()
    if len(note) > MAX_NOTE_LENGTH:
        raise ValidationError({"note": f"Keep it under {MAX_NOTE_LENGTH} characters."})
    promotion = Promotion.objects.for_project(project_id).get(id=promotion_id)
    status = PromotionStatus.APPROVED if approve else PromotionStatus.REJECTED
    promotion = _change(promotion, status, CoordinationActor.USER, note=note)
    if not approve:
        return promotion, None
    return _open_quietly(promotion)


def open_promotion(*, project_id, promotion_id):
    """Try again to open the pull request of an approved promotion."""
    promotion = Promotion.objects.for_project(project_id).get(id=promotion_id)
    if promotion.status != PromotionStatus.APPROVED:
        raise ValidationError({"status": "Only an approved promotion opens its pull request."})
    return _open_quietly(promotion)


def _open_quietly(promotion):
    try:
        return _open(promotion), None
    except PromotionProblem as problem:
        return problem.promotion, _problem(problem.code, problem.message)


def _open(promotion):
    """Open the pull request from the source branch into the target one, or take the open one."""
    promotion = Promotion.objects.select_related("agent", "repository", "transition").get(
        id=promotion.id
    )
    github = find_repository(promotion.repository)
    if github is None:
        raise PromotionProblem(promotion, "no_remote", "This codebase has no remote on GitHub.")
    try:
        pull = find_open_pull_request(github, promotion.target_branch, promotion.source_branch)
        if pull is None:
            pull = create_pull_request(
                github,
                base=promotion.target_branch,
                head=promotion.source_branch,
                title=f"Promote {promotion.source_branch} to {promotion.target_branch}",
                body=_body(promotion),
            )
    except GitHubError as error:
        message = error.message
        if "no commits between" in message.lower():
            message = (
                f"{promotion.target_branch} already has everything that "
                f"{promotion.source_branch} has, so there is nothing to promote."
            )
        raise PromotionProblem(promotion, error.code, message) from error
    return _change(
        promotion,
        PromotionStatus.OPENED,
        CoordinationActor.SYSTEM,
        pull_request={"number": pull["number"], "url": pull["url"]},
    )


def _body(promotion):
    if promotion.requested_by == CoordinationActor.USER:
        asked = f"Requested in Agentango by the user, for {promotion.agent.name}"
    else:
        asked = f"Requested in Agentango by {promotion.agent.name}"
    approved = ", and approved by the user" if promotion.requires_approval else ""
    lines = [
        f"Promotes `{promotion.source_branch}` to `{promotion.target_branch}`.",
        "",
        f"{asked}{approved}. Agentango does not merge it.",
    ]
    if promotion.summary:
        lines += ["", promotion.summary]
    return "\n".join(lines)


@transaction.atomic
def _change(promotion, status, by, *, note="", pull_request=None):
    current = Promotion.objects.select_for_update().get(id=promotion.id)
    if current.status == status:
        return current
    if current.status != promotion.status:
        raise ValidationError({"status": "The promotion changed meanwhile. Look at it again."})
    if by == CoordinationActor.USER and current.status != PromotionStatus.AWAITING_APPROVAL:
        raise ValidationError({"status": "This promotion is not waiting for your approval."})
    append_events(
        project_id=current.project_id,
        agent_id=current.agent_id,
        session_id=None,
        events=[
            EventInput(
                type="promotion.status_changed",
                occurred_at=timezone.now(),
                payload={
                    "promotionId": str(current.id),
                    "sourceBranch": current.source_branch,
                    "targetBranch": current.target_branch,
                    "previousStatus": current.status,
                    "status": status,
                    "by": by,
                    "note": note,
                    "pullRequest": pull_request,
                },
            )
        ],
    )
    current.refresh_from_db()
    return current
