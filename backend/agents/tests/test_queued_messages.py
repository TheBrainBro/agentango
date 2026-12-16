import asyncio
import uuid
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from asgiref.sync import async_to_sync, sync_to_async
from django.core.exceptions import ValidationError
from django.http import Http404
from django.test import TestCase, TransactionTestCase
from django.utils import timezone

from agents.models import (
    Agent,
    Event,
    Message,
    MessageStatus,
    Project,
    Repository,
    RuntimeStatus,
    Session,
)
from agents.runtime.claude_code import ClaudeCodeProvider
from agents.runtime.codex_app_server import CodexAppServerProvider
from agents.runtime.preferences import Preferences
from agents.runtime.recovery import recover_interrupted_sessions
from agents.services.event_writer import EventInput, append_events
from agents.services.queued_messages import (
    discard_messages,
    receive_message,
    withdraw_message,
)

from .factories import create_domain
from .test_claude_code import FakeClaudeClient

MOCK_CODEX = str(Path(__file__).with_name("mock_codex_app_server.py"))


def queued_message(scope, content, *, queued=True):
    """Record a message of the user, which waits for its turn if `queued`."""
    payload = {"role": "user", "content": content, "commandId": str(uuid.uuid4())}
    if queued:
        payload["queued"] = True
    (event,) = append_events(
        **scope,
        events=[EventInput(type="message.created", occurred_at=timezone.now(), payload=payload)],
    )
    return event


class QueuedMessageServiceTests(TestCase):
    def setUp(self):
        self.project, _repository, self.agent, self.session = create_domain()
        self.scope = {
            "project_id": self.project.id,
            "agent_id": self.agent.id,
            "session_id": self.session.id,
        }

    def status(self, event):
        return Message.objects.get(event=event).status

    def test_only_a_message_sent_while_the_agent_works_waits(self):
        self.assertEqual(self.status(queued_message(self.scope, "Now", queued=False)), "delivered")
        self.assertEqual(self.status(queued_message(self.scope, "Later")), "queued")

    def test_the_user_withdraws_a_message_before_the_agent_receives_it(self):
        event = queued_message(self.scope, "Later")

        withdraw_message(**self.scope, event_id=event.id, command_id=uuid.uuid4())

        self.assertEqual(self.status(event), MessageStatus.WITHDRAWN)
        self.assertFalse(receive_message(**self.scope, event_id=event.id))

    def test_a_message_that_the_agent_received_cannot_be_withdrawn(self):
        event = queued_message(self.scope, "Later")
        self.assertTrue(receive_message(**self.scope, event_id=event.id))

        with self.assertRaisesMessage(ValidationError, "already received"):
            withdraw_message(**self.scope, event_id=event.id, command_id=uuid.uuid4())
        self.assertEqual(self.status(event), MessageStatus.DELIVERED)

    def test_a_discarded_message_cannot_be_withdrawn(self):
        event = queued_message(self.scope, "Later")
        discard_messages(**self.scope, reason="stopped")

        with self.assertRaisesMessage(ValidationError, "no longer waits"):
            withdraw_message(**self.scope, event_id=event.id, command_id=uuid.uuid4())

    def test_a_message_of_another_project_is_not_found(self):
        other_project, _repository, other_agent, other_session = create_domain("Beta")
        event = queued_message(
            {
                "project_id": other_project.id,
                "agent_id": other_agent.id,
                "session_id": other_session.id,
            },
            "Later",
        )

        with self.assertRaises(Http404):
            withdraw_message(**self.scope, event_id=event.id, command_id=uuid.uuid4())
        self.assertEqual(self.status(event), MessageStatus.QUEUED)

    def test_discards_only_the_messages_that_it_is_given(self):
        first = queued_message(self.scope, "First")
        second = queued_message(self.scope, "Second")
        received = queued_message(self.scope, "Received")
        receive_message(**self.scope, event_id=received.id)

        discard_messages(**self.scope, reason="failed", event_ids=[first.id, received.id])

        self.assertEqual(self.status(first), MessageStatus.DISCARDED)
        self.assertEqual(self.status(second), MessageStatus.QUEUED)
        # The agent received it for a turn that did not run.
        self.assertEqual(self.status(received), MessageStatus.DISCARDED)

    def test_a_status_change_needs_a_message_that_can_have_it(self):
        event = queued_message(self.scope, "Later")
        invalid = [
            {"messageEventId": str(event.id), "status": "queued"},
            {"messageEventId": str(event.id), "status": "discarded"},
            {"messageEventId": str(event.id), "status": "discarded", "reason": "bored"},
            {"messageEventId": "not-an-id", "status": "delivered"},
        ]
        for payload in invalid:
            with self.subTest(payload=payload), self.assertRaises(ValidationError):
                append_events(
                    **self.scope,
                    events=[
                        EventInput(
                            type="message.status_changed",
                            occurred_at=timezone.now(),
                            payload=payload,
                        )
                    ],
                )
        withdraw_message(**self.scope, event_id=event.id, command_id=uuid.uuid4())
        with self.assertRaises(ValidationError):
            append_events(
                **self.scope,
                events=[
                    EventInput(
                        type="message.status_changed",
                        occurred_at=timezone.now(),
                        payload={"messageEventId": str(event.id), "status": "delivered"},
                    )
                ],
            )

    def test_only_a_message_of_the_user_can_wait(self):
        with self.assertRaises(ValidationError):
            append_events(
                **self.scope,
                events=[
                    EventInput(
                        type="message.created",
                        occurred_at=timezone.now(),
                        payload={
                            "role": "assistant",
                            "content": "Hi",
                            "commandId": "",
                            "queued": True,
                        },
                    )
                ],
            )


