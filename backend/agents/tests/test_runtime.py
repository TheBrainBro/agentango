import asyncio
import json
import uuid
from pathlib import Path
from subprocess import CompletedProcess
from unittest.mock import MagicMock, patch

from asgiref.sync import async_to_sync, sync_to_async
from django.core.exceptions import ValidationError
from django.test import SimpleTestCase, TransactionTestCase
from django.utils import timezone

from agents.models import (
    Agent,
    Approval,
    Event,
    Project,
    Repository,
    RuntimeStatus,
    Session,
    TurnUsage,
)
from agents.runtime.availability import claude_code_availability, codex_availability
from agents.runtime.claude_code import (
    _approval_summary,
    _tool_activity,
    _tool_call,
)
from agents.runtime.codex_app_server import CodexAppServerProvider, _item_activity
from agents.runtime.preferences import Preferences
from agents.runtime.service import (
    apply_preferences,
    cancel_session,
    send_instruction,
    start_session,
)

from .factories import create_domain, end_session, replaced_provider


class ClaudeCodeAvailabilityTests(SimpleTestCase):
    @patch("agents.runtime.availability.find_executable", return_value=None)
    def test_reports_missing_cli_without_reading_credentials(self, _which):
        availability = claude_code_availability()

        self.assertFalse(availability.available)
        self.assertFalse(availability.authenticated)
        self.assertEqual(availability.reason, "Claude Code is not installed.")

    @patch("agents.runtime.availability.find_executable", return_value="/usr/bin/claude")
    @patch("agents.runtime.availability.subprocess.run")
    def test_uses_official_auth_status(self, run, _which):
        run.side_effect = [
            CompletedProcess([], 0, stdout="2.1.346 (Claude Code)\n", stderr=""),
            CompletedProcess([], 0, stdout=json.dumps({"authMethod": "claude.ai"}), stderr=""),
        ]

        availability = claude_code_availability()

        self.assertTrue(availability.available)
        self.assertTrue(availability.authenticated)
        self.assertEqual(run.call_args_list[1].args[0], ["/usr/bin/claude", "auth", "status"])

    def test_tool_call_keeps_the_whole_command_and_only_known_inputs(self):
        command = "echo " + "x" * 5000
        tool = _tool_call(
            "Bash", {"command": command, "description": "Print", "token": "must-not-appear"}
        )

        self.assertEqual(
            tool,
            {"kind": "command", "name": "Bash", "detail": command, "description": "Print"},
        )
        self.assertEqual(_tool_call("mcp__x__y", {"token": "secret"})["detail"], "")

    def test_tool_call_of_a_search_says_where_it_looks(self):
        tool = _tool_call("Grep", {"pattern": "password", "path": "/etc"})

        self.assertEqual(tool["detail"], "password in /etc")
        self.assertEqual(_tool_call("Glob", {"pattern": "*.py"})["detail"], "*.py")

    def test_tool_call_of_a_skill_says_which_one_without_its_arguments(self):
        skill_input = {"skill": "issue", "args": "private text"}

        self.assertEqual(_tool_call("Skill", skill_input)["detail"], "issue")
        self.assertEqual(_tool_activity("Skill", skill_input), "Using Skill: issue")
        self.assertNotIn("private", str(_tool_call("Skill", skill_input)))
        self.assertEqual(
            _approval_summary("Skill", skill_input), "Claude Code wants to use Skill. issue"
        )

    def test_approval_summary_only_exposes_a_bounded_action_hint(self):
        summary = _approval_summary("Bash", {"command": "git status", "token": "must-not-appear"})

        self.assertIn("git status", summary)
        self.assertNotIn("must-not-appear", summary)

    def test_presents_meaningful_activity(self):
        self.assertEqual(
            _tool_activity("Bash", {"command": "git status"}), "Using Bash: git status"
        )
        self.assertEqual(
            _item_activity({"type": "commandExecution", "command": "git status"}),
            "Running command: git status",
        )


class CodexAvailabilityTests(SimpleTestCase):
    @patch("agents.runtime.codex_cli.find_executable", return_value=None)
    def test_reports_missing_cli_without_reading_credentials(self, _which):
        availability = codex_availability()

        self.assertFalse(availability.available)
        self.assertFalse(availability.authenticated)
        self.assertEqual(availability.reason, "Codex is not installed.")

    @patch("agents.runtime.codex_cli.find_executable", return_value="/usr/bin/codex")
    @patch("agents.runtime.availability.subprocess.run")
    def test_uses_official_login_status(self, run, _which):
        run.side_effect = [
            CompletedProcess([], 0, stdout="codex-cli 0.177.1\n", stderr=""),
            CompletedProcess([], 0, stdout="Logged in using ChatGPT\n", stderr=""),
        ]

        availability = codex_availability()

        self.assertTrue(availability.available)
        self.assertTrue(availability.authenticated)
        self.assertEqual(run.call_args_list[1].args[0], ["/usr/bin/codex", "login", "status"])


