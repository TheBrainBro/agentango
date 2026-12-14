import asyncio
from pathlib import Path
from types import SimpleNamespace

from asgiref.sync import async_to_sync, sync_to_async
from claude_agent_sdk import AssistantMessage, UserMessage
from claude_agent_sdk.types import ThinkingBlock, ToolResultBlock, ToolUseBlock
from django.core.exceptions import ValidationError
from django.test import SimpleTestCase, TestCase
from django.utils import timezone

from agents.api.views import BOOTSTRAP_EVENTS
from agents.models import Approval, Event
from agents.runtime.claude_code import ClaudeCodeProvider
from agents.runtime.codex_app_server import CodexAppServerProvider
from agents.runtime.tools import MAX_OUTPUT, content_text, cut_output, tool_result
from agents.services import EventInput, append_events

from .factories import create_domain


class ToolResultTests(SimpleTestCase):
    def test_keeps_the_beginning_and_the_end_of_a_long_output(self):
        cut = cut_output("start" + "x" * MAX_OUTPUT * 2 + "end")

        self.assertTrue(cut["truncated"])
        self.assertTrue(cut["output"].startswith("start"))
        self.assertTrue(cut["output"].endswith("end"))
        self.assertLess(len(cut["output"]), MAX_OUTPUT + 10)
        self.assertEqual(
            cut_output("x" * MAX_OUTPUT), {"output": "x" * MAX_OUTPUT, "truncated": False}
        )

    def test_does_not_keep_the_content_of_files(self):
        for kind in ("read", "edit"):
            with self.subTest(kind=kind):
                self.assertEqual(tool_result(kind, "completed", "TOKEN=1")["output"], "")
                self.assertEqual(
                    tool_result(kind, "failed", "No such file")["output"], "No such file"
                )
        self.assertEqual(tool_result("command", "completed", "done")["output"], "done")

    def test_reads_the_text_of_a_list_of_blocks(self):
        blocks = [{"type": "text", "text": "One"}, {"type": "image", "source": {"data": "base64"}}]

        self.assertEqual(content_text(blocks), "One\n[image]")
        self.assertEqual(content_text("Plain"), "Plain")
        self.assertEqual(content_text(None), "")


