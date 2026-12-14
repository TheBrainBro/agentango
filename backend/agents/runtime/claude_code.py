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
from .questions import SKIPPED_MESSAGE, question
from .tools import tool_call

QUESTION_TOOL = "AskUserQuestion"
STOPPED_MESSAGE = "The user stopped the agent."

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
    "status",
    "task_started",
    "task_progress",
    "task_updated",
    "task_notification",
    "thinking_tokens",
}


class ClaudeCodeProvider(SessionProvider):
    name = "Claude Code"
    changes_approvals_in_turn = True

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.client = None
        self.active_command_id = None

    async def resolve_approval(self, approval_id, resolution):
        self._answer(approval_id, resolution)

    async def resolve_question(self, question_id, reply):
        self._answer(question_id, reply)

    def _answer(self, request_id, answer):
        future = self.pending_answers.get(str(request_id))
        if future and not future.done():
            future.set_result(answer)

    def _release_pending_answers(self):
        for future in self.pending_answers.values():
            if not future.done():
                future.set_result("stopped")

    async def _open(self, resume_id):
        self.client = ClaudeSDKClient(
            options=ClaudeAgentOptions(
                cwd=self.cwd,
                model=self.preferences.model,
                effort=self.preferences.reasoning_effort,
                permission_mode=_permission_mode(self.preferences),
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

    async def _change_preferences(self, preferences):
        previous = self.preferences
        if preferences.reasoning_effort != previous.reasoning_effort:
            # An open process cannot change its effort, so another one continues the conversation.
            await self._reopen(preferences)
            return
        # Not every model has the automatic review: leave it before the model changes, and enter
        # it afterwards.
        asks = preferences.approval_mode == "ask"
        changes_mode = preferences.approval_mode != previous.approval_mode
        if changes_mode and asks:
            await self.client.set_permission_mode(_permission_mode(preferences))
        if preferences.model != previous.model:
            await self.client.set_model(preferences.model)
        if changes_mode and not asks:
            await self.client.set_permission_mode(_permission_mode(preferences))

    async def _reopen(self, preferences):
        session = await Session.objects.aget(id=self.session_id)
        await self._close()
        if self.cancelled:
            return
        self.preferences = preferences
        await self._open_in_time(session.provider_session_id or None)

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
                # A question has its own place in the timeline.
                elif isinstance(block, ToolUseBlock) and block.name != QUESTION_TOOL:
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
            return PermissionResultDeny(message=STOPPED_MESSAGE)
        if tool_name == QUESTION_TOOL:
            return await self._ask_user(input_data)
        approval_id = uuid.uuid4()
        resolution = await self._wait_for_user(
            approval_id,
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
        )
        if resolution == "stopped":
            return PermissionResultDeny(message=STOPPED_MESSAGE)
        if resolution == "approved":
            return PermissionResultAllow()
        return PermissionResultDeny(message="The user rejected this action.")

    async def _ask_user(self, input_data):
        question_id = uuid.uuid4()
        questions = [
            question(
                item.get("question"),
                header=item.get("header"),
                options=item.get("options"),
                multi_select=item.get("multiSelect"),
            )
            for item in input_data["questions"]
        ]
        reply = await self._wait_for_user(
            question_id, self._question_requested(question_id, questions)
        )
        if reply == "stopped":
            return PermissionResultDeny(message=STOPPED_MESSAGE)
        if reply.skipped:
            return PermissionResultDeny(message=SKIPPED_MESSAGE)
        return PermissionResultAllow(updated_input=_question_result(input_data, reply))

    async def _wait_for_user(self, request_id, event):
        """Record the request and return its answer, or "stopped"."""
        future = asyncio.get_running_loop().create_future()
        self.pending_answers[str(request_id)] = future
        try:
            await self._events(event, self._status("waiting_for_approval"))
            answer = await future
        finally:
            # An interrupted CLI abandons the request, and this call is cancelled.
            self.pending_answers.pop(str(request_id), None)
        if answer != "stopped":
            await self._events(self._status_after_answer())
        return answer


def _question_result(input_data, reply):
    """The input of the question tool with its answers, as Claude Code expects it back."""
    questions = input_data["questions"]
    if reply.response:
        return {"questions": questions, "answers": {}, "response": reply.response}
    answers = {
        item["question"]: values if item.get("multiSelect") else values[0]
        for item, values in zip(questions, reply.answers, strict=True)
    }
    return {"questions": questions, "answers": answers}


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


def _permission_mode(preferences):
    return "auto" if preferences.approval_mode == "auto_review" else "default"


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
