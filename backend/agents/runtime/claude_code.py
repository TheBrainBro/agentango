import asyncio
import base64
import logging
import uuid
import warnings

from asgiref.sync import sync_to_async
from claude_agent_sdk import (
    AssistantMessage,
    ClaudeAgentOptions,
    ClaudeSDKClient,
    PermissionResultAllow,
    PermissionResultDeny,
    ProcessError,
    RateLimitEvent,
    ResultError,
    ResultMessage,
    SystemMessage,
    UserMessage,
)
from claude_agent_sdk.types import (
    CanUseToolShadowedWarning,
    TextBlock,
    ThinkingBlock,
    ToolResultBlock,
    ToolUseBlock,
)
from django.utils import timezone

from agents.mcp.claude_code import TOOL_NAMES, TOOL_PREFIX, tools_server
from agents.mcp.connections import SERVER_NAME, Caller, connections
from agents.models import Event, Session, TurnOutcome
from agents.services.activity import agent_instructions
from agents.services.attachments import project_folder, with_files
from agents.services.brainbro import SERVER_NAME as MEMORY_SERVER
from agents.services.brainbro import TOKEN_VARIABLE as MEMORY_TOKEN_VARIABLE
from agents.services.event_writer import EventInput

from .base import SessionProvider, closed_while_working, conversation_gone
from .questions import SKIPPED_MESSAGE, question
from .tools import content_text, tool_call

logger = logging.getLogger(__name__)

# Not asking for the tools of Agentango is intended.
warnings.filterwarnings("ignore", category=CanUseToolShadowedWarning)

QUESTION_TOOL = "AskUserQuestion"
MEMORY_PREFIX = f"mcp__{MEMORY_SERVER}__"
# Claude Code answers in a fraction of a second. The turn does not wait longer for it.
CONTEXT_TIMEOUT_SECONDS = 5
# The longest message that Claude Code can send. The SDK ends the conversation over it, and its own
# limit of 1 MB is less than a large screenshot, which comes twice in the result of reading it.
MAX_MESSAGE_BYTES = 64 * 1024 * 1024
STOPPED_MESSAGE = "The user stopped the agent."
# How Claude Code says that the user stopped the turn.
INTERRUPTED_REASONS = {"aborted_streaming", "aborted_tools"}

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
# They only read. Without asking for each one, the requests do not pile up.
WEB_TOOLS = {"WebFetch", "WebSearch"}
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
# What Claude Code says about itself that matters to the user. The rest are internal notices, and
# new versions add more.
SYSTEM_ACTIVITIES = {
    "api_retry": "The Claude API did not answer. Trying again.",
    "compact_boundary": "Claude Code summarized the conversation to free up context.",
    "permission_denied": "Claude Code did not allow an action.",
}