class ProviderResultTests(TestCase):
    def setUp(self):
        self.project, _repository, self.agent, self.session = create_domain()

    def provider(self, provider_class, **options):
        return provider_class(
            self.session.id, self.project.id, self.agent.id, str(Path(__file__).parent), **options
        )

    def payloads(self, event_type):
        events = Event.objects.filter(type=event_type).order_by("project_sequence")
        return [event.payload for event in events]

    def assert_result(self, call_id, status, output):
        self.assertEqual(
            self.payloads("tool.completed")[-1],
            {"callId": call_id, "status": status, "output": output, "truncated": False},
        )

    def claude_call(self, provider, name, tool_input, content, is_error=None):
        async_to_sync(provider._receive)(
            AssistantMessage(
                content=[ToolUseBlock(id="call-1", name=name, input=tool_input)], model="mock"
            )
        )
        async_to_sync(provider._receive)(
            UserMessage(
                content=[ToolResultBlock(tool_use_id="call-1", content=content, is_error=is_error)]
            )
        )

    def test_claude_code_results(self):
        provider = self.provider(ClaudeCodeProvider)

        self.claude_call(provider, "Bash", {"command": "ls"}, "a.txt")
        self.assertEqual(self.payloads("activity.reported")[-1]["callId"], "call-1")
        self.assert_result("call-1", "completed", "a.txt")

        self.claude_call(provider, "Bash", {"command": "ls /x"}, "Exit code 1\nNo such file", True)
        self.assert_result("call-1", "failed", "Exit code 1\nNo such file")

        self.claude_call(provider, "Read", {"file_path": ".env"}, "TOKEN=1")
        self.assert_result("call-1", "completed", "")

    def test_claude_code_result_of_a_question_is_not_a_tool_result(self):
        self.claude_call(
            self.provider(ClaudeCodeProvider), "AskUserQuestion", {"questions": []}, "develop"
        )

        self.assertEqual(self.payloads("tool.completed"), [])

    def test_claude_code_says_which_call_the_user_rejected(self):
        provider = self.provider(ClaudeCodeProvider)

        async def reject():
            asking = asyncio.create_task(
                provider._can_use_tool(
                    "Bash", {"command": "ls"}, SimpleNamespace(tool_use_id="call-1")
                )
            )
            while not provider.pending_answers:
                await asyncio.sleep(0.01)
            while not await sync_to_async(Approval.objects.exists)():
                await asyncio.sleep(0.01)
            await provider.resolve_approval(next(iter(provider.pending_answers)), "rejected")
            await asking

        async_to_sync(reject)()
        self.claude_call(
            provider, "Bash", {"command": "ls"}, "The user rejected this action.", True
        )

        self.assert_result("call-1", "rejected", "")

    def test_claude_code_reasoning_is_stored_only_when_it_is_shared(self):
        provider = self.provider(ClaudeCodeProvider)
        for thinking in ("", "I look at the tests first."):
            async_to_sync(provider._receive)(
                AssistantMessage(
                    content=[ThinkingBlock(thinking=thinking, signature="x")], model="mock"
                )
            )

        (reasoning,) = self.payloads("activity.reported")
        self.assertEqual(reasoning["tool"]["kind"], "reasoning")
        self.assertEqual(reasoning["output"], "I look at the tests first.")
        self.assertFalse(reasoning["truncated"])

    def codex_item(self, **item):
        provider = self.provider(CodexAppServerProvider, executable="codex")
        for method in ("item/started", "item/completed"):
            async_to_sync(provider._handle_notification)(method, {"item": {"id": "call-1", **item}})

    def test_codex_results(self):
        command = {"type": "commandExecution", "command": "ls"}
        tool = {"type": "mcpToolCall", "tool": "search"}
        content = [{"type": "text", "text": "Found"}]
        cases = [
            ({**command, "status": "completed", "exitCode": 0, "aggregatedOutput": "a.txt"},
             "completed", "a.txt"),
            ({**command, "status": "failed", "exitCode": 2, "aggregatedOutput": "Bad"},
             "failed", "Exit code 2\nBad"),
            ({**command, "status": "declined"}, "rejected", ""),
            ({"type": "fileChange", "status": "completed", "changes": [{"diff": "+TOKEN=1"}]},
             "completed", ""),
            ({"type": "fileChange", "status": "failed"}, "failed", ""),
            ({**tool, "status": "completed", "result": {"content": content}}, "completed", "Found"),
            ({**tool, "status": "failed", "error": {"message": "Offline"}}, "failed", "Offline"),
        ]  # fmt: skip
        for item, status, output in cases:
            with self.subTest(item=item):
                self.codex_item(**item)
                self.assertEqual(self.payloads("activity.reported")[-1]["callId"], "call-1")
                self.assert_result("call-1", status, output)

    def test_codex_reasoning_is_stored_only_when_it_is_shared(self):
        self.codex_item(type="reasoning", summary=[], content=["Private"])
        self.assertEqual(self.payloads("activity.reported"), [])

        self.codex_item(type="reasoning", summary=["First part.", "x" * 600], content=[])
        (reasoning,) = self.payloads("activity.reported")
        self.assertEqual(reasoning["output"], "First part.\n\n" + "x" * 600)
        self.assertEqual(reasoning["tool"]["kind"], "reasoning")

    def append(self, *events):
        append_events(
            project_id=self.project.id,
            agent_id=self.agent.id,
            session_id=self.session.id,
            events=[
                EventInput(type=event_type, occurred_at=timezone.now(), payload=payload)
                for event_type, payload in events
            ],
        )

    def test_rejects_an_unknown_status(self):
        result = {"callId": "1", "status": "unknown", "output": "", "truncated": False}
        with self.assertRaises(ValidationError):
            self.append(("tool.completed", result))

    def test_results_do_not_take_the_place_of_older_history(self):
        result = {"status": "completed", "output": "", "truncated": False}
        events = []
        for index in range(BOOTSTRAP_EVENTS + 1):
            events.append(("activity.reported", {"summary": f"Call {index}", "callId": str(index)}))
            events.append(("tool.completed", {"callId": str(index), **result}))
        self.append(*events)

        loaded = self.client.get(f"/api/v1/projects/{self.project.id}/bootstrap/").json()["events"]

        self.assertEqual(loaded[0]["summary"], "Call 1")
        self.assertEqual(len(loaded), BOOTSTRAP_EVENTS * 2)
