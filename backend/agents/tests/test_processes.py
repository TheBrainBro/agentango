import asyncio
import os
import signal
import subprocess
import sys
import time
import uuid
from datetime import timedelta
from pathlib import Path
from unittest.mock import AsyncMock, patch

from asgiref.sync import async_to_sync, sync_to_async
from claude_agent_sdk import (
    AssistantMessage,
    ClaudeAgentOptions,
    ClaudeSDKClient,
    ProcessError,
    SystemMessage,
)
from claude_agent_sdk._internal.transport.subprocess_cli import SubprocessCLITransport
from claude_agent_sdk.types import TextBlock
from django.core.exceptions import ValidationError
from django.test import SimpleTestCase, TestCase, TransactionTestCase

from agents.models import Agent, Event, Repository, RuntimeStatus, Session
from agents.runtime.claude_code import ClaudeCodeProvider
from agents.runtime.codex_app_server import CodexAppServerProvider
from agents.runtime.preferences import Preferences
from agents.runtime.processes import _running_processes, end_orphan_processes, record_process
from agents.runtime.recovery import RecoverBeforeFirstRequest
from agents.runtime.service import send_instruction

from .factories import create_domain
from .test_claude_code import FakeClaudeClient, result

MOCK_CODEX = str(Path(__file__).with_name("mock_codex_app_server.py"))
CLOSED = "closed on its own. Your next message opens it again."
TASK_ENDED = {"kind": "task-notification"}


def system(subtype, **data):
    return SystemMessage(subtype=subtype, data=data)


def reply(text):
    return AssistantMessage(content=[TextBlock(text=text)], model="mock")


async def until(condition):
    async with asyncio.timeout(5):
        while not condition():
            await asyncio.sleep(0.01)


class ProcessTestCase(TransactionTestCase):
    provider_name = "Claude Code"

    def setUp(self):
        self.project, repository, self.agent, self.session = create_domain()
        Agent.objects.filter(id=self.agent.id).update(provider=self.provider_name)
        Repository.objects.filter(id=repository.id).update(local_path=str(Path(__file__).parent))
        Session.objects.filter(id=self.session.id).update(
            provider=self.provider_name, origin="live", status=RuntimeStatus.STARTING
        )
        self.arguments = (self.session.id, self.project.id, self.agent.id, Path(__file__).parent)

    def idle_after(self, seconds):
        return patch("agents.runtime.base.IDLE_CLOSE_SECONDS", seconds)

    def status(self):
        self.session.refresh_from_db()
        return self.session.status

    async def wait_for_status(self, status):
        async with asyncio.timeout(5):
            while await sync_to_async(self.status)() != status:
                await asyncio.sleep(0.01)

    def payloads(self, event_type, field):
        events = Event.objects.filter(session=self.session, type=event_type)
        return [event.payload[field] for event in events.order_by("session_sequence")]

    def replies(self):
        events = Event.objects.filter(session=self.session, payload__role="assistant")
        return [event.payload["content"] for event in events.order_by("session_sequence")]


