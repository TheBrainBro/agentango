import asyncio
from pathlib import Path
from unittest.mock import patch

from asgiref.sync import async_to_sync, sync_to_async
from claude_agent_sdk import AssistantMessage, ResultMessage
from claude_agent_sdk.types import TextBlock
from django.test import SimpleTestCase, TransactionTestCase
from django.utils import timezone

from agents.models import Agent, Event, Project, Repository, RuntimeStatus, Session
from agents.runtime.claude_code import ClaudeCodeProvider, _turn_error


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


class FakeClaudeClient:
    """Stands in for the SDK client. Like the CLI, an interrupt ends the turn with an error."""

    def __init__(self, options=None):
        self.prompts = []
        self.interrupted = asyncio.Event()
        self.disconnected = False
        self.models = []

    async def connect(self):
        pass

    async def query(self, prompt):
        if prompt == "lose connection":
            raise ConnectionError("The CLI exited.")
        self.prompts.append(prompt)

    async def receive_response(self):
        prompt = self.prompts[-1]
        if prompt == "wait":
            await self.interrupted.wait()
            yield result(is_error=True)
            return
        yield AssistantMessage(content=[TextBlock(text=f"Done: {prompt}")], model="mock")
        yield result()

    async def set_model(self, model):
        self.models.append(model)

    async def interrupt(self):
        self.interrupted.set()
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
            )():
                return
            await asyncio.sleep(0.01)
        self.fail(f"The session never reached {status}.")

    def test_completes_a_turn_and_accepts_a_follow_up(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            await self.provider.send("second", "command-2")

        async_to_sync(scenario)()

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)
        replies = Event.objects.filter(session=self.session, payload__role="assistant")
        self.assertEqual(
            [event.payload["content"] for event in replies.order_by("session_sequence")],
            ["Done: first", "Done: second"],
        )

    def test_changes_the_model_only_when_another_one_is_chosen(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            await self.provider.send("second", "command-2", "opus")
            await self.provider.send("third", "command-3", "opus")
            await self.provider.send("fourth", "command-4", None)

        async_to_sync(scenario)()

        self.assertEqual(self.provider.client.models, ["opus", None])

    def test_does_not_run_the_instruction_when_cancelled_while_changing_the_model(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            client = self.provider.client

            async def cancel_meanwhile(_model):
                await self.provider.cancel()

            client.set_model = cancel_meanwhile
            await self.provider.send("second", "command-2", "opus")
            return client.prompts

        self.assertEqual(async_to_sync(scenario)(), ["first"])
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.CANCELLED)

    def test_failed_follow_up_marks_the_session_as_failed(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            await self.provider.send("lose connection", "command-2")

        async_to_sync(scenario)()

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.FAILED)
        self.assertIn("session.failed", self.event_types())

    def test_keeps_waiting_while_another_approval_is_pending(self):
        async def pending(count):
            for _ in range(200):
                if len(self.provider.pending_approvals) == count:
                    return list(self.provider.pending_approvals)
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