class ClaudeCodeProvider(SessionProvider):
    name = "Claude Code"
    changes_approvals_in_turn = True

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.client = None
        self.reader_task = None
        self.active_command_id = None
        # The message of the turn that runs, and the future that gets the result of that turn.
        self.prompt_id = None
        self.turn_result = None
        # Claude Code begins a turn by itself when something that it left in the background ends.
        self.own_turn_result = None
        self.own_turn_task = None
        self.background_tasks = []
        # The kind of each tool call without a result, and the calls that the user rejected.
        self.open_calls = {}
        self.rejected_calls = set()
        # What Claude Code says that the conversation has cost so far, in this process.
        self.session_cost = None
        # The tools of BrainBro that only read, once Claude Code says which ones they are.
        self.memory_read_tools = None
        # What Claude Code reaches BrainBro with, through Agentango.
        self.memory_token = None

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
        self.session_cost = None
        self.memory_read_tools = None
        connections.close(self.memory_token)
        self.memory_token = None
        if self.memory is not None and connections.brainbro_url is not None:
            self.memory_token = connections.open(Caller(self.project_id, self.agent_id))
        servers, env = _memory_server(self.memory_token)
        self.client = ClaudeSDKClient(
            options=ClaudeAgentOptions(
                cwd=self.cwd,
                # The files that the user attaches, which the agent reads from their paths.
                add_dirs=[await asyncio.to_thread(_attachments_folder, self.project_id)],
                model=self.preferences.model,
                effort=self.preferences.reasoning_effort,
                permission_mode=_permission_mode(self.preferences),
                can_use_tool=self._can_use_tool,
                resume=resume_id,
                mcp_servers={
                    SERVER_NAME: tools_server(Caller(self.project_id, self.agent_id)),
                    **servers,
                },
                env=env,
                system_prompt=_system_prompt(self.memory),
                # They only write in Agentango, and what matters waits for the user there.
                allowed_tools=TOOL_NAMES,
                # Without it, recent models send their reasoning empty. The option `thinking` of
                # the SDK would also choose how much the model thinks.
                extra_args={"thinking-display": "summarized"},
                max_buffer_size=MAX_MESSAGE_BYTES,
            )
        )
        try:
            await self.client.connect()
        except ResultError as error:
            # Claude Code deletes the old ones.
            if resume_id and "No conversation found" in str(error):
                raise RuntimeError(conversation_gone(self.name)) from error
            raise
        if self.cancelled:
            await self._close()
            return
        self.commands = (await self.client.get_server_info() or {}).get("commands")
        self.reader_task = asyncio.create_task(self._read_messages(self.client))

    async def _run_turn(self, instruction, command_id, attachments=()):
        self.active_command_id = command_id
        self.prompt_id = str(uuid.uuid4())
        self.turn_result = asyncio.get_running_loop().create_future()
        content = await _content(instruction, attachments)
        await self.client.query(_prompt(content, self.prompt_id))
        await self._finish_turn(await self.turn_result)

    async def _run_own_turn(self, result):
        """Give a turn that Claude Code began the place of any other, so messages wait for it."""
        async with self._turn_slot():
            # It can end while a message of the user had the place.
            if result.done():
                return
            self.turn_running = True
            try:
                await self._events(self._status("running"))
                await self._finish_turn(await result)
            except Exception as error:
                await self._fail(error)
            finally:
                self.turn_running = False

    async def _finish_turn(self, result):
        if result is None or self.cancelled:
            return
        if result.is_error and not self.stopping:
            raise RuntimeError(_turn_error(result))
        await self._events(await self._context_usage(), self._status("waiting_for_input"))

    async def _context_usage(self):
        """How full the context is after the turn. Compacting it makes it smaller.

        Not knowing it never makes the turn fail."""
        try:
            async with asyncio.timeout(CONTEXT_TIMEOUT_SECONDS):
                usage = await self.client.get_context_usage()
            # `maxTokens` leaves out the room that Claude Code keeps to compact it.
            return self._context(usage["totalTokens"], usage["maxTokens"], usage["percentage"])
        except Exception:
            logger.warning(
                "Could not read the context usage of session %s", self.session_id, exc_info=True
            )
            return self._context()

    async def _read_messages(self, client):
        """Receive everything, also between turns: what nobody reads would answer the next one."""
        error = None
        try:
            async for message in client.receive_messages():
                await self._receive(message)
        except Exception as raised:
            error = raised
            logger.warning("Claude Code stopped for session %s", self.session_id, exc_info=True)
        # The SDK only says how the process ended, unless a result explained it.
        if error is None or (
            isinstance(error, ProcessError) and not isinstance(error, ResultError)
        ):
            error = RuntimeError(closed_while_working(self.name))
        self._end_turns(error)
        await self._process_ended()

    def _end_turns(self, error):
        for result in (self.turn_result, self.own_turn_result):
            if result is not None and not result.done():
                # Nobody needs the result of a conversation that the user ended.
                if self.cancelled:
                    result.set_result(None)
                    continue
                result.set_exception(error)
                # A turn that could not start does not wait for it, and asyncio would log it.
                result.exception()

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

    def _has_background_work(self):
        return bool(self.background_tasks)

    def _process_id(self):
        # The SDK does not offer it.
        transport = getattr(self.client, "_transport", None)
        return getattr(getattr(transport, "_process", None), "pid", None)

    async def _close(self):
        # First, because the end of this process is expected.
        if self.reader_task is not None:
            self.reader_task.cancel()
        self.background_tasks = []
        self.open_calls.clear()
        self.rejected_calls.clear()
        connections.close(self.memory_token)
        self.memory_token = None
        try:
            if self.client is not None:
                await self.client.disconnect()
        finally:
            self._end_turns(RuntimeError("Claude Code was closed."))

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
                elif isinstance(block, ThinkingBlock) and block.thinking.strip():
                    await self._events(self._reasoning(block.thinking))
                # A question has its own place in the timeline.
                elif isinstance(block, ToolUseBlock) and block.name != QUESTION_TOOL:
                    tool = _tool_call(block.name, block.input)
                    self.open_calls[block.id] = tool["kind"]
                    await self._events(
                        self._tool_started(block.id, _tool_activity(block.name, block.input), tool)
                    )
        elif isinstance(message, UserMessage) and isinstance(message.content, list):
            results = [
                self._tool_result(block)
                for block in message.content
                if isinstance(block, ToolResultBlock) and block.tool_use_id in self.open_calls
            ]
            if results:
                await self._events(*results)
        elif isinstance(message, SystemMessage) and message.subtype:
            if message.subtype == "init":
                self._turn_begins()
            elif message.subtype == "background_tasks_changed":
                self.background_tasks = message.data.get("tasks") or []
            elif message.subtype == "commands_changed":
                # It brings the whole list.
                self.commands = message.data.get("commands", self.commands)
            if message.subtype in SYSTEM_ACTIVITIES:
                await self._events(self._activity(SYSTEM_ACTIVITIES[message.subtype]))
        elif isinstance(message, ResultMessage):
            if message.usage:
                await self._events(await self._turn_usage(message))
            self._turn_ends(message)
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

    async def _turn_usage(self, message):
        """The tokens of the result are those of the turn, but its cost adds up the conversation."""
        usage = message.usage
        total = message.total_cost_usd
        cost = None
        if isinstance(total, int | float) and not isinstance(total, bool) and total >= 0:
            earlier = self.session_cost
            if earlier is None and _counted_before(message):
                # A process that resumes the last conversation of the folder brings its cost back.
                earlier = await sync_to_async(_last_session_cost)(self.session_id)
            # Less than before: the process began again from zero.
            cost = total - earlier if earlier is not None and total >= earlier else total
            self.session_cost = total
        tokens = {
            "input": usage.get("input_tokens"),
            "output": usage.get("output_tokens"),
            "cacheRead": usage.get("cache_read_input_tokens"),
            "cacheWrite": usage.get("cache_creation_input_tokens"),
            "reasoning": (usage.get("output_tokens_details") or {}).get("thinking_tokens"),
        }
        provider_usage = {
            "usage": usage,
            "totalCostUsd": total,
            "modelUsage": message.model_usage,
        }
        return self._usage(tokens, cost, _turn_outcome(message), provider_usage)

    def _tool_result(self, block):
        kind = self.open_calls.pop(block.tool_use_id)
        if block.tool_use_id in self.rejected_calls:
            self.rejected_calls.discard(block.tool_use_id)
            # Its text is the one that Agentango gave to Claude Code.
            return self._tool_completed(block.tool_use_id, kind, "rejected")
        status = "failed" if block.is_error else "completed"
        return self._tool_completed(block.tool_use_id, kind, status, content_text(block.content))

    def _turn_begins(self):
        if any(result and not result.done() for result in (self.turn_result, self.own_turn_result)):
            return
        # What it does now still comes from the last message, so `active_command_id` stays.
        self.own_turn_result = asyncio.get_running_loop().create_future()
        self.own_turn_task = asyncio.create_task(self._run_own_turn(self.own_turn_result))

    def _turn_ends(self, message):
        # A message sent while Claude Code begins a turn can be answered in that turn or in the
        # next one, and the result says which.
        began_alone = (message.origin or {}).get("kind", "human") != "human"
        answers_prompt = self.prompt_id in (message.user_message_uuids or [])
        if self.own_turn_result is not None and not self.own_turn_result.done():
            self.own_turn_result.set_result(message)
        if self.turn_result is not None and not self.turn_result.done():
            # An interrupted turn can forget the messages that it had taken.
            if answers_prompt or not began_alone or self.stopping:
                self.turn_result.set_result(message)

    async def _reads_memory(self, tool_name):
        """Whether it is a tool of BrainBro that only reads, as BrainBro says. The others ask."""
        if self.memory is None or not tool_name.startswith(MEMORY_PREFIX):
            return False
        if self.memory_read_tools is None:
            try:
                async with asyncio.timeout(CONTEXT_TIMEOUT_SECONDS):
                    status = await self.client.get_mcp_status()
            except Exception:
                logger.warning(
                    "Could not read the tools of BrainBro for session %s",
                    self.session_id,
                    exc_info=True,
                )
                return False
            self.memory_read_tools = _read_only_tools(status, MEMORY_SERVER)
        return tool_name.removeprefix(MEMORY_PREFIX) in self.memory_read_tools

    async def _can_use_tool(self, tool_name, input_data, context):
        if self.stopping:
            return PermissionResultDeny(message=STOPPED_MESSAGE)
        if tool_name == QUESTION_TOOL:
            return await self._ask_user(input_data)
        if await self._reads_memory(tool_name):
            return PermissionResultAllow()
        # What the automatic review leaves to the user still waits for them.
        if tool_name in WEB_TOOLS and self.preferences.approval_mode == "ask":
            return PermissionResultAllow()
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
        self.rejected_calls.add(context.tool_use_id)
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


