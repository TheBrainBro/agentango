import asyncio
import json
import shutil
import uuid
from pathlib import Path

from asgiref.sync import sync_to_async
from django.utils import timezone

from agents.models import Session
from agents.services.event_writer import EventInput, append_events

APPROVAL_METHODS = {
    "item/commandExecution/requestApproval": "command",
    "item/fileChange/requestApproval": "file change",
}


class JsonRpcError(RuntimeError):
    pass


class CodexAppServerProvider:
    def __init__(
        self,
        session_id,
        project_id,
        agent_id,
        cwd,
        executable=None,
        model=None,
        reasoning_effort=None,
        approval_mode="ask",
    ):
        self.session_id = session_id
        self.project_id = project_id
        self.agent_id = agent_id
        self.cwd = self._validated_cwd(cwd)
        self.executable = executable or shutil.which("codex") or "codex"
        self.model = model
        self.reasoning_effort = reasoning_effort
        self.approval_mode = approval_mode
        self.process = None
        self.reader_task = None
        self.pending_requests = {}
        self.pending_approvals = {}
        self.message_buffers = {}
        self.reasoning_buffers = {}
        self.next_request_id = 1
        self.write_lock = asyncio.Lock()
        self.turn_id = None
        self.turn_completed = None
        self.active_command_id = None
        self.closed = False

    @staticmethod
    def _validated_cwd(value):
        path = Path(value).expanduser().resolve(strict=True)
        if not path.is_dir():
            raise ValueError("The configured codebase location is not a directory.")
        return path

    async def start(self, instruction, command_id, resume_id=None):
        try:
            await self._connect()
            await self._request(
                "initialize",
                {
                    "clientInfo": {"name": "Agentango", "title": "Agentango", "version": "0.1"},
                    "capabilities": None,
                },
            )
            await self._notify("initialized")
            method = "thread/resume" if resume_id else "thread/start"
            reviewer = "auto_review" if self.approval_mode == "auto_review" else "user"
            params = (
                {
                    "threadId": resume_id,
                    "cwd": str(self.cwd),
                    "approvalPolicy": "on-request",
                    "approvalsReviewer": reviewer,
                    "model": self.model,
                }
                if resume_id
                else {
                    "cwd": str(self.cwd),
                    "approvalPolicy": "on-request",
                    "approvalsReviewer": reviewer,
                    "model": self.model,
                }
            )
            result = await self._request(method, params)
            thread_id = result["thread"]["id"]
            await sync_to_async(Session.objects.filter(id=self.session_id).update)(
                provider_session_id=thread_id
            )
            await self._events(
                EventInput(
                    type="session.resumed" if resume_id else "session.started",
                    occurred_at=timezone.now(),
                    payload={} if resume_id else {"provider": "Codex"},
                ),
                self._message("user", instruction, command_id),
                self._status("running"),
            )
            await self._report_rate_limits()
            await self._run_turn(thread_id, instruction, command_id)
        except Exception as error:
            await self._fail(error)

    async def send(self, instruction, command_id):
        if self.process is None or self.process.returncode is not None:
            raise RuntimeError("The Codex App Server process is not connected.")
        session = await sync_to_async(Session.objects.get)(id=self.session_id)
        await self._events(
            self._message("user", instruction, command_id),
            self._status("running"),
        )
        try:
            await self._run_turn(session.provider_session_id, instruction, command_id)
        except Exception as error:
            await self._fail(error)

    async def cancel(self):
        if self.process is None or self.process.returncode is not None:
            return
        await self._events(self._status("cancelling"))
        if self.turn_id:
            session = await sync_to_async(Session.objects.get)(id=self.session_id)
            await self._request(
                "turn/interrupt",
                {"threadId": session.provider_session_id, "turnId": self.turn_id},
            )
        await self._events(
            EventInput(type="session.cancelled", occurred_at=timezone.now()),
            self._status("cancelled"),
        )
        await self._close()

    async def resolve_approval(self, approval_id, resolution):
        pending = self.pending_approvals.pop(str(approval_id), None)
        if pending is None:
            return
        request_id, _method = pending
        decision = "accept" if resolution == "approved" else "decline"
        await self._write({"id": request_id, "result": {"decision": decision}})
        await self._events(self._status("running"))

    async def _connect(self):
        self.process = await asyncio.create_subprocess_exec(
            self.executable,
            "app-server",
            "--stdio",
            cwd=self.cwd,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        self.reader_task = asyncio.create_task(self._read_messages())

    async def _run_turn(self, thread_id, instruction, command_id):
        self.active_command_id = command_id
        self.turn_completed = asyncio.get_running_loop().create_future()
        result = await self._request(
            "turn/start",
            {
                "threadId": thread_id,
                "input": [{"type": "text", "text": instruction}],
                "approvalPolicy": "on-request",
                "approvalsReviewer": (
                    "auto_review" if self.approval_mode == "auto_review" else "user"
                ),
                "model": self.model,
                "effort": self.reasoning_effort,
            },
        )
        self.turn_id = result["turn"]["id"]
        turn = await self.turn_completed
        self.turn_id = None
        self.active_command_id = None
        if turn.get("status") == "failed":
            error = turn.get("error") or {}
            raise RuntimeError(error.get("message") or "Codex could not complete the turn.")
        if turn.get("status") == "interrupted":
            return
        await self._events(self._status("waiting_for_input"))
        await self._report_rate_limits()

    async def _read_messages(self):
        try:
            while True:
                line = await self.process.stdout.readline()
                if not line:
                    break
                try:
                    message = json.loads(line)
                except json.JSONDecodeError as error:
                    raise JsonRpcError("Codex App Server returned invalid JSON.") from error
                if "id" in message and ("result" in message or "error" in message):
                    future = self.pending_requests.pop(str(message["id"]), None)
                    if future and not future.done():
                        if "error" in message:
                            future.set_exception(JsonRpcError(_rpc_error_message(message["error"])))
                        else:
                            future.set_result(message.get("result"))
                elif "id" in message and "method" in message:
                    await self._handle_server_request(message)
                elif "method" in message:
                    await self._handle_notification(message["method"], message.get("params") or {})
            if not self.closed:
                error = JsonRpcError("Codex App Server disconnected unexpectedly.")
                for future in self.pending_requests.values():
                    if not future.done():
                        future.set_exception(error)
                if self.turn_completed and not self.turn_completed.done():
                    self.turn_completed.set_exception(error)
        except Exception as error:
            for future in self.pending_requests.values():
                if not future.done():
                    future.set_exception(error)
            if self.turn_completed and not self.turn_completed.done():
                self.turn_completed.set_exception(error)

    async def _handle_server_request(self, message):
        method = message["method"]
        if method not in APPROVAL_METHODS:
            await self._write(
                {
                    "id": message["id"],
                    "error": {"code": -32601, "message": "Method not supported by Agentango."},
                }
            )
            return
        params = message.get("params") or {}
        approval_id = uuid.uuid4()
        self.pending_approvals[str(approval_id)] = (message["id"], method)
        action = APPROVAL_METHODS[method]
        await self._events(
            EventInput(
                type="approval.requested",
                occurred_at=timezone.now(),
                payload={
                    "approvalId": str(approval_id),
                    "title": f"Allow Codex {action}?",
                    "summary": _approval_summary(action, params),
                },
            ),
            self._status("waiting_for_approval"),
        )

    async def _handle_notification(self, method, params):
        if method == "item/agentMessage/delta":
            item_id = str(params.get("itemId", ""))
            self.message_buffers[item_id] = self.message_buffers.get(item_id, "") + str(
                params.get("delta", "")
            )
        elif method == "item/reasoning/summaryTextDelta":
            item_id = str(params.get("itemId", ""))
            self.reasoning_buffers[item_id] = self.reasoning_buffers.get(item_id, "") + str(
                params.get("delta", "")
            )
        elif method == "item/started":
            item = params.get("item") or {}
            summary = _item_activity(item)
            if summary:
                await self._events(
                    EventInput(
                        type="activity.reported",
                        occurred_at=timezone.now(),
                        payload={"summary": summary},
                    )
                )
        elif method == "item/completed":
            item = params.get("item") or {}
            if item.get("type") == "agentMessage":
                item_id = str(item.get("id", ""))
                content = self.message_buffers.pop(item_id, "") or str(item.get("text", ""))
                if content.strip():
                    await self._events(
                        self._message("assistant", content, self.active_command_id)
                    )
            elif item.get("type") == "reasoning":
                summary = self.reasoning_buffers.pop(str(item.get("id", "")), "").strip()
                if summary:
                    await self._events(
                        EventInput(
                            type="activity.reported",
                            occurred_at=timezone.now(),
                            payload={"summary": f"Reasoning summary: {summary[:500]}"},
                        )
                    )
        elif method == "turn/completed":
            turn = params.get("turn") or {}
            if self.turn_completed and not self.turn_completed.done():
                self.turn_completed.set_result(turn)
        elif method == "account/rateLimits/updated":
            await self._emit_rate_limits(params)
        elif method == "error":
            error = params.get("error") or params
            if self.turn_completed and not self.turn_completed.done():
                self.turn_completed.set_exception(JsonRpcError(_rpc_error_message(error)))

    async def _report_rate_limits(self):
        try:
            result = await self._request("account/rateLimits/read", {})
        except JsonRpcError:
            return
        await self._emit_rate_limits(result or {})

    async def _emit_rate_limits(self, payload):
        snapshot = payload.get("rateLimits") or {}
        events = []
        for window_name in ("primary", "secondary"):
            window = snapshot.get(window_name)
            if not window or window.get("usedPercent") is None:
                continue
            used_percent = window["usedPercent"]
            events.append(
                EventInput(
                    type="rate_limit.reported",
                    occurred_at=timezone.now(),
                    payload={
                        "status": "limited" if used_percent >= 100 else "available",
                        "rateLimitType": snapshot.get("limitId") or window_name,
                        "resetsAt": window.get("resetsAt"),
                        "utilization": used_percent / 100,
                    },
                )
            )
        if events:
            await self._events(*events)

    async def _request(self, method, params):
        request_id = self.next_request_id
        self.next_request_id += 1
        future = asyncio.get_running_loop().create_future()
        self.pending_requests[str(request_id)] = future
        await self._write({"id": request_id, "method": method, "params": params})
        return await future

    async def _notify(self, method, params=None):
        message = {"method": method}
        if params is not None:
            message["params"] = params
        await self._write(message)

    async def _write(self, message):
        if self.process is None or self.process.stdin is None:
            raise RuntimeError("The Codex App Server process is not connected.")
        async with self.write_lock:
            self.process.stdin.write((json.dumps(message, separators=(",", ":")) + "\n").encode())
            await self.process.stdin.drain()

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
        await self._close()

    async def _close(self):
        self.closed = True
        if self.process and self.process.returncode is None:
            self.process.terminate()
            try:
                await asyncio.wait_for(self.process.wait(), timeout=2)
            except TimeoutError:
                self.process.kill()
                await self.process.wait()
        if self.reader_task and self.reader_task is not asyncio.current_task():
            self.reader_task.cancel()

    def _message(self, role, content, command_id=None):
        values = {
            "type": "message.created",
            "occurred_at": timezone.now(),
            "payload": {
                "role": role,
                "content": content,
                "commandId": str(command_id) if command_id else "",
            },
        }
        if command_id and role == "user":
            values["command_id"] = str(command_id)
        return EventInput(
            **values,
        )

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


def _approval_summary(action, params):
    detail = params.get("command") or params.get("reason") or params.get("cwd") or ""
    return f"Codex wants to perform a {action}." + (f" {str(detail)[:300]}" if detail else "")


def _rpc_error_message(error):
    if isinstance(error, dict):
        return str(error.get("message") or "Codex App Server request failed.")
    return str(error)


def _item_activity(item):
    item_type = item.get("type")
    if item_type == "commandExecution":
        command = item.get("command") or "command"
        return f"Running command: {str(command)[:180]}"
    if item_type == "fileChange":
        return "Updating files"
    if item_type == "mcpToolCall":
        return f"Calling tool: {item.get('tool', 'MCP tool')}"
    return None
