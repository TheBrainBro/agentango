"""The tools, the same ones for every provider. Their rules are in `services/coordination.py`."""

import json
import logging
from dataclasses import dataclass
from typing import Any

import jsonschema
from django.core.exceptions import ObjectDoesNotExist, ValidationError
from django.db.models import Q
from django.utils.text import Truncator

from agents.models import (
    Agent,
    AgentStatus,
    ArtifactKind,
    CoordinationActor,
    CoordinationItem,
    CoordinationKind,
    Message,
    RuntimeStatus,
    Session,
    TaskClaim,
)
from agents.models.session import TERMINAL_RUNTIME_STATUSES
from agents.services.coordination import (
    MAX_ARTIFACTS,
    MAX_CONTENT_LENGTH,
    create_item,
    describe_work,
    find_artifacts,
    publish_artifact,
    release_issue,
    respond_to_item,
)
from agents.services.github_sync import reserve_issue
from agents.services.promotions import MAX_SUMMARY_LENGTH, find_transition, request_promotion

logger = logging.getLogger(__name__)

# Enough to know what another agent does. The rest of its conversation is its own.
TASK_LENGTH = 200

NEEDS_USER = {
    RuntimeStatus.WAITING_FOR_APPROVAL,
    RuntimeStatus.FAILED,
    RuntimeStatus.DISCONNECTED,
}
IDLE = {RuntimeStatus.WAITING_FOR_INPUT, RuntimeStatus.CANCELLED, RuntimeStatus.COMPLETED}

AGENT_ID = {"type": "string", "format": "uuid", "description": "The id that list_agents gives."}
ARTIFACT_IDS = {
    "type": "array",
    "items": {"type": "string", "format": "uuid"},
    "maxItems": MAX_ARTIFACTS,
    "description": "Ids that publish_artifact gave. Your branch is attached on its own.",
}
ISSUE = {"type": "integer", "minimum": 1, "maximum": 2**31 - 1, "description": "Its number."}


def _text(description):
    return {
        "type": "string",
        "minLength": 1,
        "maxLength": MAX_CONTENT_LENGTH,
        "description": description,
    }


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    properties: dict[str, Any]
    required: tuple[str, ...]
    run: Any

    @property
    def schema(self):
        return {
            "type": "object",
            "properties": self.properties,
            "required": list(self.required),
            "additionalProperties": False,
        }


def call_tool(caller, name, arguments):
    """Run a tool for an agent. Returns its text and whether it failed.

    It uses the database and Git: never call it from the event loop."""
    tool = TOOLS.get(name)
    if tool is None:
        return f"There is no tool {name}.", True
    try:
        jsonschema.validate(
            arguments, tool.schema, format_checker=jsonschema.Draft202012Validator.FORMAT_CHECKER
        )
        return json.dumps(tool.run(caller, **arguments), ensure_ascii=False), False
    except jsonschema.ValidationError as error:
        return error.message[:500], True
    except ValidationError as error:
        return " ".join(error.messages), True
    except ObjectDoesNotExist:
        return "It is not in this project.", True
    except Exception:
        logger.exception("The tool %s failed for agent %s", name, caller.agent_id)
        return "Agentango could not do it. Try again later.", True


def _list_agents(caller):
    agents = Agent.objects.for_project(caller.project_id).exclude(status=AgentStatus.ARCHIVED)
    return {"agents": [_describe_agent(agent, caller) for agent in agents]}


def _describe_agent(agent, caller):
    session = Session.objects.filter(agent=agent).order_by("-started_at", "id").first()
    claims = TaskClaim.objects.filter(agent=agent, released_at__isnull=True)
    working = session is not None and session.status not in TERMINAL_RUNTIME_STATUSES
    task = None
    if working:
        messages = Message.objects.filter(session=session, role="user")
        first = messages.order_by("event__session_sequence").first()
        task = Truncator(first.content).chars(TASK_LENGTH) if first else None
    return {
        "id": str(agent.id),
        "name": agent.name,
        "you": agent.id == caller.agent_id,
        "provider": agent.provider,
        "state": _state(session),
        "task": task,
        "branch": agent.branch or None,
        "issues": list(claims.values_list("issue", flat=True)),
    }


