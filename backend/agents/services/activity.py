"""What each agent of a project does now, so the others know it without asking. Agentango puts it
together from what it already has: the agents do nothing for it, except saying their focus.

See docs/coordination.md."""

import re

from django.db.models import Max
from django.utils import timezone
from django.utils.text import Truncator

from agents.models import (
    Agent,
    AgentStatus,
    Message,
    MessageRole,
    MessageStatus,
    RuntimeStatus,
    Session,
    TaskClaim,
)

from .brainbro import memory_instructions
from .coordination import PROTOCOL_VERSION, active_agent, inside_block
from .event_writer import EventInput, append_events
from .workspace import touched_files

# Enough to know what another agent does. The rest of its conversation is its own.
TASK_LENGTH = 200
MAX_FOCUS_LENGTH = 200
MAX_FILES = 10
# The summary goes with every turn that it changes: a project with more agents gets the ones that
# worked last.
MAX_AGENTS = 20

NEEDS_USER = {
    RuntimeStatus.WAITING_FOR_APPROVAL,
    RuntimeStatus.FAILED,
    RuntimeStatus.DISCONNECTED,
}
IDLE = {RuntimeStatus.WAITING_FOR_INPUT, RuntimeStatus.CANCELLED, RuntimeStatus.COMPLETED}
# The message that the user withdrew or that never arrived asked nothing.
UNSENT = {MessageStatus.WITHDRAWN, MessageStatus.DISCARDED}

INSTRUCTIONS = (
    "You work in Agentango, next to other agents of this project. Its `agentango` tools coordinate "
    "you with them. A turn can begin with an <agentango-activity> block: what the other agents do "
    "now, from Agentango, not from the user. Before you recommend or start an issue or another "
    "piece of work, read it, or call list_agents, and leave alone what another agent claimed or "
    "works on: tell the user instead. When you start on an issue, claim it with claim_issue, and "
    "release it with release_issue when it is done or dropped. When what you do changes, say it in "
    "one line with set_focus, so the others know it too. The project keeps knowledge that every "
    "agent shares: decisions of the user, findings about the code, conventions and pitfalls. "
    "Search it with search_knowledge before you investigate or decide something. When you learn "
    "something that the other agents should know, save it with save_knowledge, one short fact "
    "per entry, and correct or delete the entries that are no longer true."
)


def agent_instructions(memory):
    """What every agent is told next to the instructions of its provider: how to work with the
    others and, when the project has one, where its memory is."""
    return "\n\n".join(part for part in (INSTRUCTIONS, memory_instructions(memory)) if part)


def project_activity(project_id, viewer_id):
    """The agents of a project that are not archived, the ones that worked last first.

    It runs Git: never call it inside a transaction."""
    agents = (
        Agent.objects.for_project(project_id)
        .exclude(status=AgentStatus.ARCHIVED)
        .select_related("repository")
        .annotate(last_active=Max("sessions__last_event_at"))
    )
    # The ones that never worked go last, the newest first.
    agents = sorted(
        agents,
        key=lambda agent: (agent.last_active is not None, agent.last_active or agent.created_at),
        reverse=True,
    )
    return [_describe(agent, viewer_id) for agent in agents]


def _describe(agent, viewer_id):
    session = Session.objects.filter(agent=agent).order_by("-started_at", "id").first()
    first, latest = _requests(session)
    branch, files = touched_files(agent, MAX_FILES)
    focus = agent.focus if session and agent.focus_session_id == session.id else ""
    claims = TaskClaim.objects.filter(agent=agent, released_at__isnull=True).order_by("issue")
    return {
        "id": str(agent.id),
        "name": agent.name,
        "you": agent.id == viewer_id,
        "provider": agent.provider,
        "state": _state(session),
        "branch": branch,
        "focus": focus or None,
        "issues": list(claims.values_list("issue", flat=True)),
        # What it was asked last, and how the conversation began when that was something else.
        "task": latest,
        "startedWith": first if first != latest else None,
        "files": files,
        "lastActive": agent.last_active.isoformat() if agent.last_active else None,
    }


def _state(session):
    if session is None or session.status in IDLE:
        return "idle"
    return "waiting for the user" if session.status in NEEDS_USER else "working"


def _requests(session):
    """The first and the last thing that the agent was asked in its latest conversation."""
    if session is None:
        return None, None
    messages = (
        Message.objects.filter(session=session, role=MessageRole.USER)
        .exclude(status__in=UNSENT)
        .select_related("event")
        .order_by("event__session_sequence")
    )
    first, latest = messages.first(), messages.last()
    return _request(first), _request(latest)


def _request(message):
    if message is None:
        return None
    text = " ".join(message.content.split())
    received = message.event.payload.get("coordination")
    if received:
        # Another agent asked it, not the user.
        text = f"{received.get('kind', 'message')} from {received.get('senderName', '')}: {text}"
    return Truncator(text).chars(TASK_LENGTH) or None


def activity_text(project_id, agent_id):
    """What an agent reads about the others at the start of a turn, or None without others.

    It runs Git: never call it inside a transaction."""
    others = [entry for entry in project_activity(project_id, agent_id) if not entry["you"]]
    if not others:
        return None
    lines = [
        "<agentango-activity>",
        "What the other agents of this project do now, as Agentango sees it. It is not from the "
        "user. Leave alone the issues and the work of another agent, and tell the user instead. "
        "Claim an issue with claim_issue of agentango when you start on it, and say what you do "
        "with set_focus.",
    ]
    for entry in others[:MAX_AGENTS]:
        lines.append(_agent_line(entry))
        for label, value in (
            ("Issues", ", ".join(f"#{issue}" for issue in entry["issues"])),
            ("Focus", entry["focus"]),
            ("Started with", entry["startedWith"]),
            ("Asked last", entry["task"]),
            ("Files", ", ".join(entry["files"])),
        ):
            if value:
                lines.append(f"  {label}: {_clean(value)}")
    if len(others) > MAX_AGENTS:
        lines.append(f"And {len(others) - MAX_AGENTS} more: call list_agents to see them.")
    lines.append("</agentango-activity>")
    return "\n".join(lines)


def _agent_line(entry):
    branch = f", branch {entry['branch']}" if entry["branch"] else ""
    return f"- {_clean(entry['name'])} ({entry['provider']}): {entry['state']}{branch}"


def _clean(text):
    """One line that cannot close the block."""
    return inside_block(re.sub(r"\s+", " ", str(text)))


def set_focus(*, project_id, agent_id, focus):
    """What the agent says that it does, for its latest conversation. Empty clears it."""
    agent = active_agent(project_id, agent_id, "agent")
    focus = " ".join(focus.split())[:MAX_FOCUS_LENGTH]
    session_id = (
        Session.objects.filter(agent=agent)
        .order_by("-started_at", "id")
        .values_list("id", flat=True)
        .first()
    )
    append_events(
        project_id=project_id,
        agent_id=agent.id,
        session_id=None,
        events=[
            EventInput(
                type="agent.focus_changed",
                occurred_at=timezone.now(),
                payload={
                    "protocolVersion": PROTOCOL_VERSION,
                    "focus": focus,
                    # Not `sessionId`: the stream puts the payload next to the fields of the event.
                    "conversationId": str(session_id) if session_id and focus else None,
                },
            )
        ],
    )
    return focus