async def _content(instruction, attachments):
    """The text alone, or the images and then the text, as content blocks. The text ends with the
    paths of the other files."""
    instruction = with_files(instruction, attachments)
    images = [attachment for attachment in attachments if attachment.is_image]
    if not images:
        return instruction
    blocks = []
    for attachment in images:
        content = await asyncio.to_thread(attachment.path.read_bytes)
        source = {
            "type": "base64",
            "media_type": attachment.media_type,
            "data": base64.b64encode(content).decode(),
        }
        blocks.append({"type": "image", "source": source})
    return [*blocks, *([{"type": "text", "text": instruction}] if instruction else [])]


def _attachments_folder(project_id):
    """Claude Code needs the folder to exist before it can read from it."""
    folder = project_folder(project_id)
    folder.mkdir(parents=True, exist_ok=True)
    return folder


async def _prompt(content, prompt_id):
    """A message with an id, which its result repeats."""
    yield {
        "type": "user",
        "uuid": prompt_id,
        "message": {"role": "user", "content": content},
        "parent_tool_use_id": None,
    }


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


def _turn_outcome(result):
    if result.terminal_reason in INTERRUPTED_REASONS:
        return TurnOutcome.INTERRUPTED
    return TurnOutcome.FAILED if result.is_error else TurnOutcome.COMPLETED