def _state(session):
    if session is None or session.status in IDLE:
        return "idle"
    return "waiting for the user" if session.status in NEEDS_USER else "working"


def _claim_issue(caller, issue):
    claim, warning = reserve_issue(
        project_id=caller.project_id, agent_id=caller.agent_id, issue=issue
    )
    result = {"issue": claim.issue, "claimed": True, "title": claim.title}
    return {**result, "warning": warning} if warning else result


def _release_issue(caller, issue):
    release_issue(
        project_id=caller.project_id,
        agent_id=caller.agent_id,
        issue=issue,
        by=CoordinationActor.AGENT,
    )
    return {"issue": issue, "claimed": False}


def _publish_artifact(caller, kind, title, reference):
    artifact = publish_artifact(
        project_id=caller.project_id,
        agent_id=caller.agent_id,
        kind=kind,
        title=title,
        reference=reference,
    )
    return {"artifact_id": str(artifact.id)}


def _send_message(caller, agent_id, message, artifact_ids=()):
    return _send(caller, CoordinationKind.MESSAGE, message, agent_id, artifact_ids)


def _request_handoff(caller, agent_id, summary, artifact_ids=()):
    return _send_work(caller, CoordinationKind.HANDOFF, summary, agent_id, artifact_ids)


def _request_review(caller, summary, agent_id=None, artifact_ids=()):
    return _send_work(caller, CoordinationKind.REVIEW, summary, agent_id, artifact_ids)


def _report_blocker(caller, description, artifact_ids=()):
    return _send(caller, CoordinationKind.BLOCKER, description, None, artifact_ids)


def _send_work(caller, kind, content, agent_id, artifact_ids):
    """Send it with the branch of the agent, and say what nobody else can see."""
    extra, changes = describe_work(project_id=caller.project_id, agent_id=caller.agent_id)
    result = _send(caller, kind, content, agent_id, artifact_ids, extra, changes)
    if changes:
        result["warning"] = (
            f"Your folder has {changes} files with uncommitted changes. An agent with its own "
            "worktree cannot see them. Commit them if they are part of this."
        )
    return result


def _send(caller, kind, content, agent_id, artifact_ids, extra=(), uncommitted_changes=None):
    artifacts = find_artifacts(project_id=caller.project_id, artifact_ids=artifact_ids)
    references = {artifact["reference"] for artifact in artifacts}
    added = [artifact for artifact in extra if artifact["reference"] not in references]
    item = create_item(
        project_id=caller.project_id,
        sender_id=caller.agent_id,
        recipient_id=agent_id,
        kind=kind,
        content=content,
        artifacts=[*added, *artifacts][:MAX_ARTIFACTS],
        uncommitted_changes=uncommitted_changes,
        requested_by=CoordinationActor.AGENT,
    )
    return {"id": str(item.id), "status": item.status}


def _request_promotion(caller, source, target, summary=""):
    transition = find_transition(caller.project_id, source, target)
    promotion, created, problem = request_promotion(
        project_id=caller.project_id,
        agent_id=caller.agent_id,
        transition_id=transition.id,
        summary=summary,
    )
    result = {
        "id": str(promotion.id),
        "from": promotion.source_branch,
        "to": promotion.target_branch,
        "status": promotion.status,
        "new": created,
    }
    if promotion.pull_request_url:
        result["pull_request"] = promotion.pull_request_url
    if problem:
        result["warning"] = f"The pull request is not open yet. {problem['message']}"
    return result


def _get_handoff(caller, id):
    item = (
        CoordinationItem.objects.for_project(caller.project_id)
        .select_related("sender", "recipient")
        .get(Q(sender_id=caller.agent_id) | Q(recipient_id=caller.agent_id), id=id)
    )
    return {
        "id": str(item.id),
        "kind": item.kind,
        "from": item.sender.name,
        "to": item.recipient.name if item.recipient else "the user",
        "status": item.status,
        "content": item.content,
        "artifacts": item.artifacts,
        "note": item.note,
    }