class CodexAppServerProviderTests(TransactionTestCase):
    reset_sequences = True

    def setUp(self):
        self.project = Project.objects.create(name="Codex test", slug="codex-test")
        self.repository = Repository.objects.create(
            project=self.project,
            name="agentango",
            local_path=str(Path(__file__).parents[3]),
        )
        self.agent = Agent.objects.create(
            project=self.project,
            repository=self.repository,
            name="Codex agent",
            provider="Codex",
        )
        self.session = Session.objects.create(
            project=self.project,
            agent=self.agent,
            provider="Codex",
            status=RuntimeStatus.STARTING,
            started_at=timezone.now(),
        )
        self.executable = str(Path(__file__).with_name("mock_codex_app_server.py"))

    def provider(self):
        return CodexAppServerProvider(
            self.session.id,
            self.project.id,
            self.agent.id,
            self.repository.local_path,
            executable=self.executable,
        )

    def test_streams_success_and_supported_rate_limits(self):
        async_to_sync(self.provider().start)("say hello", "command-1")

        self.session.refresh_from_db()
        self.assertEqual(self.session.provider_session_id, "thread-mock")
        self.assertEqual(
            self.session.status,
            RuntimeStatus.WAITING_FOR_INPUT,
            list(Event.objects.filter(session=self.session).values("type", "payload")),
        )
        self.assertTrue(
            Event.objects.filter(
                session=self.session,
                type="message.created",
                payload__content="Mock Codex response",
            ).exists()
        )
        readings = Event.objects.filter(session=self.session, type="rate_limit.reported").order_by(
            "session_sequence"
        )
        # Each window is a limit of its own, in the words of Claude Code.
        self.assertEqual(
            [event.payload for event in readings],
            [
                {
                    "status": "allowed",
                    "rateLimitType": "codex_primary",
                    "resetsAt": 4102444800,
                    "utilization": 0.25,
                    "windowMinutes": 300,
                    "limitName": None,
                },
                {
                    "status": "rejected",
                    "rateLimitType": "codex_secondary",
                    "resetsAt": 4103049600,
                    "utilization": 1.0,
                    "windowMinutes": 10080,
                    "limitName": None,
                },
            ],
        )

    def usage_reports(self):
        return [
            event.payload
            for event in Event.objects.filter(session=self.session, type="usage.reported").order_by(
                "session_sequence"
            )
        ]

    def test_reports_what_a_turn_used_across_its_requests(self):
        async_to_sync(self.provider().start)("use tokens in two requests", "command-1")

        [report] = self.usage_reports()
        # Codex counts the cached input inside the input.
        self.assertEqual(
            report["tokens"],
            {"input": 300, "output": 120, "cacheRead": 1900, "cacheWrite": 0, "reasoning": 10},
        )
        self.assertIsNone(report["estimatedTurnCostUsd"])
        self.assertEqual(report["outcome"], "completed")
        usage = TurnUsage.objects.get(session=self.session)
        self.assertEqual((usage.provider, usage.cache_read_tokens), ("Codex", 1900))

    def test_reports_what_a_failed_turn_used(self):
        async_to_sync(self.provider().start)("fail after using tokens", "command-1")

        [report] = self.usage_reports()
        self.assertEqual(report["outcome"], "failed")
        self.assertEqual(report["tokens"]["input"], 400)

    def test_a_turn_without_token_usage_reports_none(self):
        async_to_sync(self.provider().start)("say hello", "command-1")

        self.assertEqual(self.usage_reports(), [])

    def test_reports_how_full_the_context_is_from_the_last_request(self):
        async_to_sync(self.provider().start)("report token usage", "command-1")

        self.session.refresh_from_db()
        reading = {"usedTokens": 15594, "maxTokens": 258400, "percentage": 6.0}
        self.assertEqual(self.session.context_usage, reading)
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)

    def test_a_context_that_codex_does_not_report_is_unknown(self):
        for instruction in (
            "report token usage without a window",
            "report token usage without the last request",
        ):
            with self.subTest(instruction):
                Session.objects.filter(id=self.session.id).update(context_usage=None)

                async_to_sync(self.provider().start)(instruction, f"command-{instruction}")

                self.session.refresh_from_db()
                self.assertEqual(
                    self.session.context_usage,
                    {"usedTokens": None, "maxTokens": None, "percentage": None},
                )
                self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)

    def test_waits_for_explicit_approval_and_returns_decision(self):
        async def scenario():
            provider = self.provider()
            task = asyncio.create_task(provider.start("request approval", "command-1"))
            approval = None
            for _ in range(100):
                find_approval = sync_to_async(Approval.objects.filter(session=self.session).first)
                approval = await find_approval()
                if approval:
                    break
                await asyncio.sleep(0.01)
            self.assertIsNotNone(approval)
            requested = await Event.objects.aget(id=approval.requested_event_id)
            self.assertEqual(requested.payload["tool"]["kind"], "command")
            self.assertEqual(requested.payload["tool"]["detail"], "git status")
            await provider.resolve_approval(approval.id, "rejected")
            await task

        async_to_sync(scenario)()

        message = Event.objects.filter(
            session=self.session, type="message.created", payload__role="assistant"
        ).get()
        self.assertEqual(message.payload["content"], "Approval decision: decline")

    def test_records_invalid_server_output_as_recoverable_failure(self):
        async_to_sync(self.provider().start)("invalid json", "command-1")

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.DISCONNECTED)
        failure = Event.objects.get(session=self.session, type="session.failed")
        self.assertEqual(failure.payload["code"], "provider_failure")
        self.assertTrue(failure.payload["recoverable"])

    def test_an_error_the_server_retries_does_not_end_the_session(self):
        async_to_sync(self.provider().start)("reconnect", "command-1")

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)
        self.assertFalse(Event.objects.filter(session=self.session, type="session.failed").exists())
        self.assertTrue(
            Event.objects.filter(
                session=self.session, payload__summary="Retrying: Reconnecting 1/5"
            ).exists()
        )

    def test_interrupts_the_active_turn_before_cancelling(self):
        async def scenario():
            provider = self.provider()
            task = asyncio.create_task(provider.start("wait for cancellation", "command-1"))
            for _ in range(100):
                if provider.turn_id:
                    break
                await asyncio.sleep(0.01)
            self.assertEqual(provider.turn_id, "turn-mock")
            await provider.cancel()
            await task

        async_to_sync(scenario)()

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.CANCELLED)
        self.assertTrue(
            Event.objects.filter(session=self.session, type="session.cancelled").exists()
        )

    def test_stopping_the_active_turn_keeps_the_conversation(self):
        async def scenario():
            provider = self.provider()
            task = asyncio.create_task(provider.start("wait for cancellation", "command-1"))
            for _ in range(100):
                if provider.turn_id:
                    break
                await asyncio.sleep(0.01)
            await provider.stop()
            await asyncio.wait_for(task, timeout=5)
            await provider.send("say hello", "command-2", Preferences())

        async_to_sync(scenario)()

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)
        reply = Event.objects.get(session=self.session, payload__role="assistant")
        self.assertEqual(reply.payload["content"], "Mock Codex response")

    def test_releasing_closes_the_process_and_not_the_conversation(self):
        async def scenario():
            provider = self.provider()
            await provider.start("say hello", "command-1")
            await provider.release()
            return provider

        provider = async_to_sync(scenario)()

        self.assertTrue(provider.finished)
        self.assertIsNotNone(provider.process.returncode)
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)

    def test_resumes_existing_thread(self):
        self.session.provider_session_id = "thread-existing"
        self.session.save(update_fields=["provider_session_id"])

        async_to_sync(self.provider().start)("continue", "command-2", resume_id="thread-existing")

        self.assertTrue(Event.objects.filter(session=self.session, type="session.resumed").exists())

    def test_resumed_thread_goes_back_to_the_default_model(self):
        async_to_sync(self.provider().start)(
            "say the model", "command-2", resume_id="thread-existing"
        )

        reply = Event.objects.get(session=self.session, payload__role="assistant")
        self.assertEqual(reply.payload["content"], "Model: recommended")

    def test_instruction_sent_during_a_turn_waits_for_it_to_finish(self):
        async def scenario():
            provider = self.provider()
            first = asyncio.create_task(provider.start("take a while", "command-1"))
            for _ in range(200):
                if provider.turn_id:
                    break
                await asyncio.sleep(0.01)
            await asyncio.wait_for(
                provider.send("say hello", "command-2", Preferences()), timeout=5
            )
            await asyncio.wait_for(first, timeout=5)

        async_to_sync(scenario)()

        events = Event.objects.filter(session=self.session).order_by("session_sequence")
        replies = [event.payload["content"] for event in events.filter(payload__role="assistant")]
        statuses = [
            event.payload["status"] for event in events.filter(type="session.status_changed")
        ]
        self.assertEqual(replies, ["Finished the long turn", "Mock Codex response"])
        self.assertEqual(statuses, ["running", "waiting_for_input", "running", "waiting_for_input"])

    def test_next_turn_uses_the_chosen_model_and_can_go_back_to_the_default(self):
        async def scenario():
            provider = self.provider()
            await provider.start("say the model", "command-1")
            await provider.send("say the model", "command-2", Preferences(model="other"))
            await provider.send("say the model", "command-3", Preferences())

        async_to_sync(scenario)()

        replies = Event.objects.filter(session=self.session, payload__role="assistant")
        self.assertEqual(
            [event.payload["content"] for event in replies.order_by("session_sequence")],
            ["Model: None", "Model: other", "Model: recommended"],
        )

    def test_next_turn_uses_the_chosen_effort_and_approvals(self):
        async def scenario():
            provider = self.provider()
            await provider.start("say the preferences", "command-1")
            chosen = Preferences(reasoning_effort="high", approval_mode="auto_review")
            await provider.send("say the preferences", "command-2", chosen)
            await provider.send("say the preferences", "command-3", Preferences())

        async_to_sync(scenario)()

        replies = Event.objects.filter(session=self.session, payload__role="assistant")
        self.assertEqual(
            [event.payload["content"] for event in replies.order_by("session_sequence")],
            # A turn without an effort would keep the previous one.
            ["None user", "high auto_review", "medium user"],
        )

    def test_approvals_chosen_during_a_turn_wait_for_the_next_one(self):
        chosen = Preferences(approval_mode="auto_review")

        async def scenario():
            provider = self.provider()
            await provider.start("say hello", "command-1")
            provider.turn_running = True
            await provider.choose_preferences(chosen)
            self.assertEqual(provider.preferences, Preferences())
            provider.turn_running = False
            # Sent before the change, with the preferences of that moment.
            await provider.send("say the preferences", "command-2", Preferences())

        async_to_sync(scenario)()

        replies = Event.objects.filter(session=self.session, payload__role="assistant")
        self.assertEqual(
            replies.order_by("session_sequence").last().payload["content"], "medium auto_review"
        )

    def test_does_not_use_the_effort_in_the_settings_with_a_model_that_lacks_it(self):
        provider = self.provider()
        small = {
            "model": "small",
            "supportedReasoningEfforts": [{"reasoningEffort": "low"}],
            "defaultReasoningEffort": "low",
        }
        large = {
            **small,
            "model": "large",
            "supportedReasoningEfforts": [{"reasoningEffort": "xhigh"}],
        }
        results = {
            "config/read": {"config": {"model": "large", "model_reasoning_effort": "xhigh"}},
            "model/list": {"data": [small, large]},
        }

        async def request(method, _params):
            return results[method]

        with patch.object(provider, "_request", request):
            async_to_sync(provider._set_turn_options)(Preferences(model="small"))
            self.assertEqual(provider.turn_effort, "low")
            async_to_sync(provider._set_turn_options)(Preferences())
            self.assertEqual((provider.turn_model, provider.turn_effort), ("large", "xhigh"))

    def test_accepts_messages_larger_than_the_default_stream_limit(self):
        async_to_sync(self.provider().start)("print a large file", "command-1")

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)
        reply = Event.objects.get(session=self.session, payload__role="assistant")
        self.assertEqual(len(reply.payload["content"]), 200_000)


