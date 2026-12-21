"""The tools, the same ones for every provider. Their rules are in `services/coordination.py`."""

import json
import logging
from dataclasses import dataclass
from typing import Any

import jsonschema
from django.core.exceptions import ObjectDoesNotExist, ValidationError
from django.db.models import Q

from agents.models import (
    ArtifactKind,
    CoordinationActor,
    CoordinationItem,
    CoordinationKind,
    KnowledgeKind,
)
from agents.services.activity import MAX_FOCUS_LENGTH, project_activity, set_focus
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
from agents.services.knowledge import MAX_CONTENT_LENGTH as MAX_KNOWLEDGE_LENGTH
from agents.services.knowledge import (
    MAX_TITLE_LENGTH,
    delete_entry,
    save_entry,
    search_entries,
)
from agents.services.promotions import MAX_SUMMARY_LENGTH, find_transition, request_promotion

logger = logging.getLogger(__name__)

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
    return {"agents": project_activity(caller.project_id, caller.agent_id)}


def _set_focus(caller, focus):
    focus = set_focus(project_id=caller.project_id, agent_id=caller.agent_id, focus=focus)
    return {"focus": focus or None}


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


def _search_knowledge(caller, query="", kind=None):
    entries = search_entries(project_id=caller.project_id, query=query, kind=kind)
    return {"entries": [_knowledge(entry) for entry in entries]}


def _save_knowledge(caller, kind, title, content, id=None):
    entry = save_entry(
        project_id=caller.project_id,
        agent_id=caller.agent_id,
        entry_id=id,
        kind=kind,
        title=title,
        content=content,
    )
    return _knowledge(entry)


def _delete_knowledge(caller, id):
    delete_entry(project_id=caller.project_id, agent_id=caller.agent_id, entry_id=id)
    return {"id": id, "deleted": True}


def _knowledge(entry):
    return {
        "id": str(entry.id),
        "kind": entry.kind,
        "title": entry.title,
        "content": entry.content,
        "by": _knowledge_author(entry),
        "updated_at": entry.updated_at.isoformat(),
    }


def _knowledge_author(entry):
    if entry.updated_by == CoordinationActor.USER:
        return "the user"
    agent = entry.updated_by_agent
    return agent.name if agent else entry.updated_by_name or "a deleted agent"


KNOWLEDGE_ID = {"type": "string", "format": "uuid", "description": "The id that it came with."}

TOOLS = {
    tool.name: tool
    for tool in (
        Tool(
            "list_agents",
            "List the agents of this project and what each one does now: its state, branch, "
            "focus, claimed issues, what it was asked and the files it changed.",
            {},
            (),
            _list_agents,
        ),
        Tool(
            "set_focus",
            "Say in one line what you work on now, so the other agents know it. Change it when "
            "your work changes, and send it empty when you finish. A new conversation clears it.",
            {"focus": {"type": "string", "maxLength": MAX_FOCUS_LENGTH}},
            ("focus",),
            _set_focus,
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
            "completed with the result, or needs_changes with what has to change if you were "
            "asked to judge the work and it is not right. Or rejected, with the reason, if you "
            "cannot do it.",
            {
                "id": {"type": "string", "format": "uuid"},
                "response": {
                    "type": "string",
                    "enum": ["accepted", "completed", "needs_changes", "rejected"],
                },
                "note": _text("The result, the changes or the reason. Required unless you accept."),
            },
            ("id", "response"),
            _respond_handoff,
        ),
        Tool(
            "search_knowledge",
            "Search the knowledge of this project, shared by its agents and the user: decisions "
            "of the user, findings about the code, conventions and pitfalls. Without a query, the "
            "latest entries.",
            {
                "query": {"type": "string", "maxLength": 500, "description": "Words to look for."},
                "kind": {"type": "string", "enum": KnowledgeKind.values},
            },
            (),
            _search_knowledge,
        ),
        Tool(
            "save_knowledge",
            "Save something that the other agents of this project should know, one short fact "
            "per entry, so they do not discover it again. With id, change that entry instead: "
            "search first, to correct an entry rather than repeat it.",
            {
                "kind": {
                    "type": "string",
                    "enum": KnowledgeKind.values,
                    "description": "decision: what the user decided. finding: how the code or "
                    "a system works. convention: how things are done here. pitfall: a mistake to "
                    "avoid.",
                },
                "title": {"type": "string", "minLength": 1, "maxLength": MAX_TITLE_LENGTH},
                "content": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": MAX_KNOWLEDGE_LENGTH,
                    "description": "The fact, and where it applies. Not a summary of your turn.",
                },
                "id": KNOWLEDGE_ID,
            },
            ("kind", "title", "content"),
            _save_knowledge,
        ),
        Tool(
            "delete_knowledge",
            "Delete an entry of the knowledge of this project that is no longer true. To correct "
            "it, use save_knowledge with its id.",
            {"id": KNOWLEDGE_ID},
            ("id",),
            _delete_knowledge,
        ),
    )
}
