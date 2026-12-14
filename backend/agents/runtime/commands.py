"""The commands and skills of Claude Code for the folder of an agent, from Claude Code itself."""

import asyncio
import logging
from html import unescape

from claude_agent_sdk import ClaudeAgentOptions, ClaudeSDKClient
from django.core.exceptions import ValidationError

from agents.models import Agent, Session
from agents.models.session import TERMINAL_RUNTIME_STATUSES
from agents.services.workspace import resolve_codebase

from .supervisor import supervisor

logger = logging.getLogger(__name__)

COMMANDS_TIMEOUT_SECONDS = 15

HIDDEN_COMMANDS = {
    # The composer has its own controls for them, and would show something else.
    "model",
    "effort",
    # Only for the terminal of Claude Code.
    "color",
    "focus",
    "rename",
    # Internal, or left from older versions.
    "agents",
    "extra-usage",
    "heapdump",
    "workflow-launch-exec",
}


def agent_commands(*, project_id, agent_id):
    """What the user can write after `/`. Only Claude Code has a list."""
    agent = Agent.objects.select_related("repository").get(id=agent_id, project_id=project_id)
    if agent.provider.lower() != "claude code":
        return []
    sessions = Session.objects.for_project(project_id).filter(agent_id=agent_id)
    session = sessions.exclude(status__in=TERMINAL_RUNTIME_STATUSES).first()
    provider = supervisor.get(session.id) if session else None
    if provider is not None and provider.commands is not None and not provider.asleep:
        # It also knows the skills that it found while it worked.
        return parse_commands(provider.commands)
    try:
        # An agent without its worktree yet will have the same commands as its codebase.
        folder = resolve_codebase(
            agent.working_folder or (agent.repository.local_path if agent.repository else "")
        )
    except ValueError as error:
        raise ValidationError({"commands": str(error)}) from error
    try:
        return parse_commands(asyncio.run(_load_commands(folder)))
    except Exception as error:
        logger.warning("Could not read the commands of Claude Code in %s", folder, exc_info=True)
        raise ValidationError({"commands": "Claude Code did not give its commands."}) from error


async def _load_commands(folder):
    """Start Claude Code without any message, which costs no usage and saves no conversation."""
    options = ClaudeAgentOptions(
        cwd=folder,
        # Reading a list must not run the hooks or the MCP servers of the user.
        settings='{"disableAllHooks": true}',
        extra_args={"strict-mcp-config": None},
    )
    async with asyncio.timeout(COMMANDS_TIMEOUT_SECONDS):
        async with ClaudeSDKClient(options=options) as client:
            return (await client.get_server_info())["commands"]


def parse_commands(items):
    return [
        {
            "name": item["name"],
            # The long one is written for the model. Claude Code escapes both as HTML.
            "description": unescape(item.get("menuDescription") or item.get("description") or ""),
            "argumentHint": item.get("argumentHint") or "",
            "aliases": item.get("aliases") or [],
        }
        for item in items
        if item["name"] not in HIDDEN_COMMANDS and not item["name"].startswith("__")
    ]
