import asyncio
import uuid
from concurrent.futures import Future
from pathlib import Path
from unittest.mock import AsyncMock, patch

from asgiref.sync import async_to_sync
from django.core.exceptions import ValidationError
from django.test import TransactionTestCase
from django.utils import timezone

from agents.models import (
    Agent,
    Approval,
    Event,
    Message,
    MessageStatus,
    Repository,
    RuntimeStatus,
    Session,
)
from agents.runtime.recovery import RecoverBeforeFirstRequest, recover_interrupted_sessions
from agents.runtime.service import (
    cancel_session,
    close_idle_sessions,
    reopen_session,
    resume_session,
    send_instruction,
    start_session,
    stop_session,
)
from agents.runtime.supervisor import RuntimeSupervisor
from agents.services.event_writer import EventInput, append_events

from .factories import create_domain

MOCK_CODEX = str(Path(__file__).with_name("mock_codex_app_server.py"))


class HeldSupervisor(RuntimeSupervisor):
    """Keeps the commands until `run`, in the same order and in the thread of the test."""

    def __init__(self):
        super().__init__()
        self.coroutines = []

    def submit(self, provider, coroutine):
        self.coroutines.append(coroutine)

    def run(self):
        async def run_all():
            await asyncio.wait_for(asyncio.gather(*self.coroutines), timeout=10)

        async_to_sync(run_all)()
        self.coroutines = []


class RecoveryTestCase(TransactionTestCase):
    def setUp(self):
        self.project, self.repository, self.agent, self.session = create_domain()
        Agent.objects.filter(id=self.agent.id).update(provider="Codex")
        Repository.objects.filter(id=self.repository.id).update(
            local_path=str(Path(__file__).parent)
        )
        self.set_session(RuntimeStatus.WAITING_FOR_INPUT, provider_session_id="thread-1")

    def set_session(self, status, **fields):
        Session.objects.filter(id=self.session.id).update(
            provider="Codex", origin="live", status=status, **fields
        )
        self.session.refresh_from_db()

    def scope(self):
        return {
            "project_id": self.project.id,
            "agent_id": self.agent.id,
            "session_id": self.session.id,
        }

    def add_event(self, event_type, payload):
        append_events(
            **self.scope(),
            events=[EventInput(type=event_type, occurred_at=timezone.now(), payload=payload)],
        )

    def events(self, event_type):
        return Event.objects.filter(session=self.session, type=event_type).order_by(
            "session_sequence"
        )

    def status(self):
        self.session.refresh_from_db()
        return self.session.status