class QueuedMessageApiTests(TestCase):
    def setUp(self):
        self.project, _repository, self.agent, self.session = create_domain()
        self.scope = {
            "project_id": self.project.id,
            "agent_id": self.agent.id,
            "session_id": self.session.id,
        }

    def withdraw(self, event_id, command_id=None):
        return self.client.post(
            f"/api/v1/projects/{self.project.id}/sessions/{self.session.id}"
            f"/messages/{event_id}/withdraw/",
            {"commandId": str(command_id or uuid.uuid4())},
            content_type="application/json",
            HTTP_ORIGIN="http://127.0.0.1:5173",
        )

    def test_withdraws_a_queued_message(self):
        event = queued_message(self.scope, "Later")
        command_id = uuid.uuid4()

        response = self.withdraw(event.id, command_id)

        self.assertEqual(response.status_code, 202)
        change = Event.objects.get(type="message.status_changed")
        self.assertEqual(change.command_id, str(command_id))
        self.assertEqual(change.payload, {"messageEventId": str(event.id), "status": "withdrawn"})
        listed = self.client.get(f"/api/v1/projects/{self.project.id}/messages/").json()
        self.assertEqual(listed["results"][0]["status"], "withdrawn")

    def test_says_when_the_agent_already_received_it(self):
        event = queued_message(self.scope, "Now", queued=False)

        response = self.withdraw(event.id)

        self.assertEqual(response.status_code, 422)
        self.assertIn("already received", response.json()["error"]["message"])

    def test_an_unknown_message_is_not_found(self):
        response = self.withdraw(uuid.uuid4())

        self.assertEqual(response.status_code, 404)


class RecoveryTests(TestCase):
    def test_a_restart_discards_the_messages_that_waited(self):
        project, _repository, agent, session = create_domain()
        Session.objects.filter(id=session.id).update(
            provider="Codex", origin="live", status=RuntimeStatus.RUNNING
        )
        scope = {"project_id": project.id, "agent_id": agent.id, "session_id": session.id}
        waiting = queued_message(scope, "Later")
        received = queued_message(scope, "Now", queued=False)

        recover_interrupted_sessions()

        self.assertEqual(Message.objects.get(event=waiting).status, MessageStatus.DISCARDED)
        self.assertEqual(Message.objects.get(event=received).status, MessageStatus.DELIVERED)
        change = Event.objects.get(type="message.status_changed")
        self.assertEqual(change.payload["reason"], "restarted")


