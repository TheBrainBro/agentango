import asyncio
import json
import logging
import os
import uuid

from asgiref.sync import sync_to_async
from django.utils import timezone

from agents.mcp.connections import SERVER_NAME, Caller, connections
from agents.models import Session, TurnOutcome
from agents.services.activity import agent_instructions
from agents.services.attachments import with_files
from agents.services.brainbro import SERVER_NAME as MEMORY_SERVER
from agents.services.brainbro import memory_instructions
from agents.services.event_writer import EventInput

from .base import SessionProvider, closed_while_working, conversation_gone
from .codex_cli import NOT_INSTALLED, find_codex
from .questions import question
from .tools import content_text, tool_call

logger = logging.getLogger(__name__)

APPROVAL_METHODS = {
    "item/commandExecution/requestApproval": "command",
    "item/fileChange/requestApproval": "file change",
}
# Experimental in Codex. Outside its Plan mode it only asks with the feature
# `default_mode_request_user_input`, which Agentango does not enable.
QUESTION_METHOD = "item/tool/requestUserInput"
# Codex asks for its approval of a call to an MCP tool with an elicitation that says so in `_meta`.
ELICITATION_METHOD = "mcpServer/elicitation/request"
MCP_TOOL_APPROVAL_KIND = "mcp_tool_call"

# Codex reads the token from its environment, so it is not in its arguments or its settings.
TOKEN_VARIABLE = "AGENTANGO_MCP_TOKEN"


# One JSON-RPC message per line, and a diff can be far larger than asyncio's 64 KiB default.
MAX_MESSAGE_BYTES = 32 * 1024 * 1024


class JsonRpcError(RuntimeError):
    pass