class LiveSessionServiceTests(TransactionTestCase):
    def setUp(self):
        self.project, self.repository, self.agent, self.session = create_domain()
        Agent.objects.filter(id=self.agent.id).update(provider="Codex")
        Session.objects.filter(id=self.session.id).update(provider="Codex", origin="live")
        self.scope = {"project_id": self.project.id, "agent_id": self.agent.id}

    def test_missing_codebase_folder_is_a_validation_error(self):
        end_session(self.session)
        availability = MagicMock(return_value=MagicMock(available=True, authenticated=True))
        Repository.objects.filter(id=self.repository.id).update(local_path="/missing/codebase")
        sessions = Session.objects.count()

        with (
            replaced_provider("Codex", availability=availability),
            self.assertRaisesMessage(ValidationError, "/missing/codebase"),
        ):
            start_session(**self.scope, instruction="Go", command_id=uuid.uuid4())

        self.assertEqual(Session.objects.count(), sessions)

    @patch("agents.runtime.service.supervisor")
    def test_instruction_takes_the_preferences_the_agent_has_now(self, supervisor):
        Session.objects.filter(id=self.session.id).update(status=RuntimeStatus.WAITING_FOR_INPUT)
        Agent.objects.filter(id=self.agent.id).update(
            model="new-model", reasoning_effort="high", approval_mode="auto_review"
        )
        supervisor.get.return_value.asleep = False
        command_id = uuid.uuid4()

        send_instruction(
            **self.scope, session_id=self.session.id, instruction="Go", command_id=command_id
        )

        supervisor.get.return_value.send.assert_called_once_with(
            "Go",
            command_id,
            Preferences("new-model", "high", "auto_review"),
            item_id=None,
            attachments=(),
        )

    @patch("agents.runtime.service.supervisor")
    def test_changing_the_approvals_tells_the_open_conversation(self, supervisor):
        url = f"/api/v1/projects/{self.project.id}/agents/{self.agent.id}/"

        self.client.patch(url, {"name": "Renamed"}, content_type="application/json")
        supervisor.submit.assert_not_called()

        response = self.client.patch(
            url, {"approvalMode": "auto_review"}, content_type="application/json"
        )

        self.assertEqual(response.status_code, 200, response.content)
        supervisor.get.assert_called_once_with(self.session.id)
        supervisor.get.return_value.choose_preferences.assert_called_once_with(
            Preferences(
                self.agent.model or None, self.agent.reasoning_effort or None, "auto_review"
            )
        )

    @patch("agents.runtime.service.supervisor")
    def test_a_new_conversation_per_task_does_not_touch_the_open_one(self, supervisor):
        url = f"/api/v1/projects/{self.project.id}/agents/{self.agent.id}/"

        response = self.client.patch(
            url, {"newConversationPerTask": True}, content_type="application/json"
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.json()["newConversationPerTask"])
        self.agent.refresh_from_db()
        self.assertTrue(self.agent.new_conversation_per_task)
        supervisor.submit.assert_not_called()

    @patch("agents.runtime.service.supervisor")
    def test_the_open_conversation_gets_the_preferences_saved_last(self, supervisor):
        # This request saved the automatic review, and another one went back to asking.
        self.agent.approval_mode = "auto_review"

        apply_preferences(self.agent)

        [preferences] = supervisor.get.return_value.choose_preferences.call_args.args
        self.assertEqual(preferences.approval_mode, "ask")

    @patch("agents.runtime.service.supervisor")
    def test_a_message_takes_the_preferences_saved_while_the_provider_opened(self, supervisor):
        Session.objects.filter(id=self.session.id).update(provider_session_id="thread-1")
        Repository.objects.filter(id=self.repository.id).update(
            local_path=str(Path(__file__).parent)
        )
        provider = MagicMock()
        supervisor.get.return_value = None

        def connect(*_args):
            Agent.objects.filter(id=self.agent.id).update(approval_mode="auto_review")
            return provider, False

        supervisor.connect.side_effect = connect

        send_instruction(
            **self.scope, session_id=self.session.id, instruction="Go", command_id=uuid.uuid4()
        )

        self.assertEqual(provider.send.call_args.args[-1].approval_mode, "auto_review")

    @patch("agents.runtime.service.supervisor")
    def test_preferences_changed_during_the_provider_checks_count(self, supervisor):
        end_session(self.session)

        def check():
            Agent.objects.filter(id=self.agent.id).update(approval_mode="auto_review")
            return MagicMock(available=True, authenticated=True)

        session_provider = MagicMock()
        supervisor.connect.side_effect = lambda _id, create, _start: (create(), True)
        Repository.objects.filter(id=self.repository.id).update(
            local_path=str(Path(__file__).parent)
        )

        with replaced_provider("Codex", availability=check, session_provider=session_provider):
            start_session(**self.scope, instruction="Go", command_id=uuid.uuid4())
        preferences = session_provider.call_args.args[-1]

        self.assertEqual(preferences.approval_mode, "auto_review")

    def test_session_without_a_connected_process_can_be_cancelled(self):
        cancel_session(**self.scope, session_id=self.session.id, command_id=uuid.uuid4())

        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.CANCELLED)

    def test_finished_session_cannot_be_cancelled(self):
        cancel_session(**self.scope, session_id=self.session.id, command_id=uuid.uuid4())

        with self.assertRaisesMessage(ValidationError, "already finished"):
            cancel_session(**self.scope, session_id=self.session.id, command_id=uuid.uuid4())
