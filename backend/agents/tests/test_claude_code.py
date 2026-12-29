import asyncio
import sys
import tempfile
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from asgiref.sync import async_to_sync, sync_to_async
from claude_agent_sdk import AssistantMessage, PermissionResultAllow, ResultMessage
from claude_agent_sdk._internal.transport.subprocess_cli import SubprocessCLITransport
from claude_agent_sdk.types import TextBlock
from django.test import SimpleTestCase, TransactionTestCase
from django.utils import timezone

from agents.models import (
    Agent,
    Approval,
    ApprovalStatus,
    Event,
    Project,
    Repository,
    RuntimeStatus,
    Session,
    TurnUsage,
)
from agents.runtime.claude_code import ClaudeCodeProvider, _turn_error
from agents.runtime.preferences import Preferences

OPUS = Preferences(model="opus")
AUTO_REVIEW = Preferences(approval_mode="auto_review")


def result(*, is_error=False, **fields):
    return ResultMessage(
        subtype="error_during_execution" if is_error else "success",
        duration_ms=1,
        duration_api_ms=1,
        is_error=is_error,
        num_turns=1,
        session_id="claude-session",
        **fields,
    )


def turn_result(*, output, total_cost, process_output, thinking=None):
    """A result like those of Claude Code: `usage` is the turn, and the rest the whole process."""
    usage = {
        "input_tokens": 10,
        "output_tokens": output,
        "cache_read_input_tokens": 100,
        "cache_creation_input_tokens": 5,
    }
    if thinking is not None:
        usage["output_tokens_details"] = {"thinking_tokens": thinking}
    return {
        "usage": usage,
        "total_cost_usd": total_cost,
        "model_usage": {"claude-opus": {"outputTokens": process_output, "costUSD": total_cost}},
    }


class FakeClaudeClient:
    """Stands in for the SDK client. Like the CLI, an interrupt ends the turn with an error."""

    # What the result of each turn has, in order, for every client. Each test sets its own.
    planned_results = []

    def __init__(self, options=None):
        self.options = options
        self.prompts = []
        self.interrupted = asyncio.Event()
        # Ends the turn that waits without an interruption.
        self.waiting_ends = asyncio.Event()
        self.disconnected = False
        self.models = []
        self.changes = []
        self.messages = asyncio.Queue()
        # What `get_context_usage` answers: a response, or an error that it raises.
        self.context_usage = {"totalTokens": 50_000, "maxTokens": 200_000, "percentage": 25}

    async def connect(self):
        pass

    async def get_server_info(self):
        return {"commands": [{"name": "context", "description": "Show the context"}]}

    async def query(self, messages):
        async for message in messages:
            prompt = message["message"]["content"]
            if prompt == "lose connection":
                raise ConnectionError("The CLI exited.")
            self.prompts.append(prompt)
            self.messages.put_nowait(prompt)

    async def receive_messages(self):
        """The reply to each prompt, and what `messages` gets: more messages, or an error that ends
        the process."""
        while True:
            message = await self.messages.get()
            if isinstance(message, Exception):
                raise message
            if not isinstance(message, str):
                yield message
                continue
            async for reply in self.receive_response():
                yield reply

    async def receive_response(self):
        prompt = self.prompts[-1]
        # What the other agents do can come before the instruction.
        if prompt.rsplit("\n\n", 1)[-1] == "wait":
            await self.waiting_ends.wait()
            if self.interrupted.is_set():
                yield result(is_error=True)
                return
        yield AssistantMessage(content=[TextBlock(text=f"Done: {prompt}")], model="mock")
        planned = FakeClaudeClient.planned_results
        yield result(**(planned.pop(0) if planned else {}))

    async def get_context_usage(self):
        if isinstance(self.context_usage, Exception):
            raise self.context_usage
        if self.context_usage == "never":
            await asyncio.Event().wait()
        return self.context_usage

    async def set_model(self, model):
        self.models.append(model)
        self.changes.append(model)

    async def set_permission_mode(self, mode):
        self.changes.append(mode)

    async def interrupt(self):
        self.interrupted.set()
        self.waiting_ends.set()
        await asyncio.sleep(0.05)

    async def disconnect(self):
        self.disconnected = True