def _counted_before(result):
    """Whether the counters of the process hold more than this turn: it did not begin from zero.

    Without them, it is safer to take the last cost of the conversation into account."""
    model_usage = result.model_usage
    if not model_usage:
        return True
    output = sum(model.get("outputTokens") or 0 for model in model_usage.values())
    return output > ((result.usage or {}).get("output_tokens") or 0)


def _last_session_cost(session_id):
    """The cost of the conversation in its last turn, as Claude Code said it."""
    event = (
        Event.objects.filter(session_id=session_id, type="usage.reported")
        .order_by("-session_sequence")
        .first()
    )
    if event is None:
        return None
    payload = event.payload
    # Before Agentango reported each turn apart, `estimatedCostUsd` kept the total.
    reported = payload.get("providerUsage") or {}
    total = reported.get("totalCostUsd", payload.get("estimatedCostUsd"))
    return total if isinstance(total, int | float) and not isinstance(total, bool) else None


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
        name=tool_name.removeprefix(TOOL_PREFIX),
        detail=detail,
        description=input_data.get("description"),
    )


def _system_prompt(memory):
    """The default prompt of Claude Code, with how to work with the other agents and the
    collection of the project at the end.

    Without a system prompt, the SDK sends an empty one, which replaces the instructions of Claude
    Code."""
    return {"type": "preset", "preset": "claude_code", "append": agent_instructions(memory)}


def _memory_server(token):
    """BrainBro through Agentango and the environment with the token of this connection, or
    nothing. The token of BrainBro stays in Agentango.

    Claude Code puts the variable in the header itself, so the token is not in its arguments."""
    if token is None:
        return {}, {}
    server = {
        "type": "http",
        "url": connections.brainbro_url,
        "headers": {"Authorization": f"Bearer ${{{MEMORY_TOKEN_VARIABLE}}}"},
    }
    return {MEMORY_SERVER: server}, {MEMORY_TOKEN_VARIABLE: token}


def _read_only_tools(status, server_name):
    for server in (status or {}).get("mcpServers") or []:
        if server.get("name") == server_name:
            return {
                tool["name"]
                for tool in server.get("tools") or []
                if (tool.get("annotations") or {}).get("readOnly") is True
            }
    return set()


def _permission_mode(preferences):
    return "auto" if preferences.approval_mode == "auto_review" else "default"


def _approval_summary(tool_name, input_data):
    safe_keys = ("file_path", "path", "command", "description", "url", "skill")
    detail = next((str(input_data[key]) for key in safe_keys if input_data.get(key)), "")
    return f"Claude Code wants to use {tool_name}." + (f" {detail[:300]}" if detail else "")


def _tool_activity(tool_name, input_data):
    detail_keys = ("command", "file_path", "path", "skill")
    detail = next((input_data[key] for key in detail_keys if input_data.get(key)), "")
    return f"Using {tool_name.removeprefix(TOOL_PREFIX)}" + (
        f": {str(detail)[:180]}" if detail else ""
    )