class CodexAppServerProvider(SessionProvider):
    name = "Codex"

    def __init__(self, *args, executable=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.executable = executable or find_codex()
        self.process = None
        self.reader_task = None
        # Whether someone reads the answers. Without it, a request would wait for ever.
        self.connected = False
        self.thread_id = None
        self.tools_token = None
        # What the next turn asks for. None keeps what the thread has.
        self.turn_model = self.preferences.model
        self.turn_effort = self.preferences.reasoning_effort
        self.pending_requests = {}
        self.message_buffers = {}
        self.reasoning_buffers = {}
        self.next_request_id = 1
        self.write_lock = asyncio.Lock()
        self.turn_id = None
        self.turn_completed = None
        # What each turn used so far, by its id: Codex reports every request to the model apart.
        self.turn_tokens = {}
        self.active_command_id = None
        # A command that did not end with its turn continues in the background.
        self.running_commands = set()

    @property
    def _approvals_reviewer(self):
        return "auto_review" if self.preferences.approval_mode == "auto_review" else "user"

    async def resolve_approval(self, approval_id, resolution):
        pending = self.pending_answers.pop(str(approval_id), None)
        if pending is None:
            return
        request_id, answer = pending
        await self._write({"id": request_id, "result": answer(resolution == "approved")})
        await self._events(self._status_after_answer())

    async def resolve_question(self, question_id, reply):
        request_id, questions = self.pending_answers.pop(str(question_id), (None, None))
        if request_id is None:
            return
        result = {"answers": _question_answers(questions, reply)}
        await self._write({"id": request_id, "result": result})
        await self._events(self._status_after_answer())

    def _release_pending_answers(self):
        """Codex clears its own requests when the turn is interrupted, and `_run_turn` forgets them
        then. Until that happens they can still be answered, in case the interruption fails."""

    async def _open(self, resume_id):
        if not self.executable:
            raise RuntimeError(NOT_INSTALLED)
        connections.close(self.tools_token)
        self.tools_token = connections.open(Caller(self.project_id, self.agent_id))
        self.process = await asyncio.create_subprocess_exec(
            self.executable,
            "app-server",
            "--stdio",
            cwd=self.cwd,
            env={**os.environ, TOKEN_VARIABLE: self.tools_token},
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            limit=MAX_MESSAGE_BYTES,
        )
        if self.cancelled:
            await self._close()
            return
        self.connected = True
        self.reader_task = asyncio.create_task(self._read_messages())
        await self._request(
            "initialize",
            {
                "clientInfo": {"name": "Agentango", "title": "Agentango", "version": "0.1"},
                "capabilities": None,
            },
        )
        await self._notify("initialized")
        params = {
            "cwd": str(self.cwd),
            "approvalPolicy": "on-request",
            "approvalsReviewer": self._approvals_reviewer,
            "model": self.preferences.model,
            "config": _tools_config(self.memory),
        }
        if (instructions := await self._developer_instructions()) is not None:
            params["developerInstructions"] = instructions
        if resume_id:
            try:
                result = await self._request("thread/resume", {"threadId": resume_id, **params})
            except JsonRpcError as error:
                if "no rollout found" in str(error):
                    raise RuntimeError(conversation_gone(self.name)) from error
                raise
        else:
            result = await self._request("thread/start", params)
        self.thread_id = result["thread"]["id"]
        if resume_id:
            # The thread keeps its last model and effort, which may not be the default ones.
            await self._set_turn_options(self.preferences)
        await sync_to_async(Session.objects.filter(id=self.session_id).update)(
            provider_session_id=self.thread_id
        )

    async def _run_turn(self, instruction, command_id, attachments=()):
        self.active_command_id = command_id
        earlier_commands = set(self.running_commands)
        self.turn_completed = asyncio.get_running_loop().create_future()
        result = await self._request(
            "turn/start",
            {
                "threadId": self.thread_id,
                "input": _input(instruction, attachments),
                "approvalPolicy": "on-request",
                "approvalsReviewer": self._approvals_reviewer,
                "model": self.turn_model,
                "effort": self.turn_effort,
            },
        )
        self.turn_id = result["turn"]["id"]
        if self.stopping:
            # Stopped before the turn had an id to interrupt.
            await self._stop_running_turn()
        try:
            turn = await self.turn_completed
        except Exception:
            # What a failed turn used was spent all the same.
            await self._report_turn_usage(TurnOutcome.FAILED)
            raise
        await self._report_turn_usage(_turn_outcome(turn))
        self.turn_id = None
        self.pending_answers.clear()
        self.active_command_id = None
        if turn.get("status") == "failed":
            error = turn.get("error") or {}
            raise RuntimeError(error.get("message") or "Codex could not complete the turn.")
        interrupted = turn.get("status") == "interrupted"
        if interrupted and self.running_commands - earlier_commands:
            # Codex interrupts the turn and leaves its command running. Closing it ends both.
            await self._close_until_next_message()
        await self._events(self._status("waiting_for_input"))
        if interrupted:
            return
        await self._report_rate_limits()

    async def _developer_instructions(self):
        """What Agentango tells the agent, after the `developer_instructions` of the user.

        Codex takes these in place of the ones of its configuration, so they carry both. If the
        configuration cannot be read, nothing is sent and the user keeps theirs: the
        <agentango-activity> block carries the rules of coordination anyway. The collection of the
        project still goes, as before."""
        ours = agent_instructions(self.memory)
        try:
            result = await self._request(
                "config/read", {"cwd": str(self.cwd), "includeLayers": False}
            )
        except JsonRpcError:
            logger.warning("Could not read the configuration of Codex", exc_info=True)
            return ours if memory_instructions(self.memory) else None
        own = (result.get("config") or {}).get("developer_instructions")
        return "\n\n".join(part for part in (own, ours) if part)

    async def _change_preferences(self, preferences):
        # The reviewer goes with each turn, from the preferences.
        await self._set_turn_options(preferences)

    async def _set_turn_options(self, preferences):
        """A turn without a model or an effort keeps the previous one, so a default needs its
        value."""
        self.turn_model = preferences.model
        self.turn_effort = preferences.reasoning_effort
        if self.turn_model and self.turn_effort:
            return
        result = await self._request("config/read", {"cwd": str(self.cwd), "includeLayers": False})
        config = result["config"]
        models = (await self._request("model/list", {}))["data"]
        if not self.turn_model:
            recommended = next((item["model"] for item in models if item.get("isDefault")), None)
            self.turn_model = config.get("model") or recommended
        if not self.turn_effort:
            model = next((item for item in models if item["model"] == self.turn_model), {})
            supported = {
                option["reasoningEffort"] for option in model.get("supportedReasoningEfforts", [])
            }
            # The one in the settings is for the model in the settings, and another may not have it.
            configured = config.get("model_reasoning_effort")
            usable = configured and (not supported or configured in supported)
            self.turn_effort = configured if usable else model.get("defaultReasoningEffort")

    async def _interrupt(self):
        if self.turn_id and self.process and self.process.returncode is None:
            turn_completed = self.turn_completed
            try:
                await self._request(
                    "turn/interrupt", {"threadId": self.thread_id, "turnId": self.turn_id}
                )
            except JsonRpcError:
                # The turn can end on its own just before, and then there is nothing to interrupt.
                if not turn_completed.done():
                    raise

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
            self._reject_pending(JsonRpcError(closed_while_working(self.name)))
        except Exception as error:
            self._reject_pending(error)
        await self._process_ended()

    def _reject_pending(self, error):
        self.connected = False
        for future in self.pending_requests.values():
            if not future.done():
                future.set_exception(error)
        self.pending_requests.clear()
        if self.turn_completed and not self.turn_completed.done():
            self.turn_completed.set_exception(error)
            # A turn that could not start does not wait for it, and asyncio would log the error.
            self.turn_completed.exception()

    async def _handle_server_request(self, message):
        method = message["method"]
        if method == QUESTION_METHOD:
            await self._ask_user(message["id"], message.get("params") or {})
            return
        params = message.get("params") or {}
        if method == ELICITATION_METHOD and _is_tool_approval(params):
            await self._ask_tool_approval(message["id"], params)
            return
        if method not in APPROVAL_METHODS:
            await self._write(
                {
                    "id": message["id"],
                    "error": {"code": -32601, "message": "Method not supported by Agentango."},
                }
            )
            return
        approval_id = uuid.uuid4()
        self.pending_answers[str(approval_id)] = (message["id"], _decision)
        action = APPROVAL_METHODS[method]
        await self._events(
            EventInput(
                type="approval.requested",
                occurred_at=timezone.now(),
                payload={
                    "approvalId": str(approval_id),
                    "title": f"Allow Codex {action}?",
                    "summary": _approval_summary(action, params),
                    "tool": tool_call(
                        "command" if action == "command" else "edit",
                        detail=params.get("command"),
                        description=params.get("reason"),
                    ),
                },
            ),
            self._status("waiting_for_approval"),
        )

    async def _ask_tool_approval(self, request_id, params):
        """A call to a tool of an MCP server that Codex does not run without asking, such as a
        BrainBro tool that writes."""
        meta = params.get("_meta") or {}
        server = str(params.get("serverName") or "an MCP server")
        name = str(meta.get("tool_name") or "a tool")
        approval_id = uuid.uuid4()
        self.pending_answers[str(approval_id)] = (request_id, _elicitation_action)
        arguments = meta.get("tool_params")
        detail = json.dumps(arguments, ensure_ascii=False) if arguments else ""
        await self._events(
            EventInput(
                type="approval.requested",
                occurred_at=timezone.now(),
                payload={
                    "approvalId": str(approval_id),
                    "title": f"Allow Codex to use {name} of {server}?",
                    "summary": str(params.get("message") or f"Codex wants to use {name}.")[:300],
                    "tool": tool_call(
                        "tool",
                        name=name,
                        detail=detail,
                        description=meta.get("tool_description"),
                    ),
                },
            ),
            self._status("waiting_for_approval"),
        )

    async def _ask_user(self, request_id, params):
        question_id = uuid.uuid4()
        questions = params.get("questions") or []
        if not questions:
            await self._write({"id": request_id, "result": {"answers": {}}})
            return
        self.pending_answers[str(question_id)] = (request_id, questions)
        await self._events(
            self._question_requested(
                question_id,
                [
                    question(
                        item.get("question"),
                        header=item.get("header"),
                        options=item.get("options"),
                        allow_other=item.get("isOther"),
                        secret=item.get("isSecret"),
                    )
                    for item in questions
                ],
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
            if item.get("type") == "commandExecution":
                self.running_commands.add(item.get("id"))
            summary = _item_activity(item)
            if summary:
                await self._events(self._tool_started(item.get("id"), summary, _item_tool(item)))
        elif method == "item/completed":
            item = params.get("item") or {}
            self.running_commands.discard(item.get("id"))
            if item.get("type") == "agentMessage":
                item_id = str(item.get("id", ""))
                content = self.message_buffers.pop(item_id, "") or str(item.get("text", ""))
                if content.strip():
                    await self._events(self._message("assistant", content, self.active_command_id))
            elif item.get("type") == "reasoning":
                streamed = self.reasoning_buffers.pop(str(item.get("id", "")), "")
                # The complete item separates the parts of the summary.
                summary = "\n\n".join(item.get("summary") or []) or streamed
                if summary.strip():
                    await self._events(self._reasoning(summary))
            elif _item_activity(item):
                await self._events(
                    self._tool_completed(
                        item.get("id"), _item_tool(item)["kind"], *_item_result(item)
                    )
                )
        elif method == "turn/completed":
            turn = params.get("turn") or {}
            if self.turn_completed and not self.turn_completed.done():
                self.turn_completed.set_result(turn)
        elif method == "thread/tokenUsage/updated":
            # `total` adds up every request of the thread, and `last` is what the model read and
            # wrote the last time: what its context holds now. The last ones of a turn add up to
            # what the turn used, also after a restart, when `total` can begin again.
            usage = params.get("tokenUsage") or {}
            last = usage.get("last") or {}
            if last and params.get("turnId"):
                _add_tokens(self.turn_tokens.setdefault(params["turnId"], {}), last)
            await self._events(
                self._context(last.get("totalTokens"), usage.get("modelContextWindow"))
            )
        elif method == "account/rateLimits/updated":
            await self._emit_rate_limits(params)
        elif method == "error":
            error = params.get("error") or params
            if params.get("willRetry"):
                await self._events(self._activity(f"Retrying: {_rpc_error_message(error)[:500]}"))
                return
            if self.turn_completed and not self.turn_completed.done():
                self.turn_completed.set_exception(JsonRpcError(_rpc_error_message(error)))

    async def _report_turn_usage(self, outcome):
        tokens = self.turn_tokens.pop(self.turn_id, None)
        # Usage of other turns, like those that the thread had before it resumed, is not this one.
        self.turn_tokens.clear()
        if tokens is None:
            return
        input_tokens = tokens.get("inputTokens")
        cached = tokens.get("cachedInputTokens")
        normalized = {
            # Codex counts the cached input inside the input.
            "input": (
                max(input_tokens - cached, 0)
                if input_tokens is not None and cached is not None
                else input_tokens
            ),
            "output": tokens.get("outputTokens"),
            "cacheRead": cached,
            "cacheWrite": tokens.get("cacheWriteInputTokens"),
            "reasoning": tokens.get("reasoningOutputTokens"),
        }
        # Codex does not report what a turn costs.
        await self._events(self._usage(normalized, None, outcome, {"tokenUsage": tokens}))

    async def _report_rate_limits(self):
        try:
            result = await self._request("account/rateLimits/read", {})
        except (JsonRpcError, ConnectionError):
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
            limit_id = snapshot.get("limitId")
            events.append(
                EventInput(
                    type="rate_limit.reported",
                    occurred_at=timezone.now(),
                    payload={
                        # The same words as Claude Code.
                        "status": "rejected" if used_percent >= 100 else "allowed",
                        # Each window is a limit of its own: they reset at different times.
                        "rateLimitType": f"{limit_id}_{window_name}" if limit_id else window_name,
                        "resetsAt": window.get("resetsAt"),
                        "utilization": used_percent / 100,
                        "windowMinutes": window.get("windowDurationMins"),
                        "limitName": snapshot.get("limitName"),
                    },
                )
            )
        if events:
            await self._events(*events)

    async def _request(self, method, params):
        if not self.connected:
            raise JsonRpcError("The Codex App Server process is not connected.")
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

    def _has_background_work(self):
        return bool(self.running_commands)

    def _process_id(self):
        return self.process.pid if self.process else None

    async def _close(self):
        # First, because the end of this process is expected.
        if self.reader_task and self.reader_task is not asyncio.current_task():
            self.reader_task.cancel()
        self.running_commands.clear()
        connections.close(self.tools_token)
        if self.process and self.process.returncode is None:
            self.process.terminate()
            try:
                await asyncio.wait_for(self.process.wait(), timeout=2)
            except TimeoutError:
                self.process.kill()
                await self.process.wait()
        self._reject_pending(JsonRpcError("The Codex App Server process was closed."))


def _add_tokens(totals, request):
    for name, value in request.items():
        if isinstance(value, int) and not isinstance(value, bool):
            totals[name] = totals.get(name, 0) + value


def _turn_outcome(turn):
    status = turn.get("status")
    if status == "interrupted":
        return TurnOutcome.INTERRUPTED
    return TurnOutcome.FAILED if status == "failed" else TurnOutcome.COMPLETED


def _tools_config(memory=None):
    """The tools of Agentango and the BrainBro of the project, only for this thread. The settings
    of the user do not change.

    BrainBro goes through Agentango, with the same token as the tools: the token of BrainBro
    stays in Agentango."""
    servers = {}
    if connections.url is not None:
        servers[SERVER_NAME] = {
            "url": connections.url,
            "bearer_token_env_var": TOKEN_VARIABLE,
            # They only write in Agentango, and what matters waits for the user there.
            "default_tools_approval_mode": "approve",
        }
        if memory is not None:
            servers[MEMORY_SERVER] = {
                "url": connections.brainbro_url,
                "bearer_token_env_var": TOKEN_VARIABLE,
                # The tools that BrainBro marks as read-only run, and the others wait for the user.
                "default_tools_approval_mode": "writes",
            }
    return {"mcp_servers": servers} if servers else None


def _is_tool_approval(params):
    meta = params.get("_meta")
    return isinstance(meta, dict) and meta.get("codex_approval_kind") == MCP_TOOL_APPROVAL_KIND


def _decision(approved):
    return {"decision": "accept" if approved else "decline"}


def _elicitation_action(approved):
    # Codex takes an accepted form without answers as approved once.
    return {"action": "accept", "content": {}} if approved else {"action": "decline"}


def _question_answers(questions, reply):
    """The answers by the id of their question. Without answers, the user skipped them.

    Codex expects the label of an option, and any other text as a note, like its own interface."""
    if reply.skipped:
        return {}
    answers = reply.answers or [[reply.response]] * len(questions)
    return {
        item["id"]: {"answers": [_question_answer(item, value) for value in values]}
        for item, values in zip(questions, answers, strict=True)
    }


def _question_answer(item, value):
    # The answer comes without surrounding spaces, and Codex needs its label as it wrote it.
    labels = {
        str(option.get("label") or "").strip(): option.get("label")
        for option in item.get("options") or []
    }
    return labels.get(value, f"user_note: {value}")


def _approval_summary(action, params):
    detail = params.get("command") or params.get("reason") or params.get("cwd") or ""
    return f"Codex wants to perform a {action}." + (f" {str(detail)[:300]}" if detail else "")


def _rpc_error_message(error):
    if isinstance(error, dict):
        return str(error.get("message") or "Codex App Server request failed.")
    return str(error)


def _item_tool(item):
    item_type = item.get("type")
    if item_type == "commandExecution":
        return tool_call("command", detail=item.get("command"))
    if item_type == "fileChange":
        return tool_call("edit")
    return tool_call("tool", name=item.get("tool"))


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


def _item_result(item):
    """How a tool call ended, and what came out of it."""
    if item.get("status") == "declined":
        return "rejected", ""
    failed = item.get("status") == "failed"
    if item.get("type") == "commandExecution":
        output = item.get("aggregatedOutput") or ""
        if exit_code := item.get("exitCode"):
            # Claude Code says it like this.
            return "failed", f"Exit code {exit_code}\n{output}"
        return "failed" if failed else "completed", output
    if item.get("type") == "mcpToolCall":
        if error := item.get("error"):
            return "failed", _rpc_error_message(error)
        output = content_text((item.get("result") or {}).get("content"))
        return "failed" if failed else "completed", output
    return "failed" if failed else "completed", ""


def _input(instruction, attachments):
    """The text and then the images, which Codex reads from their files. The text ends with the
    paths of the other files."""
    instruction = with_files(instruction, attachments)
    images = [
        {"type": "localImage", "path": str(attachment.path)}
        for attachment in attachments
        if attachment.is_image
    ]
    text = [{"type": "text", "text": instruction}] if instruction or not images else []
    return [*text, *images]