class TurnErrorTests(SimpleTestCase):
    def test_gives_the_reason_of_the_provider(self):
        cases = [
            ({"errors": ["[ede_diagnostic] internal", "Not signed in."]}, "Not signed in."),
            ({"errors": "Not signed in."}, "Not signed in."),
            ({"result": "API Error: overloaded"}, "API Error: overloaded"),
            ({"errors": [" "], "result": "API Error: overloaded"}, "API Error: overloaded"),
            ({"api_error_status": 529}, "The Claude API returned an error (HTTP 529)."),
            (
                {"terminal_reason": "aborted_tools", "errors": ["Request was aborted."]},
                "Claude Code was interrupted before it finished.",
            ),
            (
                {"errors": ["[ede_diagnostic] internal"]},
                "Claude Code stopped before finishing, and did not say why.",
            ),
        ]
        for fields, expected in cases:
            with self.subTest(fields=fields):
                self.assertEqual(_turn_error(result(is_error=True, **fields)), expected)


class ClaudeCodeProviderTests(TransactionTestCase):
    def setUp(self):
        project = Project.objects.create(name="Claude test", slug="claude-test")
        repository = Repository.objects.create(
            project=project, name="agentango", local_path=str(Path(__file__).parents[3])
        )
        agent = Agent.objects.create(
            project=project, repository=repository, name="Claude agent", provider="Claude Code"
        )
        self.session = Session.objects.create(
            project=project,
            agent=agent,
            provider="Claude Code",
            status=RuntimeStatus.STARTING,
            started_at=timezone.now(),
        )
        FakeClaudeClient.planned_results = []
        client = patch("agents.runtime.claude_code.ClaudeSDKClient", FakeClaudeClient)
        client.start()
        self.addCleanup(client.stop)
        self.provider = ClaudeCodeProvider(
            self.session.id, project.id, agent.id, repository.local_path
        )

    def event_types(self):
        return list(
            Event.objects.filter(session=self.session)
            .order_by("session_sequence")
            .values_list("type", flat=True)
        )

    async def wait_for_status(self, status):
        for _ in range(200):
            if await sync_to_async(
                Session.objects.filter(id=self.session.id, status=status).exists
            )() and (status != RuntimeStatus.RUNNING or self.provider.turn_running):
                # The status comes a moment before the turn.
                return
            await asyncio.sleep(0.01)
        self.fail(f"The session never reached {status}.")

    def test_reads_a_message_as_long_as_a_large_image(self):
        """With the reader of the SDK, which has a limit of 1 MB unless the options change it."""
        length = 12 * 1024 * 1024
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        cli = Path(folder.name) / "claude"
        cli.write_text(
            f"#!{sys.executable}\n"
            "import json\n"
            f"print(json.dumps({{'type': 'user', 'image': 'a' * {length}}}))\n"
        )
        cli.chmod(0o755)

        async def scenario():
            await self.provider.start("first", "command-1")
            options = replace(self.provider.client.options, cli_path=cli)
            transport = SubprocessCLITransport(prompt="", options=options)
            await transport.connect()
            try:
                return [message async for message in transport.read_messages()]
            finally:
                await transport.close()

        messages = async_to_sync(scenario)()

        self.assertEqual([len(message["image"]) for message in messages], [length])

    def test_completes_a_turn_and_accepts_a_follow_up(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            await self.provider.send("second", "command-2", Preferences())

        async_to_sync(scenario)()

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)
        replies = Event.objects.filter(session=self.session, payload__role="assistant")
        self.assertEqual(
            [event.payload["content"] for event in replies.order_by("session_sequence")],
            ["Done: first", "Done: second"],
        )

    def context_readings(self):
        return [
            event.payload
            for event in Event.objects.filter(
                session=self.session, type="context.reported"
            ).order_by("session_sequence")
        ]

    def run_turns_with_context_usage(self, *readings):
        """Run a turn for each response of `get_context_usage`, after the first one.

        Return the reading that the session keeps after each of them."""
        kept = []

        async def scenario():
            await self.provider.start("first", "command-first")
            for index, context_usage in enumerate(readings):
                self.provider.client.context_usage = context_usage
                await self.provider.send("next", f"command-{index}", Preferences())
                session = await Session.objects.aget(id=self.session.id)
                kept.append((session.status, session.context_usage))

        async_to_sync(scenario)()
        return kept

    def test_reports_how_full_the_context_is_after_each_turn(self):
        [(status, kept)] = self.run_turns_with_context_usage(
            {"totalTokens": 30_000, "maxTokens": 200_000, "percentage": 15, "model": "opus"}
        )

        reading = {"usedTokens": 30_000, "maxTokens": 200_000, "percentage": 15.0}
        self.assertEqual(kept, reading)
        self.assertEqual(
            self.context_readings(),
            [{"usedTokens": 50_000, "maxTokens": 200_000, "percentage": 25.0}, reading],
        )
        # The reading comes before the agent waits for the user.
        self.assertEqual(self.event_types()[-2:], ["context.reported", "session.status_changed"])

    def test_a_context_that_cannot_be_read_is_unknown_and_the_turn_ends_well(self):
        kept = self.run_turns_with_context_usage(
            RuntimeError("Control request timeout: get_context_usage"),
            {"percentage": 10},
            {"totalTokens": "many", "maxTokens": 0, "percentage": 10},
            {"totalTokens": 10, "maxTokens": 100, "percentage": float("nan")},
        )

        unknown = {"usedTokens": None, "maxTokens": None, "percentage": None}
        self.assertEqual(kept, [(RuntimeStatus.WAITING_FOR_INPUT, unknown)] * 4)
        self.assertEqual(self.context_readings()[1:], [unknown] * 4)

    def test_does_not_wait_long_for_the_context(self):
        with patch("agents.runtime.claude_code.CONTEXT_TIMEOUT_SECONDS", 0.05):
            [(status, kept)] = self.run_turns_with_context_usage("never")

        self.assertEqual(status, RuntimeStatus.WAITING_FOR_INPUT)
        self.assertIsNone(kept["percentage"])

    def usage_reports(self):
        return [
            event.payload
            for event in Event.objects.filter(session=self.session, type="usage.reported").order_by(
                "session_sequence"
            )
        ]

    def test_reports_the_tokens_and_the_own_cost_of_each_turn(self):
        FakeClaudeClient.planned_results = [
            turn_result(output=20, total_cost=0.5, process_output=20, thinking=7),
            turn_result(output=30, total_cost=0.8, process_output=50),
        ]

        async def scenario():
            await self.provider.start("first", "command-1")
            await self.provider.send("second", "command-2", Preferences())

        async_to_sync(scenario)()

        first, second = self.usage_reports()
        self.assertEqual(
            first["tokens"],
            {"input": 10, "output": 20, "cacheRead": 100, "cacheWrite": 5, "reasoning": 7},
        )
        self.assertEqual(first["estimatedTurnCostUsd"], 0.5)
        self.assertEqual(first["outcome"], "completed")
        self.assertEqual(first["providerUsage"]["totalCostUsd"], 0.5)
        # Claude Code adds up the cost of the conversation.
        self.assertAlmostEqual(second["estimatedTurnCostUsd"], 0.3)
        self.assertIsNone(second["tokens"]["reasoning"])
        rows = TurnUsage.objects.filter(session=self.session).order_by("occurred_at")
        self.assertEqual([row.output_tokens for row in rows], [20, 30])
        self.assertEqual(rows[0].provider, "Claude Code")

    def test_a_new_process_that_begins_from_zero_counts_its_whole_cost(self):
        FakeClaudeClient.planned_results = [
            turn_result(output=20, total_cost=0.5, process_output=20),
            # The counters of the new process only hold this turn.
            turn_result(output=30, total_cost=0.2, process_output=30),
        ]

        self.run_in_two_processes()

        self.assertEqual([r["estimatedTurnCostUsd"] for r in self.usage_reports()], [0.5, 0.2])

    def test_a_new_process_that_brings_the_cost_back_counts_only_what_it_adds(self):
        FakeClaudeClient.planned_results = [
            turn_result(output=20, total_cost=0.5, process_output=20),
            # Claude Code resumed the last conversation of the folder with its counters.
            turn_result(output=30, total_cost=0.9, process_output=50),
        ]

        self.run_in_two_processes()

        second = self.usage_reports()[1]["estimatedTurnCostUsd"]
        self.assertAlmostEqual(second, 0.4)

    def run_in_two_processes(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            # Another effort opens a new process.
            await self.provider.send("second", "command-2", Preferences("opus", "high"))

        async_to_sync(scenario)()

    def test_a_cost_or_a_count_that_is_not_reported_stays_unknown(self):
        FakeClaudeClient.planned_results = [
            {"usage": {"output_tokens": 4, "input_tokens": "many"}, "total_cost_usd": None},
            {"usage": {"output_tokens": 4}, "total_cost_usd": -1, "is_error": True},
        ]

        async def scenario():
            await self.provider.start("first", "command-1")
            await self.provider.send("second", "command-2", Preferences())

        async_to_sync(scenario)()

        first, second = self.usage_reports()
        self.assertEqual(
            first["tokens"],
            {"input": None, "output": 4, "cacheRead": None, "cacheWrite": None, "reasoning": None},
        )
        self.assertIsNone(first["estimatedTurnCostUsd"])
        self.assertIsNone(second["estimatedTurnCostUsd"])
        self.assertEqual(second["outcome"], "failed")

    def test_changes_the_model_only_when_another_one_is_chosen(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            await self.provider.send("second", "command-2", OPUS)
            await self.provider.send("third", "command-3", OPUS)
            await self.provider.send("fourth", "command-4", Preferences())

        async_to_sync(scenario)()

        self.assertEqual(self.provider.client.models, ["opus", None])

    def test_never_has_the_automatic_review_with_a_model_that_may_not_support_it(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            reviewed = Preferences(model="opus", approval_mode="auto_review")
            await self.provider.send("second", "command-2", reviewed)
            await self.provider.send("third", "command-3", Preferences(model="old-haiku"))

        async_to_sync(scenario)()

        self.assertEqual(self.provider.client.changes, ["opus", "auto", "default", "old-haiku"])

    def change_during_a_turn(self, *choices, then=None):
        """Choose preferences while a turn runs, and return what the client was asked to change.

        `then` are the preferences of another message, sent after that turn."""

        async def scenario():
            task = asyncio.create_task(self.provider.start("wait", "command-1"))
            await self.wait_for_status(RuntimeStatus.RUNNING)
            while not self.provider.turn_running:
                await asyncio.sleep(0.01)
            for preferences in choices:
                await self.provider.choose_preferences(preferences)
            changes = list(self.provider.client.changes)
            await self.provider.stop()
            await task
            if then:
                await self.provider.send("second", "command-2", then)
            return changes

        return async_to_sync(scenario)()

    def summaries(self):
        events = Event.objects.filter(session=self.session, type="activity.reported")
        return [event.payload["summary"] for event in events.order_by("session_sequence")]

    def test_changes_the_approvals_during_a_turn_in_both_directions(self):
        changes = self.change_during_a_turn(AUTO_REVIEW, AUTO_REVIEW, Preferences())

        self.assertEqual(changes, ["auto", "default"])

    def test_the_approvals_chosen_last_win_when_they_change_at_the_same_time(self):
        set_mode = FakeClaudeClient.set_permission_mode

        async def slow(client, mode):
            await asyncio.sleep(0.02)
            await set_mode(client, mode)

        async def scenario():
            task = asyncio.create_task(self.provider.start("wait", "command-1"))
            await self.wait_for_status(RuntimeStatus.RUNNING)
            while not self.provider.turn_running:
                await asyncio.sleep(0.01)
            first = asyncio.create_task(self.provider.choose_preferences(AUTO_REVIEW))
            await asyncio.sleep(0.01)
            await self.provider.choose_preferences(Preferences())
            await first
            await self.provider.stop()
            await task

        with patch.object(FakeClaudeClient, "set_permission_mode", slow):
            async_to_sync(scenario)()

        self.assertEqual(self.provider.client.changes, ["auto", "default"])
        self.assertEqual(self.provider.preferences.approval_mode, "ask")
        # The first change was replaced, so it is not waiting for anything.
        self.assertEqual(self.summaries(), ["You stopped the agent."])

    def web_requests(self, preferences):
        """The approvals that a search, a page and a command ask for."""

        async def receive_response(_client):
            for tool, tool_input in (
                ("WebSearch", {"query": "rcs"}),
                ("WebFetch", {"url": "https://example.com"}),
                ("Bash", {"command": "ls"}),
            ):
                answer = await self.provider._can_use_tool(tool, tool_input, None)
                self.assertIsInstance(answer, PermissionResultAllow)
            yield result()

        async def scenario():
            task = asyncio.create_task(self.provider.start("first", "command-1"))
            while not task.done():
                async for approval in Approval.objects.filter(
                    session=self.session, status=ApprovalStatus.PENDING
                ):
                    await self.provider.resolve_approval(approval.id, "approved")
                await asyncio.sleep(0.01)
            await task

        self.provider.preferences = preferences
        with patch.object(FakeClaudeClient, "receive_response", receive_response):
            async_to_sync(scenario)()
        requested = Event.objects.filter(session=self.session, type="approval.requested")
        return [event.payload["title"] for event in requested.order_by("session_sequence")]

    def test_reads_the_web_without_asking_but_asks_for_a_command(self):
        self.assertEqual(self.web_requests(Preferences()), ["Allow Bash?"])

    def test_what_the_automatic_review_leaves_to_the_user_still_asks(self):
        self.assertEqual(
            self.web_requests(AUTO_REVIEW),
            ["Allow WebSearch?", "Allow WebFetch?", "Allow Bash?"],
        )

    def test_a_pending_approval_still_waits_when_the_automatic_review_is_chosen(self):
        answers = []

        async def receive_response(_client):
            answers.append(await self.provider._can_use_tool("Bash", {"command": "ls"}, None))
            yield result()

        async def scenario():
            task = asyncio.create_task(self.provider.start("first", "command-1"))
            await self.wait_for_status(RuntimeStatus.WAITING_FOR_APPROVAL)
            await self.provider.choose_preferences(AUTO_REVIEW)
            self.assertEqual(self.provider.client.changes, ["auto"])
            self.assertEqual(answers, [])
            approval = await Approval.objects.aget(session=self.session)
            self.assertEqual(approval.status, ApprovalStatus.PENDING)
            await self.provider.resolve_approval(approval.id, "approved")
            await task

        with patch.object(FakeClaudeClient, "receive_response", receive_response):
            async_to_sync(scenario)()

        self.assertEqual(len(answers), 1)

    def test_the_automatic_review_waits_for_the_next_message_when_the_model_changes_too(self):
        chosen = Preferences(model="opus", approval_mode="auto_review")
        changes = self.change_during_a_turn(OPUS, chosen, then=chosen)

        self.assertEqual(changes, [])
        self.assertIn(
            "Auto review starts with your next message, because the model changes too.",
            self.summaries(),
        )
        self.assertEqual(self.provider.client.changes, ["opus", "auto"])

    def test_a_queued_message_runs_with_the_approvals_chosen_last(self):
        async def scenario():
            task = asyncio.create_task(self.provider.start("wait", "command-1"))
            await self.wait_for_status(RuntimeStatus.RUNNING)
            # Sent before the change, with the preferences of that moment.
            queued = asyncio.create_task(self.provider.send("second", "command-2", Preferences()))
            await asyncio.sleep(0.02)
            await self.provider.choose_preferences(AUTO_REVIEW)
            self.provider.client.waiting_ends.set()
            await task
            await queued

        async_to_sync(scenario)()

        self.assertEqual(self.provider.client.prompts, ["wait", "second"])
        self.assertEqual(self.provider.client.changes, ["auto"])

    def test_approvals_chosen_while_the_provider_opens_count_for_the_first_turn(self):
        async def connect(_client):
            await self.provider.choose_preferences(AUTO_REVIEW)

        with patch.object(FakeClaudeClient, "connect", connect):
            async_to_sync(self.provider.start)("first", "command-1")

        self.assertEqual(self.provider.client.changes, ["auto"])

    def test_says_when_the_approvals_chosen_while_the_provider_opens_have_to_wait(self):
        async def connect(_client):
            chosen = Preferences(model="opus", approval_mode="auto_review")
            await self.provider.choose_preferences(chosen)

        with patch.object(FakeClaudeClient, "connect", connect):
            async_to_sync(self.provider.start)("first", "command-1")

        self.assertEqual(self.provider.client.changes, [])
        self.assertIn(
            "Auto review starts with your next message, because the model changes too.",
            self.summaries(),
        )

    def test_goes_back_to_asking_after_a_change_that_failed_late(self):
        set_mode = FakeClaudeClient.set_permission_mode

        async def without_answer(client, mode):
            await set_mode(client, mode)
            if mode == "auto":
                raise RuntimeError("Control request timeout")

        with (
            patch.object(FakeClaudeClient, "set_permission_mode", without_answer),
            self.assertLogs("agents.runtime.base", "WARNING"),
        ):
            changes = self.change_during_a_turn(AUTO_REVIEW, Preferences())

        self.assertEqual(changes, ["auto", "default"])

    def test_says_when_the_approvals_could_not_change_and_tries_again(self):
        set_mode = FakeClaudeClient.set_permission_mode
        attempts = []

        async def fails_once(client, mode):
            attempts.append(mode)
            if len(attempts) == 1:
                raise RuntimeError
            await set_mode(client, mode)

        with (
            patch.object(FakeClaudeClient, "set_permission_mode", fails_once),
            self.assertLogs("agents.runtime.base", "WARNING"),
        ):
            self.change_during_a_turn(AUTO_REVIEW, then=AUTO_REVIEW)

        self.assertIn(
            "The approvals could not change now. Your next message tries again.", self.summaries()
        )
        self.assertNotIn("session.failed", self.event_types())
        self.assertEqual(self.provider.client.changes, ["auto"])

    def test_another_effort_continues_the_conversation_in_a_new_process(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            first = self.provider.client
            preferences = Preferences("opus", "high", "auto_review")
            await self.provider.send("second", "command-2", preferences)
            return first

        first = async_to_sync(scenario)()

        self.assertTrue(first.disconnected)
        client = self.provider.client
        self.assertEqual(client.prompts, ["second"])
        self.assertEqual(client.options.resume, "claude-session")
        self.assertEqual(
            (client.options.model, client.options.effort, client.options.permission_mode),
            ("opus", "high", "auto"),
        )
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)

    def test_does_not_reopen_a_conversation_that_is_cancelled_while_its_effort_changes(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            first = self.provider.client
            disconnect = first.disconnect

            async def cancel_meanwhile():
                first.disconnect = disconnect
                await self.provider.cancel()

            first.disconnect = cancel_meanwhile
            await self.provider.send("second", "command-2", Preferences(reasoning_effort="high"))
            return first

        first = async_to_sync(scenario)()
        self.assertIs(self.provider.client, first)
        self.assertEqual(first.prompts, ["first"])
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.CANCELLED)

    def test_does_not_run_the_instruction_when_cancelled_while_changing_the_model(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            client = self.provider.client

            async def cancel_meanwhile(_model):
                await self.provider.cancel()

            client.set_model = cancel_meanwhile
            await self.provider.send("second", "command-2", OPUS)
            return client.prompts

        self.assertEqual(async_to_sync(scenario)(), ["first"])
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.CANCELLED)

    def test_failed_follow_up_keeps_the_conversation(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            await self.provider.send("lose connection", "command-2", Preferences())

        async_to_sync(scenario)()

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.DISCONNECTED)
        self.assertIsNone(self.session.ended_at)
        self.assertIn("session.failed", self.event_types())

    def test_closes_the_process_before_saying_that_the_conversation_can_continue(self):
        statuses = []

        async def disconnect(_client):
            session = await Session.objects.aget(id=self.session.id)
            statuses.append(session.status)
            raise RuntimeError("The process was already gone.")

        async def scenario():
            await self.provider.start("first", "command-1")
            await self.provider.send("lose connection", "command-2", Preferences())

        with patch.object(FakeClaudeClient, "disconnect", disconnect):
            async_to_sync(scenario)()

        self.assertEqual(statuses, [RuntimeStatus.RUNNING])
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.DISCONNECTED)
        self.assertTrue(self.provider.finished)

    def test_failure_before_the_conversation_has_an_id_ends_the_session(self):
        async_to_sync(self.provider.start)("lose connection", "command-1")

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.FAILED)

    def test_a_provider_that_does_not_open_fails_and_is_closed(self):
        async def never(_client):
            await asyncio.Event().wait()

        with (
            patch.object(FakeClaudeClient, "connect", never),
            patch("agents.runtime.base.OPEN_TIMEOUT_SECONDS", 0.01),
        ):
            async_to_sync(self.provider.start)("first", "command-1")

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.FAILED)
        failure = Event.objects.get(session=self.session, type="session.failed")
        self.assertEqual(
            failure.payload["message"], "Claude Code took too long to start. Try again."
        )
        self.assertTrue(self.provider.client.disconnected)

    def test_keeps_waiting_while_another_approval_is_pending(self):
        async def pending(count):
            for _ in range(200):
                if len(self.provider.pending_answers) == count:
                    return list(self.provider.pending_answers)
                await asyncio.sleep(0.01)
            self.fail(f"There were never {count} pending approvals.")

        async def scenario():
            requests = [
                asyncio.create_task(self.provider._can_use_tool("Bash", {"command": name}, None))
                for name in ("first", "second")
            ]
            approvals = await pending(2)
            for approval_id in approvals:
                await self.provider.resolve_approval(approval_id, "approved")
                await asyncio.wait(requests, return_when=asyncio.FIRST_COMPLETED)
            await asyncio.gather(*requests)

        async_to_sync(scenario)()

        statuses = Event.objects.filter(
            session=self.session, type="session.status_changed"
        ).order_by("session_sequence")
        self.assertEqual(
            [event.payload["status"] for event in statuses][-2:],
            ["waiting_for_approval", "running"],
        )

    def test_stopping_a_turn_keeps_the_conversation(self):
        async def scenario():
            task = asyncio.create_task(self.provider.start("wait", "command-1"))
            await self.wait_for_status(RuntimeStatus.RUNNING)
            await self.provider.stop()
            await task
            await self.provider.send("continue", "command-2", Preferences())
            # Nothing is running, so there is nothing to stop.
            await self.provider.stop()

        async_to_sync(scenario)()

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)
        self.assertNotIn("session.failed", self.event_types())
        self.assertFalse(self.provider.client.disconnected)
        contents = Event.objects.filter(session=self.session, payload__role="assistant")
        self.assertEqual(contents.get().payload["content"], "Done: continue")
        stopped = Event.objects.filter(
            session=self.session, payload__summary="You stopped the agent."
        )
        self.assertEqual(stopped.count(), 1)

    def stop_with_a_failed_interruption(self, then):
        """The first interruption fails. `then` is what ends the turn after that."""
        interrupts = []

        async def interrupt(client):
            interrupts.append(client)
            if len(interrupts) == 1:
                raise TimeoutError
            client.interrupted.set()
            client.waiting_ends.set()

        async def scenario():
            task = asyncio.create_task(self.provider.start("wait", "command-1"))
            await self.wait_for_status(RuntimeStatus.RUNNING)
            await self.provider.stop()
            await then()
            await asyncio.wait_for(task, timeout=5)

        with (
            patch.object(FakeClaudeClient, "interrupt", interrupt),
            self.assertLogs("agents.runtime.base", "WARNING"),
        ):
            async_to_sync(scenario)()
        self.session.refresh_from_db()

    def test_interruption_that_arrives_late_keeps_the_conversation(self):
        async def interruption_arrives():
            self.provider.client.interrupted.set()
            self.provider.client.waiting_ends.set()

        self.stop_with_a_failed_interruption(interruption_arrives)

        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)
        self.assertNotIn("session.failed", self.event_types())

    def test_a_turn_that_did_not_stop_can_be_stopped_again(self):
        self.stop_with_a_failed_interruption(self.provider.stop)

        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)
        stopped = Event.objects.filter(
            session=self.session, payload__summary="You stopped the agent."
        )
        self.assertEqual(stopped.count(), 1)

    def test_approval_abandoned_while_it_is_recorded_is_forgotten(self):
        async def scenario():
            with patch.object(self.provider, "_events", side_effect=asyncio.CancelledError):
                with self.assertRaises(asyncio.CancelledError):
                    await self.provider._can_use_tool("Bash", {"command": "ls"}, None)

        async_to_sync(scenario)()

        self.assertEqual(self.provider.pending_answers, {})

    def test_stopping_before_the_provider_is_ready_does_not_run_the_turn(self):
        async def connect(client):
            await self.provider.stop()

        with patch.object(FakeClaudeClient, "connect", connect):
            async_to_sync(self.provider.start)("first", "command-1")

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)
        self.assertEqual(self.provider.client.prompts, [])

    def test_stopping_rejects_the_pending_approval(self):
        answers = []

        async def receive_response(client):
            answers.append(await self.provider._can_use_tool("Bash", {"command": "ls"}, None))
            yield result(is_error=True)

        async def scenario():
            task = asyncio.create_task(self.provider.start("first", "command-1"))
            await self.wait_for_status(RuntimeStatus.WAITING_FOR_APPROVAL)
            await self.provider.stop()
            await task

        with patch.object(FakeClaudeClient, "receive_response", receive_response):
            async_to_sync(scenario)()

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)
        self.assertEqual(answers[0].behavior, "deny")
        self.assertEqual(self.provider.pending_answers, {})
        approval = Approval.objects.get(session=self.session)
        self.assertEqual(approval.status, ApprovalStatus.CANCELLED)

    def test_cancelling_a_turn_is_not_reported_as_a_failure(self):
        async def scenario():
            task = asyncio.create_task(self.provider.start("wait", "command-1"))
            await self.wait_for_status(RuntimeStatus.RUNNING)
            await self.provider.cancel()
            await task

        async_to_sync(scenario)()

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.CANCELLED)
        self.assertNotIn("session.failed", self.event_types())
        self.assertTrue(self.provider.client.disconnected)
