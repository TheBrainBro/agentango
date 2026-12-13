import asyncio
import uuid

from asgiref.sync import sync_to_async
from claude_agent_sdk import (
    AssistantMessage,
    ClaudeAgentOptions,
    ClaudeSDKClient,
    PermissionResultAllow,
    PermissionResultDeny,
    RateLimitEvent,
    ResultMessage,
    SystemMessage,
)
from claude_agent_sdk.types import TextBlock, ToolUseBlock
from django.utils import timezone

from agents.models import Session
from agents.services.event_writer import EventInput

from .base import SessionProvider
from .tools import tool_call

TOOL_KINDS = {
    "Bash": "command",
    "Read": "read",
    "Edit": "edit",
    "MultiEdit": "edit",
    "NotebookEdit": "edit",
    "Write": "edit",
    "Glob": "search",
    "Grep": "search",
    "WebFetch": "web",
    "WebSearch": "web",
    "Agent": "agent",
    "Task": "agent",
}
# The only inputs that are shown. The others can be long or hold private data.
DETAIL_KEYS = (
    "command",
    "file_path",
    "notebook_path",
    "pattern",
    "path",
    "url",
    "query",
    "skill",
)
# Internal steps that say nothing to the user. The task ones surround a tool call that is
# already in the timeline, and the interface shows on its own that the agent is thinking.
HIDDEN_SYSTEM_STEPS = {
    "hook_started",
    "hook_response",
    "init",
    "task_started",
    "task_progress",
    "task_updated",
    "task_notification",
    "thinking_tokens",
}


class ClaudeCodeProvider(SessionProvider):
    name = "Claude Code"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.client = None
        self.active_command_id = None

    async def resolve_approval(self, approval_id, resolution):
        future = self.pending_approvals.get(str(approval_id))
        if future and not future.done():
            future.set_result(resolution)

    def _release_approvals(self):
        for future in self.pending_approvals.values():
            if not future.done():
                future.set_result("stopped")

    async def _open(self, resume_id):
        self.client = ClaudeSDKClient(
            options=ClaudeAgentOptions(
                cwd=self.cwd,
                model=self.model,
                effort=self.reasoning_effort,
                permission_mode="auto" if self.approval_mode == "auto_review" else "default",
                can_use_tool=self._can_use_tool,
                resume=resume_id,
            )
        )
        await self.client.connect()
        if self.cancelled:
            await self._close()

    async def _run_turn(self, instruction, command_id):
        self.active_command_id = command_id
        await self.client.query(instruction)
        async for message in self.client.receive_response():
            if self.cancelled:
                return
            await self._receive(message)

    async def _change_model(self, model):
        await self.client.set_model(model)

    async def _interrupt(self):
        if self.client is not None:
            await self.client.interrupt()

    async def _close(self):
        if self.client is not None:
            await self.client.disconnect()

    async def _receive(self, message):
        provider_session_id = getattr(message, "session_id", None)
        if provider_session_id:
            await sync_to_async(Session.objects.filter(id=self.session_id).update)(
                provider_session_id=provider_session_id
            )
        if isinstance(message, AssistantMessage):
            for block in message.content:
                if isinstance(block, TextBlock) and block.text.strip():
                    await self._events(
                        self._message("assistant", block.text, self.active_command_id)
                    )
                elif isinstance(block, ToolUseBlock):
                    await self._events(
                        self._activity(
                            _tool_activity(block.name, block.input),
                            _tool_call(block.name, block.input),
                        )
                    )
        elif isinstance(message, SystemMessage) and message.subtype:
            summary = _system_activity(message.subtype)
            if summary:
                await self._events(self._activity(summary))
        elif isinstance(message, ResultMessage):
            if message.is_error and not self.stopping:
                raise RuntimeError(_turn_error(message))
            events = []
            if message.usage:
                events.append(
                    EventInput(
                        type="usage.reported",
                        occurred_at=timezone.now(),
                        payload={
                            "usage": message.usage,
                            "estimatedCostUsd": message.total_cost_usd,
                        },
                    )
                )
            await self._events(*events, self._status("waiting_for_input"))
        elif isinstance(message, RateLimitEvent):
            info = message.rate_limit_info
            await self._events(
                EventInput(
                    type="rate_limit.reported",
                    occurred_at=timezone.now(),
                    payload={
                        "status": info.status,
                        "rateLimitType": info.rate_limit_type,
                        "resetsAt": info.resets_at,
                        "utilization": info.utilization,
                    },
                )
            )

    async def _can_use_tool(self, tool_name, input_data, _context):
        if self.stopping:
            return PermissionResultDeny(message="The user stopped the agent.")
        approval_id = uuid.uuid4()
        future = asyncio.get_running_loop().create_future()
        self.pending_approvals[str(approval_id)] = future
        try:
            await self._events(
                EventInput(
                    type="approval.requested",
                    occurred_at=timezone.now(),
                    payload={
                        "approvalId": str(approval_id),
                        "title": f"Allow {tool_name}?",
                        "summary": _approval_summary(tool_name, input_data),
                        "tool": _tool_call(tool_name, input_data),
                    },
                ),
                self._status("waiting_for_approval"),
            )
            resolution = await future
        finally:
            # An interrupted CLI abandons the request, and this call is cancelled.
            self.pending_approvals.pop(str(approval_id), None)
        if resolution == "stopped":
            return PermissionResultDeny(message="The user stopped the agent.")
        await self._events(self._status_after_approval())
        if resolution == "approved":
            return PermissionResultAllow()
        return PermissionResultDeny(message="The user rejected this action.")


def _turn_error(result):
    """Say why a turn failed, with the reason Claude Code gives when there is one."""
    if (result.terminal_reason or "").startswith("aborted"):
        return "Claude Code was interrupted before it finished."
    # The CLI mixes its own debugging lines with the reasons it writes for people.
    # The SDK passes them as they come: some versions send one string, or blank lines.
    raw_errors = [result.errors] if isinstance(result.errors, str) else result.errors or []
    errors = [str(error).strip() for error in raw_errors]
    errors = [error for error in errors if error and not error.startswith("[ede_diagnostic]")]
    if errors:
        return "\n".join(errors)
    if result.result and result.result.strip():
        return result.result.strip()
    if result.api_error_status:
        return f"The Claude API returned an error (HTTP {result.api_error_status})."
    return "Claude Code stopped before finishing, and did not say why."


def _tool_call(tool_name, input_data):
    detail = next((input_data[key] for key in DETAIL_KEYS if input_data.get(key)), "")
    if tool_name in ("Glob", "Grep") and input_data.get("pattern") and input_data.get("path"):
        # The folder is often the reason why a search needs an approval.
        detail = f"{input_data['pattern']} in {input_data['path']}"
    return tool_call(
        TOOL_KINDS.get(tool_name, "tool"),
        name=tool_name,
        detail=detail,
        description=input_data.get("description"),
    )


def _approval_summary(tool_name, input_data):
    safe_keys = ("file_path", "path", "command", "description", "url", "skill")
    detail = next((str(input_data[key]) for key in safe_keys if input_data.get(key)), "")
    return f"Claude Code wants to use {tool_name}." + (f" {detail[:300]}" if detail else "")


def _tool_activity(tool_name, input_data):
    detail_keys = ("command", "file_path", "path", "skill")
    detail = next((input_data[key] for key in detail_keys if input_data.get(key)), "")
    return f"Using {tool_name}" + (f": {str(detail)[:180]}" if detail else "")


def _system_activity(subtype):
    normalized = str(subtype).lower()
    return None if normalized in HIDDEN_SYSTEM_STEPS else normalized.replace("_", " ").capitalize()
