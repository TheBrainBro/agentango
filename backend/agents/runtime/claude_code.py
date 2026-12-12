import asyncio
import uuid
from pathlib import Path

from asgiref.sync import sync_to_async
from django.utils import timezone

from agents.models import Session
from agents.services.event_writer import EventInput, append_events


class ClaudeCodeProvider:
    def __init__(
        self,
        session_id,
        project_id,
        agent_id,
        cwd,
        model=None,
        reasoning_effort=None,
        approval_mode="ask",
    ):
        self.session_id = session_id
        self.project_id = project_id
        self.agent_id = agent_id
        self.cwd = self._validated_cwd(cwd)
        self.model = model
        self.reasoning_effort = reasoning_effort
        self.approval_mode = approval_mode
        self.client = None
        self.pending_approvals = {}

    @staticmethod
    def _validated_cwd(value):
        path = Path(value).expanduser().resolve(strict=True)
        if not path.is_dir():
            raise ValueError("The configured codebase location is not a directory.")
        return path

    async def start(self, instruction, command_id, resume_id=None):
        from claude_agent_sdk import ClaudeAgentOptions, ClaudeSDKClient

        options = ClaudeAgentOptions(
            cwd=self.cwd,
            model=self.model,
            effort=self.reasoning_effort,
            permission_mode="auto" if self.approval_mode == "auto_review" else "default",
            can_use_tool=self._can_use_tool,
            resume=resume_id,
        )
        self.client = ClaudeSDKClient(options=options)
        try:
            await self.client.connect()
            await self._events(
                EventInput(
                    type="session.resumed" if resume_id else "session.started",
                    occurred_at=timezone.now(),
                    payload={} if resume_id else {"provider": "Claude Code"},
                ),
                EventInput(
                    type="message.created",
                    occurred_at=timezone.now(),
                    command_id=str(command_id),
                    payload={
                        "role": "user",
                        "content": instruction,
                        "commandId": str(command_id),
                    },
                ),
                self._status("running"),
            )
            await self.client.query(instruction)
            await self._receive()
        except Exception as error:
            await self._fail(error)

    async def send(self, instruction, command_id):
        if self.client is None:
            raise RuntimeError("The Claude Code process is not connected.")
        await self._events(
            EventInput(
                type="message.created",
                occurred_at=timezone.now(),
                command_id=str(command_id),
                payload={
                    "role": "user",
                    "content": instruction,
                    "commandId": str(command_id),
                },
            ),
            self._status("running"),
        )
        await self.client.query(instruction)
        await self._receive()

    async def cancel(self):
        if self.client is None:
            return
        await self._events(self._status("cancelling"))
        await self.client.interrupt()
        await self._events(
            EventInput(type="session.cancelled", occurred_at=timezone.now()),
            self._status("cancelled"),
        )
        await self.client.disconnect()

    async def resolve_approval(self, approval_id, resolution):
        future = self.pending_approvals.get(str(approval_id))
        if future and not future.done():
            future.set_result(resolution)

    async def _receive(self):
        from claude_agent_sdk import AssistantMessage, RateLimitEvent, ResultMessage, SystemMessage
        from claude_agent_sdk.types import TextBlock, ThinkingBlock, ToolUseBlock

        async for message in self.client.receive_response():
            provider_session_id = getattr(message, "session_id", None)
            if provider_session_id:
                await sync_to_async(Session.objects.filter(id=self.session_id).update)(
                    provider_session_id=provider_session_id
                )
            if isinstance(message, AssistantMessage):
                for block in message.content:
                    if isinstance(block, TextBlock) and block.text.strip():
                        await self._events(
                            EventInput(
                                type="message.created",
                                occurred_at=timezone.now(),
                                payload={
                                    "role": "assistant",
                                    "content": block.text,
                                    "commandId": "",
                                },
                            )
                        )
                    elif isinstance(block, ToolUseBlock):
                        await self._events(
                            EventInput(
                                type="activity.reported",
                                occurred_at=timezone.now(),
                                payload={
                                    "summary": _tool_activity(block.name, block.input),
                                },
                            )
                        )
                    elif isinstance(block, ThinkingBlock):
                        await self._events(
                            EventInput(
                                type="activity.reported",
                                occurred_at=timezone.now(),
                                payload={"summary": "Reasoning about the next step"},
                            )
                        )
            elif isinstance(message, SystemMessage) and message.subtype:
                summary = _system_activity(message.subtype)
                if summary:
                    await self._events(
                        EventInput(
                            type="activity.reported",
                            occurred_at=timezone.now(),
                            payload={"summary": summary},
                        )
                    )
            elif isinstance(message, ResultMessage):
                if message.is_error:
                    raise RuntimeError(message.result or "Claude Code could not complete the turn.")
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
                events.append(self._status("waiting_for_input"))
                await self._events(*events)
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
        from claude_agent_sdk import PermissionResultAllow, PermissionResultDeny

        approval_id = uuid.uuid4()
        future = asyncio.get_running_loop().create_future()
        self.pending_approvals[str(approval_id)] = future
        await self._events(
            EventInput(
                type="approval.requested",
                occurred_at=timezone.now(),
                payload={
                    "approvalId": str(approval_id),
                    "title": f"Allow {tool_name}?",
                    "summary": _approval_summary(tool_name, input_data),
                },
            ),
            self._status("waiting_for_approval"),
        )
        resolution = await future
        self.pending_approvals.pop(str(approval_id), None)
        await self._events(self._status("running"))
        if resolution == "approved":
            return PermissionResultAllow()
        return PermissionResultDeny(message="The user rejected this action.")

    async def _fail(self, error):
        await self._events(
            EventInput(
                type="session.failed",
                occurred_at=timezone.now(),
                payload={
                    "code": "provider_failure",
                    "message": str(error),
                    "recoverable": True,
                },
            ),
            self._status("failed"),
        )
        if self.client is not None:
            await self.client.disconnect()

    def _status(self, status):
        return EventInput(
            type="session.status_changed",
            occurred_at=timezone.now(),
            payload={"status": status},
        )

    async def _events(self, *events):
        await sync_to_async(append_events)(
            project_id=self.project_id,
            agent_id=self.agent_id,
            session_id=self.session_id,
            events=list(events),
        )


def _approval_summary(tool_name, input_data):
    safe_keys = ("file_path", "path", "command", "description", "url")
    detail = next((str(input_data[key]) for key in safe_keys if input_data.get(key)), "")
    return f"Claude Code wants to use {tool_name}." + (f" {detail[:300]}" if detail else "")


def _tool_activity(tool_name, input_data):
    detail = input_data.get("command") or input_data.get("file_path") or input_data.get("path")
    return f"Using {tool_name}" + (f": {str(detail)[:180]}" if detail else "")


def _system_activity(subtype):
    hidden = {"hook_started", "hook_response", "init"}
    normalized = str(subtype).lower()
    return None if normalized in hidden else normalized.replace("_", " ").capitalize()