class ReconnectTests(RecoveryTestCase):
    def setUp(self):
        super().setUp()
        self.supervisor = HeldSupervisor()
        self.addCleanup(self.supervisor.close)
        for target, replacement in (
            ("agents.runtime.service.supervisor", self.supervisor),
            ("agents.runtime.codex_cli.find_executable", lambda _name: MOCK_CODEX),
        ):
            patcher = patch(target, replacement)
            patcher.start()
            self.addCleanup(patcher.stop)

    def send(self, instruction):
        send_instruction(**self.scope(), instruction=instruction, command_id=uuid.uuid4())

    def resume(self):
        resume_session(**self.scope(), instruction="Go", command_id=uuid.uuid4())

    def start(self):
        with patch("agents.runtime.service._require_available_provider"):
            return start_session(
                project_id=self.project.id,
                agent_id=self.agent.id,
                instruction="Go",
                command_id=uuid.uuid4(),
            )

    def messages(self):
        return [
            (event.payload["role"], event.payload["content"])
            for event in self.events("message.created")
        ]

    def test_instruction_reopens_the_conversation_after_a_restart(self):
        for status in (RuntimeStatus.WAITING_FOR_INPUT, RuntimeStatus.DISCONNECTED):
            with self.subTest(status=status):
                self.supervisor._providers.clear()
                self.set_session(status)
                self.send("Continue")
                self.supervisor.run()

                self.assertEqual(self.status(), RuntimeStatus.WAITING_FOR_INPUT)
                self.assertEqual(self.session.provider_session_id, "thread-1")
                self.assertEqual(
                    self.messages()[-2:],
                    [("user", "Continue"), ("assistant", "Mock Codex response")],
                )
        self.assertEqual(self.events("session.resumed").count(), 2)

    def test_two_instructions_at_once_use_one_process_and_keep_their_order(self):
        self.send("First")
        provider = self.supervisor.get(self.session.id)
        self.send("Second")
        self.assertIs(self.supervisor.get(self.session.id), provider)
        self.supervisor.run()

        self.assertEqual(self.events("session.resumed").count(), 1)
        self.assertEqual(
            [content for role, content in self.messages() if role == "user"], ["First", "Second"]
        )
        self.assertEqual(len(self.messages()), 4)

    def test_accepts_instructions_while_it_reconnects(self):
        self.send("First")
        self.set_session(RuntimeStatus.STARTING)
        self.send("Second")
        self.supervisor.run()

        self.assertEqual(self.status(), RuntimeStatus.WAITING_FOR_INPUT)

    def test_failed_reconnection_says_why_and_can_be_tried_again(self):
        with patch(
            "agents.runtime.codex_app_server.CodexAppServerProvider._open",
            AsyncMock(side_effect=RuntimeError("Codex is not signed in.")),
        ):
            self.send("Continue")
            self.supervisor.run()
        self.assertEqual(self.status(), RuntimeStatus.DISCONNECTED)
        self.assertEqual(
            self.events("session.failed").get().payload["message"], "Codex is not signed in."
        )

        self.send("Try again")
        self.supervisor.run()
        self.assertEqual(self.status(), RuntimeStatus.WAITING_FOR_INPUT)

    def test_reconnection_without_codex_says_that_it_is_not_installed(self):
        with patch("agents.runtime.codex_cli.find_executable", return_value=None):
            self.send("Continue")
            self.supervisor.run()

        self.assertEqual(self.status(), RuntimeStatus.DISCONNECTED)
        self.assertEqual(
            self.events("session.failed").get().payload["message"], "Codex is not installed."
        )

    def test_conversation_continues_after_a_failed_turn(self):
        self.send("invalid json")
        self.supervisor.run()
        self.assertEqual(self.status(), RuntimeStatus.DISCONNECTED)

        self.send("Try again")
        self.supervisor.run()
        self.assertEqual(self.status(), RuntimeStatus.WAITING_FOR_INPUT)
        self.assertEqual(self.events("session.resumed").count(), 2)

    def test_discards_a_queued_message_when_it_cannot_reconnect(self):
        with patch(
            "agents.runtime.codex_app_server.CodexAppServerProvider._open",
            AsyncMock(side_effect=RuntimeError("Codex is not signed in.")),
        ):
            self.send("First")
            self.send("Second")
            self.supervisor.run()

        self.assertEqual(self.status(), RuntimeStatus.DISCONNECTED)
        second = Message.objects.get(session=self.session, content="Second")
        self.assertEqual(second.status, MessageStatus.DISCARDED)
        self.assertEqual(
            self.events("message.status_changed").get().payload,
            {"messageEventId": str(second.event_id), "status": "discarded", "reason": "failed"},
        )

    def test_only_a_working_agent_can_be_stopped(self):
        with self.assertRaisesMessage(ValidationError, "not working"):
            stop_session(**self.scope())

    def test_closes_idle_conversations_but_not_a_working_agent(self):
        scope = {"project_id": self.project.id, "agent_id": self.agent.id}
        self.set_session(RuntimeStatus.RUNNING)
        close_idle_sessions(**scope)
        self.assertEqual(self.status(), RuntimeStatus.RUNNING)

        self.set_session(RuntimeStatus.DISCONNECTED)
        close_idle_sessions(**scope)
        self.assertEqual(self.status(), RuntimeStatus.CANCELLED)

    def test_a_conversation_that_closes_with_an_error_does_not_block_removing_the_agent(self):
        closing = Future()
        closing.set_exception(RuntimeError("The process was already gone."))
        with patch("agents.runtime.service.cancel_session", return_value=closing) as cancel:
            close_idle_sessions(project_id=self.project.id, agent_id=self.agent.id)
        cancel.assert_called_once()

    def test_closes_the_conversations_of_a_project_at_once(self):
        other = Agent.objects.create(project=self.project, name="Other", provider="Codex")
        Session.objects.create(
            project=self.project,
            agent=other,
            provider="Codex",
            status=RuntimeStatus.WAITING_FOR_INPUT,
            started_at=timezone.now(),
        )
        futures = []

        def cancel(**_scope):
            # None of them ends until all of them were asked to.
            futures.append(Future())
            if len(futures) == 2:
                for future in futures:
                    future.set_result(None)
            return futures[-1]

        with (
            patch("agents.runtime.service.cancel_session", side_effect=cancel),
            patch("agents.runtime.service.CLOSE_TIMEOUT_SECONDS", 0.1),
        ):
            close_idle_sessions(project_id=self.project.id)
        self.assertEqual(len(futures), 2)

    def test_starts_in_the_folder_that_the_project_got_during_the_checks(self):
        self.set_session(RuntimeStatus.CANCELLED, ended_at=timezone.now())
        folder = str(Path(__file__).parent.parent)

        def change_folder(_agent):
            Repository.objects.filter(id=self.repository.id).update(local_path=folder)

        with patch("agents.runtime.service._require_available_provider", change_folder):
            session = start_session(
                project_id=self.project.id,
                agent_id=self.agent.id,
                instruction="Go",
                command_id=uuid.uuid4(),
            )
        self.assertEqual(self.supervisor.get(session.id).cwd, Path(folder).resolve())
        self.supervisor.run()

    def test_finished_session_does_not_reopen_on_its_own(self):
        self.set_session(RuntimeStatus.CANCELLED, ended_at=timezone.now())

        with self.assertRaisesMessage(ValidationError, "cannot accept instructions"):
            self.send("Continue")

    def test_session_cannot_be_resumed_twice_at_once(self):
        self.set_session(RuntimeStatus.FAILED, ended_at=timezone.now())
        self.resume()
        with self.assertRaisesMessage(ValidationError, "already connected"):
            self.resume()
        self.supervisor.run()

        self.supervisor.get(self.session.id).finished = True
        self.resume()
        self.supervisor.run()
        self.assertEqual(self.events("session.resumed").count(), 2)

    def test_old_session_does_not_resume_while_the_agent_has_another_active(self):
        self.set_session(RuntimeStatus.CANCELLED, ended_at=timezone.now())
        active = Session.objects.create(
            project=self.project,
            agent=self.agent,
            provider="Codex",
            provider_session_id="thread-2",
            status=RuntimeStatus.WAITING_FOR_INPUT,
            started_at=timezone.now(),
        )

        with self.assertRaisesMessage(ValidationError, "already has an open conversation"):
            self.resume()
        self.assertEqual(self.status(), RuntimeStatus.CANCELLED)
        self.assertIsNone(self.supervisor.get(self.session.id))

        # The active one still continues.
        send_instruction(
            **{**self.scope(), "session_id": active.id}, instruction="Go", command_id=uuid.uuid4()
        )
        self.supervisor.run()
        active.refresh_from_db()
        self.assertEqual(active.status, RuntimeStatus.WAITING_FOR_INPUT)

    def test_a_conversation_of_the_history_continues_with_its_own_thread(self):
        self.set_session(RuntimeStatus.CANCELLED, ended_at=timezone.now())
        current = Session.objects.create(
            project=self.project,
            agent=self.agent,
            provider="Codex",
            origin="live",
            provider_session_id="thread-2",
            status=RuntimeStatus.WAITING_FOR_INPUT,
            started_at=timezone.now(),
        )

        reopen_session(**self.scope())
        self.assertIsNone(self.supervisor.get(self.session.id))
        self.send("Continue")
        self.supervisor.run()

        current.refresh_from_db()
        self.assertEqual(current.status, RuntimeStatus.CANCELLED)
        self.assertEqual(self.status(), RuntimeStatus.WAITING_FOR_INPUT)
        # A new thread of the mock has another id.
        self.assertEqual(self.session.provider_session_id, "thread-1")
        self.assertEqual(
            self.messages(), [("user", "Continue"), ("assistant", "Mock Codex response")]
        )

    def test_says_that_codex_no_longer_keeps_the_conversation(self):
        self.set_session(
            RuntimeStatus.CANCELLED,
            ended_at=timezone.now(),
            provider_session_id="thread-deleted",
        )
        reopen_session(**self.scope())
        self.send("Continue")
        self.supervisor.run()

        self.assertEqual(self.status(), RuntimeStatus.DISCONNECTED)
        failure = self.events("session.failed").get()
        self.assertIn("Codex no longer keeps this conversation", failure.payload["message"])

    def test_resumed_session_is_active_before_its_provider_opens(self):
        self.set_session(RuntimeStatus.CANCELLED, ended_at=timezone.now())
        self.resume()

        self.assertEqual(self.status(), RuntimeStatus.STARTING)
        self.assertIsNone(self.session.ended_at)
        with self.assertRaisesMessage(ValidationError, "already has an open conversation"):
            self.start()
        self.supervisor.run()
        self.assertEqual(self.status(), RuntimeStatus.WAITING_FOR_INPUT)

    def test_session_whose_provider_is_still_closing_stays_closed(self):
        self.send("Go")
        self.set_session(RuntimeStatus.CANCELLED, ended_at=timezone.now())

        with self.assertRaisesMessage(ValidationError, "already connected"):
            self.resume()
        self.assertEqual(self.status(), RuntimeStatus.CANCELLED)
        self.supervisor.run()

    def test_session_left_open_by_a_restart_can_be_cancelled_to_start_another(self):
        self.set_session(RuntimeStatus.RUNNING)
        recover_interrupted_sessions()
        self.assertEqual(self.status(), RuntimeStatus.DISCONNECTED)
        with self.assertRaisesMessage(ValidationError, "already has an open conversation"):
            self.start()

        cancel_session(**self.scope(), command_id=uuid.uuid4())
        session = self.start()
        self.supervisor.run()

        self.assertEqual(self.status(), RuntimeStatus.CANCELLED)
        session.refresh_from_db()
        self.assertEqual(session.status, RuntimeStatus.WAITING_FOR_INPUT)

    def test_provider_ends_even_when_its_failure_cannot_be_saved(self):
        self.send("Go")
        provider = self.supervisor.get(self.session.id)
        with (
            patch("agents.runtime.base.append_events", side_effect=RuntimeError("Disk full")),
            self.assertRaisesMessage(RuntimeError, "Disk full"),
        ):
            self.supervisor.run()

        self.assertTrue(provider.finished)
        self.assertIsNone(self.supervisor.get(self.session.id))