class ClaudeCodeProcessTests(ProcessTestCase):
    def setUp(self):
        super().setUp()
        self.clients = []

        def create(options):
            self.clients.append(FakeClaudeClient(options))
            return self.clients[-1]

        patcher = patch("agents.runtime.claude_code.ClaudeSDKClient", create)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.provider = ClaudeCodeProvider(*self.arguments)

    def test_an_idle_process_closes_and_the_next_message_continues_the_conversation(self):
        async def scenario():
            with self.idle_after(0.05):
                await self.provider.start("first", "command-1")
                await until(lambda: self.clients[0].disconnected)
            await self.provider.send("second", "command-2", Preferences("opus", "", "auto_review"))

        async_to_sync(scenario)()

        self.assertEqual(len(self.clients), 2)
        options = self.clients[1].options
        self.assertEqual(
            (options.resume, options.model, options.permission_mode),
            ("claude-session", "opus", "auto"),
        )
        self.assertEqual(self.replies(), ["Done: first", "Done: second"])
        self.assertEqual(self.status(), RuntimeStatus.WAITING_FOR_INPUT)
        self.assertEqual(self.payloads("activity.reported", "summary"), [])

    def test_a_process_with_work_in_the_background_stays_open_until_it_ends(self):
        async def scenario():
            with self.idle_after(0.1):
                await self.provider.start("first", "command-1")
                client = self.clients[0]
                tasks = [{"task_id": "1"}]
                client.messages.put_nowait(system("background_tasks_changed", tasks=tasks))
                await asyncio.sleep(0.4)
                self.assertFalse(client.disconnected)
                client.messages.put_nowait(system("background_tasks_changed", tasks=[]))
                await until(lambda: client.disconnected)

        async_to_sync(scenario)()

    def test_only_the_chosen_notices_of_claude_code_reach_the_timeline(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            messages = self.clients[0].messages
            for subtype in ("commands_changed", "permission_check_status", "a_future_notice"):
                messages.put_nowait(system(subtype))
            messages.put_nowait(system("compact_boundary"))
            await until(messages.empty)
            await self.provider.send("second", "command-2", Preferences())

        async_to_sync(scenario)()

        self.assertEqual(
            self.payloads("activity.reported", "summary"),
            ["Claude Code summarized the conversation to free up context."],
        )

    def test_a_process_does_not_close_during_a_turn(self):
        async def scenario():
            with self.idle_after(0.05):
                task = asyncio.create_task(self.provider.start("wait", "command-1"))
                await until(lambda: self.provider.turn_running)
                await asyncio.sleep(0.2)
                self.assertFalse(self.clients[0].disconnected)
                await self.provider.stop()
                await task

        async_to_sync(scenario)()

    def test_a_turn_that_claude_code_begins_does_not_answer_the_next_message(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            messages = self.clients[0].messages
            messages.put_nowait(system("init"))
            await self.wait_for_status(RuntimeStatus.RUNNING)
            # It waits for the turn that is running.
            queued = asyncio.create_task(self.provider.send("second", "command-2", Preferences()))
            await asyncio.sleep(0.05)
            self.assertEqual(self.clients[0].prompts, ["first"])
            messages.put_nowait(reply("The build finished."))
            messages.put_nowait(result(origin=TASK_ENDED))
            await queued

        async_to_sync(scenario)()

        self.assertEqual(self.replies(), ["Done: first", "The build finished.", "Done: second"])
        self.assertEqual(
            self.payloads("session.status_changed", "status"),
            ["running", "waiting_for_input"] * 3,
        )

    def test_the_result_of_its_own_turn_does_not_end_the_one_of_a_message(self):
        async def scenario():
            task = asyncio.create_task(self.provider.start("wait", "command-1"))
            await until(lambda: self.provider.turn_running)
            self.provider._turn_ends(result(origin=TASK_ENDED))
            self.assertFalse(self.provider.turn_result.done())
            # Claude Code can also answer the message in that same turn.
            answered = result(origin=TASK_ENDED, user_message_uuids=[self.provider.prompt_id])
            self.provider._turn_ends(answered)
            await asyncio.wait_for(task, timeout=5)

        async_to_sync(scenario)()

        self.assertEqual(self.status(), RuntimeStatus.WAITING_FOR_INPUT)

    def test_a_turn_that_claude_code_begins_can_be_stopped(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            client = self.clients[0]

            async def interrupt():
                client.messages.put_nowait(result(is_error=True, origin=TASK_ENDED))

            client.interrupt = interrupt
            client.messages.put_nowait(system("init"))
            await self.wait_for_status(RuntimeStatus.RUNNING)
            await self.provider.stop()
            await self.wait_for_status(RuntimeStatus.WAITING_FOR_INPUT)

        async_to_sync(scenario)()

        self.assertEqual(self.payloads("session.failed", "message"), [])

    def test_a_process_that_ends_while_idle_is_explained_and_loses_no_message(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            self.clients[0].messages.put_nowait(ProcessError("Command failed", exit_code=-9))
            await until(lambda: self.provider.asleep)
            await self.provider.send("second", "command-2", Preferences())

        with self.assertLogs("agents.runtime.claude_code", "WARNING"):
            async_to_sync(scenario)()

        self.assertEqual(self.payloads("activity.reported", "summary"), [f"Claude Code {CLOSED}"])
        self.assertEqual(self.replies(), ["Done: first", "Done: second"])
        self.assertEqual(self.clients[1].options.resume, "claude-session")
        self.assertEqual(self.payloads("session.failed", "message"), [])

    def test_a_process_that_ends_while_working_says_so(self):
        async def receive_response(_client):
            raise ProcessError("Command failed", exit_code=-9)
            yield

        with (
            patch.object(FakeClaudeClient, "receive_response", receive_response),
            self.assertLogs("agents.runtime.claude_code", "WARNING"),
        ):
            async_to_sync(self.provider.start)("first", "command-1", "claude-session")

        # The fake ends before it gives the conversation an id.
        self.assertEqual(self.status(), RuntimeStatus.FAILED)
        [message] = self.payloads("session.failed", "message")
        self.assertIn("Claude Code closed unexpectedly while it was working.", message)
        self.assertEqual(self.payloads("activity.reported", "summary"), [])

    def test_a_conversation_without_a_process_can_be_cancelled(self):
        async def scenario():
            with self.idle_after(0.02):
                await self.provider.start("first", "command-1")
                await until(lambda: self.clients[0].disconnected)
            await self.provider.cancel()

        async_to_sync(scenario)()

        self.assertEqual(self.status(), RuntimeStatus.CANCELLED)
        self.assertEqual(len(self.clients), 1)

    def test_a_message_fails_at_once_when_the_folder_is_gone(self):
        async def scenario():
            with self.idle_after(0.02):
                await self.provider.start("first", "command-1")
                await until(lambda: self.provider.asleep)
            gone = ValidationError({"workspace": "The folder is gone."})
            with (
                patch("agents.runtime.service.supervisor") as supervisor,
                patch("agents.runtime.service.open_workspace", side_effect=gone),
            ):
                supervisor.get.return_value = self.provider
                with self.assertRaises(ValidationError):
                    await sync_to_async(send_instruction)(
                        project_id=self.project.id,
                        agent_id=self.agent.id,
                        session_id=self.session.id,
                        instruction="second",
                        command_id=uuid.uuid4(),
                    )
                supervisor.submit.assert_not_called()

        async_to_sync(scenario)()


class CodexProcessTests(ProcessTestCase):
    provider_name = "Codex"

    def setUp(self):
        super().setUp()
        self.provider = CodexAppServerProvider(*self.arguments, executable=MOCK_CODEX)

    def test_an_idle_process_closes_and_the_next_message_continues_the_conversation(self):
        async def scenario():
            with self.idle_after(0.05):
                await self.provider.start("say hello", "command-1")
                first = self.provider.process
                await until(lambda: first.returncode is not None)
            with patch.object(
                self.provider, "_open", side_effect=self.provider._open
            ) as open_provider:
                await self.provider.send("say hello", "command-2", Preferences())
                open_provider.assert_called_once_with("thread-mock")
            await self.provider.release()

        async_to_sync(scenario)()

        self.assertEqual(self.replies(), ["Mock Codex response"] * 2)
        self.assertEqual(self.status(), RuntimeStatus.WAITING_FOR_INPUT)
        self.assertEqual(self.payloads("activity.reported", "summary"), [])

    def test_a_process_with_a_command_in_the_background_stays_open(self):
        async def scenario():
            with self.idle_after(0.05):
                await self.provider.start("leave a command running", "command-1")
                await asyncio.sleep(0.2)
                self.assertIsNone(self.provider.process.returncode)
                await self.provider._handle_notification(
                    "item/completed", {"item": {"id": "command-1", "type": "commandExecution"}}
                )
                await until(lambda: self.provider.process.returncode is not None)

        async_to_sync(scenario)()

    def test_a_process_that_ends_while_idle_is_explained_and_loses_no_message(self):
        async def scenario():
            await self.provider.start("say hello", "command-1")
            self.provider.process.kill()
            await until(lambda: self.provider.asleep)
            await self.provider.send("say hello", "command-2", Preferences())
            await self.provider.release()

        async_to_sync(scenario)()

        self.assertEqual(self.payloads("activity.reported", "summary"), [f"Codex {CLOSED}"])
        self.assertEqual(self.replies(), ["Mock Codex response"] * 2)
        self.assertEqual(self.payloads("session.failed", "message"), [])

    def test_a_process_that_ends_while_working_says_so(self):
        async def scenario():
            task = asyncio.create_task(self.provider.start("wait for cancellation", "command-1"))
            await until(lambda: self.provider.turn_id)
            self.provider.process.kill()
            await asyncio.wait_for(task, timeout=5)

        async_to_sync(scenario)()

        self.assertEqual(self.status(), RuntimeStatus.DISCONNECTED)
        [message] = self.payloads("session.failed", "message")
        self.assertIn("Codex closed unexpectedly while it was working.", message)
        self.assertEqual(self.payloads("activity.reported", "summary"), [])

    def test_a_process_that_ends_while_its_turn_is_closing_is_explained_too(self):
        report = self.provider._report_rate_limits

        async def ends_first():
            self.provider.process.kill()
            await until(lambda: self.provider.asleep)
            await report()

        with patch.object(self.provider, "_report_rate_limits", ends_first):
            async_to_sync(self.provider.start)("say hello", "command-1")

        self.assertEqual(self.payloads("activity.reported", "summary"), [f"Codex {CLOSED}"])
        self.assertEqual(self.status(), RuntimeStatus.WAITING_FOR_INPUT)

    def test_stopping_ends_the_command_that_codex_would_leave_running(self):
        async def scenario():
            # A command of an earlier turn is not what the user stops.
            await self.provider.start("leave a command running", "command-1")
            for instruction, ends in (
                ("wait for cancellation", False),
                ("run a long command", True),
            ):
                task = asyncio.create_task(
                    self.provider.send(instruction, instruction, Preferences())
                )
                expected = 2 if ends else 1
                await until(
                    lambda expected=expected: (
                        self.provider.turn_id and len(self.provider.running_commands) == expected
                    )
                )
                await self.provider.stop()
                await asyncio.wait_for(task, timeout=5)
                self.assertEqual(self.provider.process.returncode is not None, ends)
            await self.provider.send("say hello", "command-3", Preferences())
            await self.provider.release()

        async_to_sync(scenario)()

        self.assertEqual(self.replies()[-1], "Mock Codex response")
        self.assertEqual(self.status(), RuntimeStatus.WAITING_FOR_INPUT)
        self.assertNotIn(f"Codex {CLOSED}", self.payloads("activity.reported", "summary"))

    def test_remembers_the_process_of_the_session(self):
        async def scenario():
            await self.provider.start("say hello", "command-1")
            pid = self.provider.process.pid
            await self.provider.release()
            return pid

        pid = async_to_sync(scenario)()
        self.session.refresh_from_db()
        self.assertEqual(self.session.process_id, pid)


class ClaudeProcessIdTests(SimpleTestCase):
    def test_the_sdk_still_has_the_process_where_the_provider_looks_for_it(self):
        self.assertTrue(hasattr(ClaudeSDKClient(), "_transport"))
        transport = SubprocessCLITransport(prompt="", options=ClaudeAgentOptions())
        self.assertTrue(hasattr(transport, "_process"))


class OrphanProcessTests(TestCase):
    def setUp(self):
        _, _, _, self.session = create_domain()

    def start_process_with_a_command(self):
        """Like a provider that runs a command, which has its own group."""
        command = "import time; time.sleep(60)"
        script = (
            "import subprocess, sys, time;"
            f"subprocess.Popen([sys.executable, '-c', {command!r}], start_new_session=True);"
            "time.sleep(60)"
        )
        process = subprocess.Popen([sys.executable, "-c", script])
        self.addCleanup(process.wait)
        self.addCleanup(process.kill)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            children = [
                item.pid for item in _running_processes().values() if item.parent == process.pid
            ]
            if children:
                return process, children[0]
            time.sleep(0.05)
        self.fail("The command never started.")

    def record(self, process, **fields):
        Session.objects.filter(id=self.session.id).update(
            process_id=process.pid,
            process_started_at=_running_processes()[process.pid].started_at,
        )
        if fields:
            Session.objects.filter(id=self.session.id).update(**fields)
        self.session.refresh_from_db()

    def test_ends_the_process_of_a_previous_backend_and_its_command(self):
        process, command = self.start_process_with_a_command()
        self.record(process)

        with self.assertLogs("agents.runtime.processes", "WARNING"):
            end_orphan_processes()

        self.assertEqual(process.wait(timeout=5), -signal.SIGTERM)
        self.assertNotIn(command, _running_processes())
        self.session.refresh_from_db()
        self.assertIsNone(self.session.process_id)

    def test_leaves_alone_another_process_that_got_the_same_number(self):
        process, command = self.start_process_with_a_command()
        self.addCleanup(os.kill, command, signal.SIGKILL)
        self.record(process)
        earlier = self.session.process_started_at - timedelta(minutes=1)
        self.record(process, process_started_at=earlier)

        end_orphan_processes()

        self.assertIsNone(process.poll())
        self.session.refresh_from_db()
        self.assertIsNone(self.session.process_id)

    def test_a_provider_without_a_known_process_is_not_recorded(self):
        async_to_sync(record_process)(self.session.id, None)

        self.session.refresh_from_db()
        self.assertIsNone(self.session.process_id)

    def test_orphans_end_before_their_conversations_can_open_again(self):
        order = []
        wrapped = RecoverBeforeFirstRequest(AsyncMock())
        with (
            patch(
                "agents.runtime.recovery.end_orphan_processes",
                side_effect=lambda: order.append("processes"),
            ),
            patch(
                "agents.runtime.recovery.recover_interrupted_sessions",
                side_effect=lambda: order.append("sessions"),
            ),
        ):
            async_to_sync(wrapped)({"type": "http"}, None, None)

        self.assertEqual(order, ["processes", "sessions"])