def _respond_handoff(caller, id, response, note=""):
    item = respond_to_item(
        project_id=caller.project_id,
        agent_id=caller.agent_id,
        item_id=id,
        status=response,
        note=note,
    )
    return {"id": str(item.id), "status": item.status}


TOOLS = {
    tool.name: tool
    for tool in (
        Tool(
            "list_agents",
            "List the other agents of this project: what each one does, its branch and its issues.",
            {},
            (),
            _list_agents,
        ),
        Tool(
            "claim_issue",
            "Reserve an issue before you work on it, so no other agent does. It fails if another "
            "agent has it. It stays yours until you release it.",
            {"issue": ISSUE},
            ("issue",),
            _claim_issue,
        ),
        Tool(
            "release_issue",
            "Release an issue that you claimed, when it is done or you will not continue.",
            {"issue": ISSUE},
            ("issue",),
            _release_issue,
        ),
        Tool(
            "publish_artifact",
            "Register a reference to a piece of work, to attach it to what you send. Agentango "
            "does not copy its content.",
            {
                "kind": {"type": "string", "enum": ArtifactKind.values},
                "title": {"type": "string", "minLength": 1, "maxLength": 200},
                "reference": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 1024,
                    "description": "A branch, a commit, a path in the repository or an address.",
                },
            },
            ("kind", "title", "reference"),
            _publish_artifact,
        ),
        Tool(
            "send_message",
            "Tell another agent something that it should know. It reads it with its next turn, and "
            "it does not start any work. To ask for work, use request_handoff.",
            {"agent_id": AGENT_ID, "message": _text("Short."), "artifact_ids": ARTIFACT_IDS},
            ("agent_id", "message"),
            _send_message,
        ),
        Tool(
            "request_handoff",
            "Ask another agent to continue your work. The user has to allow it first. Do not wait "
            "for it: you get a message with the result.",
            {
                "agent_id": AGENT_ID,
                "summary": _text("What is done, what is left to do and what to be careful with."),
                "artifact_ids": ARTIFACT_IDS,
            },
            ("agent_id", "summary"),
            _request_handoff,
        ),
        Tool(
            "request_review",
            "Ask for a review of your work, from another agent if the user allows it or, without "
            "agent_id, from the user. Do not wait for it.",
            {
                "agent_id": AGENT_ID,
                "summary": _text("What to review, and how you checked it."),
                "artifact_ids": ARTIFACT_IDS,
            },
            ("summary",),
            _request_review,
        ),
        Tool(
            "report_blocker",
            "Tell the user that you cannot continue without something that only they can do.",
            {
                "description": _text("What blocks you and what you need."),
                "artifact_ids": ARTIFACT_IDS,
            },
            ("description",),
            _report_blocker,
        ),
        Tool(
            "request_promotion",
            "Ask to promote what one environment of the project has to the next one, for your "
            "codebase. Agentango opens the pull request when the user approves it, or at once if "
            "that promotion does not need approval. Nobody merges it for you: never merge or push "
            "it yourself. If one is already asked, you get that one.",
            {
                "source": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 255,
                    "description": "The key or the branch of the environment that has the work.",
                },
                "target": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 255,
                    "description": "The key or the branch of the environment that receives it.",
                },
                "summary": {
                    "type": "string",
                    "maxLength": MAX_SUMMARY_LENGTH,
                    "description": "What it brings and how it was checked. It goes in the pull "
                    "request.",
                },
            },
            ("source", "target"),
            _request_promotion,
        ),
        Tool(
            "get_handoff",
            "Read something that you sent or received, with its status.",
            {"id": {"type": "string", "format": "uuid"}},
            ("id",),
            _get_handoff,
        ),
        Tool(
            "respond_handoff",
            "Answer a handoff or a review that you received: accepted when you begin, then "
            "completed with the result. Or rejected, with the reason.",
            {
                "id": {"type": "string", "format": "uuid"},
                "response": {"type": "string", "enum": ["accepted", "rejected", "completed"]},
                "note": _text("The result or the reason. Required unless you accept."),
            },
            ("id", "response"),
            _respond_handoff,
        ),
    )
}