class QueueScenarios:
    """The same queue with every provider. Subclasses say how a turn lasts and how it ends."""

    # A turn that ends by itself in a moment, or with `finish_long_turn`.
    long_turn = ""
    # A turn that only Stop ends.
    endless_turn = ""

    def provider_class(self):
        raise NotImplementedError

    def finish_long_turn(self):
        pass

    def setUp(self):
        self.project = Project.objects.create(name="Queue test", slug="queue-test")
        self.repository = Repository.objects.create(
            project=self.project, name="agentango", local_path=str(Path(__file__).parents[3])
        )
        self.agent = Agent.objects.create(
            project=self.project,
            repository=self.repository,
            name="Queue agent",
            provider=self.provider_name,
        )
        self.session = Session.objects.create(
            project=self.project,
            agent=self.agent,
            provider=self.provider_name,
            status=RuntimeStatus.STARTING,
            started_at=timezone.now(),
        )
        self.provider = self.new_provider()

    def scope(self):
        return {
            "project_id": self.project.id,
            "agent_id": self.agent.id,
            "session_id": self.session.id,
        }

    async def until(self, condition):
        deadline = timezone.now() + timedelta(seconds=5)
        while not await sync_to_async(condition)():
            if timezone.now() > deadline:
                self.fail("It never happened.")
            await asyncio.sleep(0.01)

    async def working(self):
        await self.until(lambda: self.provider.turn_running)

    async def recorded(self, content):
        await self.until(Message.objects.filter(session=self.session, content=content).exists)
        return await Message.objects.aget(session=self.session, content=content)

    def message(self, content):
        return Message.objects.get(session=self.session, content=content)

    def turns(self):
        """How many turns began."""
        return Event.objects.filter(
            session=self.session, type="session.status_changed", payload__status="running"
        ).count()

    def reasons(self):
        changes = Event.objects.filter(session=self.session, type="message.status_changed")
        return [change.payload.get("reason") for change in changes.order_by("session_sequence")]

    def test_a_message_sent_during_a_turn_waits_and_then_runs(self):
        async def scenario():
            first = asyncio.create_task(self.provider.start(self.long_turn, "command-1"))
            await self.working()
            second = asyncio.create_task(self.provider.send("second", "command-2", Preferences()))
            message = await self.recorded("second")
            self.assertEqual(message.status, MessageStatus.QUEUED)
            self.finish_long_turn()
            await asyncio.wait_for(asyncio.gather(first, second), timeout=5)

        async_to_sync(scenario)()

        self.assertEqual(self.message("second").status, MessageStatus.DELIVERED)
        self.assertEqual(self.turns(), 2)
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)

    def test_a_message_sent_while_the_agent_is_free_does_not_wait(self):
        async def scenario():
            await self.provider.start("first", "command-1")
            await self.provider.send("second", "command-2", Preferences())

        async_to_sync(scenario)()

        self.assertEqual(self.message("second").status, MessageStatus.DELIVERED)
        self.assertFalse(Event.objects.filter(type="message.status_changed").exists())

    def test_a_withdrawn_message_never_reaches_the_agent(self):
        async def scenario():
            first = asyncio.create_task(self.provider.start(self.long_turn, "command-1"))
            await self.working()
            second = asyncio.create_task(self.provider.send("second", "command-2", Preferences()))
            message = await self.recorded("second")
            await sync_to_async(withdraw_message)(
                **self.scope(), event_id=message.event_id, command_id=uuid.uuid4()
            )
            self.finish_long_turn()
            await asyncio.wait_for(asyncio.gather(first, second), timeout=5)

        async_to_sync(scenario)()

        self.assertEqual(self.message("second").status, MessageStatus.WITHDRAWN)
        self.assertEqual(self.turns(), 1)
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, RuntimeStatus.WAITING_FOR_INPUT)

    def test_stop_discards_the_waiting_messages_and_not_the_next_ones(self):
        async def scenario():
            first = asyncio.create_task(self.provider.start(self.endless_turn, "command-1"))
            await self.working()
            waiting = [
                asyncio.create_task(self.provider.send(text, f"command-{text}", Preferences()))
                for text in ("second", "third")
            ]
            await self.recorded("third")
            await self.provider.stop()
            # Sent after Stop, so it runs.
            after = asyncio.create_task(self.provider.send("fourth", "command-4", Preferences()))
            await asyncio.wait_for(asyncio.gather(first, *waiting, after), timeout=5)

        async_to_sync(scenario)()

        self.assertEqual(self.message("second").status, MessageStatus.DISCARDED)
        self.assertEqual(self.message("third").status, MessageStatus.DISCARDED)
        self.assertEqual(self.message("fourth").status, MessageStatus.DELIVERED)
        self.assertEqual(self.reasons()[:2], ["stopped", "stopped"])
        self.assertEqual(self.turns(), 2)

    def test_ending_the_conversation_discards_the_waiting_messages(self):
        async def scenario():
            first = asyncio.create_task(self.provider.start(self.endless_turn, "command-1"))
            await self.working()
            second = asyncio.create_task(self.provider.send("second", "command-2", Preferences()))
            await self.recorded("second")
            await self.provider.cancel()
            await asyncio.wait_for(asyncio.gather(first, second), timeout=5)

        async_to_sync(scenario)()

        self.assertEqual(self.message("second").status, MessageStatus.DISCARDED)
        self.assertEqual(self.reasons(), ["cancelled"])

    def test_a_failed_turn_discards_the_waiting_messages(self):
        async def scenario():
            first = asyncio.create_task(self.provider.start(self.long_turn, "command-1"))
            await self.working()
            waiting = [
                asyncio.create_task(self.provider.send(text, f"command-{text}", Preferences()))
                for text in ("second", "third")
            ]
            await self.recorded("third")
            # The turn of the second message fails before it begins.
            with patch.object(
                self.provider_class(), "_use_preferences", side_effect=RuntimeError("Gone.")
            ):
                self.finish_long_turn()
                await asyncio.wait_for(asyncio.gather(first, *waiting), timeout=5)

        async_to_sync(scenario)()

        self.assertEqual(self.message("second").status, MessageStatus.DISCARDED)
        self.assertEqual(self.message("third").status, MessageStatus.DISCARDED)
        self.assertEqual(self.reasons(), ["failed", "failed"])
        self.assertTrue(Event.objects.filter(type="session.failed").exists())


class ClaudeCodeQueueTests(QueueScenarios, TransactionTestCase):
    provider_name = "Claude Code"
    long_turn = "wait"
    endless_turn = "wait"

    def setUp(self):
        client = patch("agents.runtime.claude_code.ClaudeSDKClient", FakeClaudeClient)
        client.start()
        self.addCleanup(client.stop)
        super().setUp()

    def provider_class(self):
        return ClaudeCodeProvider

    def new_provider(self):
        return ClaudeCodeProvider(
            self.session.id, self.project.id, self.agent.id, self.repository.local_path
        )

    def finish_long_turn(self):
        self.provider.client.waiting_ends.set()


class CodexQueueTests(QueueScenarios, TransactionTestCase):
    provider_name = "Codex"
    long_turn = "take a while"
    endless_turn = "wait for cancellation"

    def provider_class(self):
        return CodexAppServerProvider

    def new_provider(self):
        return CodexAppServerProvider(
            self.session.id,
            self.project.id,
            self.agent.id,
            self.repository.local_path,
            executable=MOCK_CODEX,
        )