class InterruptedSessionsTests(RecoveryTestCase):
    def test_interrupted_session_waits_for_the_user(self):
        self.add_event(
            "approval.requested",
            {"approvalId": str(uuid.uuid4()), "title": "Allow Bash?", "summary": "Run tests"},
        )
        self.set_session(RuntimeStatus.WAITING_FOR_APPROVAL)
        recover_interrupted_sessions()

        self.assertEqual(self.status(), RuntimeStatus.DISCONNECTED)
        self.assertFalse(Approval.objects.filter(session=self.session, status="pending").exists())
        self.assertIn("Send a message", self.events("activity.reported").last().payload["summary"])

    def test_other_interrupted_sessions_end(self):
        cases = (
            (RuntimeStatus.CANCELLING, "thread-1", RuntimeStatus.CANCELLED),
            (RuntimeStatus.STARTING, "", RuntimeStatus.FAILED),
            (RuntimeStatus.WAITING_FOR_INPUT, "", RuntimeStatus.FAILED),
        )
        for status, provider_session_id, expected in cases:
            with self.subTest(status=status):
                self.set_session(status, provider_session_id=provider_session_id)
                recover_interrupted_sessions()
                self.assertEqual(self.status(), expected)

    def test_leaves_idle_connected_and_simulated_sessions_alone(self):
        events = Event.objects.count()
        recover_interrupted_sessions()

        self.set_session(RuntimeStatus.RUNNING)
        with patch("agents.runtime.recovery.supervisor") as supervisor:
            supervisor.get.return_value = object()
            recover_interrupted_sessions()

        Session.objects.filter(id=self.session.id).update(origin="simulated")
        recover_interrupted_sessions()
        self.assertEqual(Event.objects.count(), events)

    def test_recovers_once_before_the_first_request(self):
        application = AsyncMock()
        wrapped = RecoverBeforeFirstRequest(application)
        statuses = []

        async def scenario():
            await wrapped({"type": "lifespan"}, None, None)
            statuses.append(recover.call_count)
            await asyncio.gather(*(wrapped({"type": "http"}, None, None) for _ in range(3)))
            statuses.append(recover.call_count)

        with patch("agents.runtime.recovery.recover_interrupted_sessions") as recover:
            async_to_sync(scenario)()

        self.assertEqual(statuses, [0, 1])
        self.assertEqual(application.await_count, 4)
