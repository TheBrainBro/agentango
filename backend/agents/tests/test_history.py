import uuid
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from asgiref.sync import async_to_sync
from claude_agent_sdk import ResultError
from django.core.exceptions import ValidationError
from django.test import TestCase
from django.utils import timezone

from agents.api.views import BOOTSTRAP_EVENTS
from agents.models import Agent, Event, Repository, RuntimeStatus, Session
from agents.runtime.claude_code import ClaudeCodeProvider
from agents.runtime.service import reopen_session
from agents.services.event_writer import EventInput, append_events

from .factories import create_domain, end_session
from .test_claude_code import FakeClaudeClient
from .test_processes import ProcessTestCase


class HistoryTestCase(TestCase):
    def setUp(self):
        self.project, self.repository, self.agent, self.old = create_domain()
        self.path = f"/api/v1/projects/{self.project.id}"
        Repository.objects.filter(id=self.repository.id).update(
            local_path=str(Path(__file__).parent)
        )
        Agent.objects.filter(id=self.agent.id).update(provider="Claude Code")
        Session.objects.filter(id=self.old.id).update(
            provider="Claude Code", origin="live", provider_session_id="old"
        )
        end_session(self.old)
        self.current = self.add_session(status=RuntimeStatus.WAITING_FOR_INPUT)

    def add_session(self, agent=None, **fields):
        agent = agent or self.agent
        return Session.objects.create(
            project=agent.project,
            agent=agent,
            provider="Claude Code",
            origin="live",
            started_at=timezone.now(),
            **{"provider_session_id": str(uuid.uuid4()), **fields},
        )

    def append(self, session, *events):
        append_events(
            project_id=session.project_id,
            agent_id=session.agent_id,
            session_id=session.id,
            events=[
                EventInput(type=event_type, occurred_at=timezone.now(), payload=payload)
                for event_type, payload in events
            ],
        )

    def say(self, session, *messages):
        self.append(
            session,
            *[
                ("message.created", {"role": role, "content": content, "commandId": "1"})
                for role, content in messages
            ],
        )

    def bootstrap(self):
        return self.client.get(f"{self.path}/bootstrap/").json()


class BootstrapTests(HistoryTestCase):
    def test_loads_only_the_current_conversation_of_each_agent(self):
        self.say(self.old, ("user", "Old task"))
        self.say(self.current, ("user", "New task"))

        loaded = self.bootstrap()

        self.assertEqual([item["id"] for item in loaded["sessions"]], [str(self.current.id)])
        self.assertEqual([event["content"] for event in loaded["events"]], ["New task"])

    def test_without_an_open_conversation_the_current_one_is_the_last_that_ended(self):
        now = timezone.now()
        Session.objects.filter(id=self.old.id).update(ended_at=now)
        Session.objects.filter(id=self.current.id).update(
            status=RuntimeStatus.CANCELLED, ended_at=now - timedelta(minutes=1)
        )

        self.assertEqual([item["id"] for item in self.bootstrap()["sessions"]], [str(self.old.id)])

    def test_a_busy_agent_does_not_push_out_the_conversation_of_another(self):
        other = Agent.objects.create(
            project=self.project, repository=self.repository, name="Busy", provider="Claude Code"
        )
        busy = self.add_session(other, status=RuntimeStatus.RUNNING)
        self.say(self.current, ("user", "New task"))
        steps = [("activity.reported", {"summary": "Step"})] * (BOOTSTRAP_EVENTS + 5)
        self.append(busy, *steps)

        events = self.bootstrap()["events"]

        self.assertEqual(events[0]["content"], "New task")
        self.assertEqual(len(events), BOOTSTRAP_EVENTS + 1)


class SessionListTests(HistoryTestCase):
    def test_says_what_the_user_asked_first(self):
        self.say(self.old, ("user", "x" * 500), ("assistant", "Done"), ("user", "Another"))

        response = self.client.get(f"{self.path}/sessions/?agentId={self.agent.id}")

        messages = {item["id"]: item["firstMessage"] for item in response.json()["results"]}
        self.assertEqual(messages[str(self.current.id)], "")
        self.assertEqual(len(messages[str(self.old.id)]), 200)
        self.assertTrue(messages[str(self.old.id)].startswith("xxx"))

    def test_says_how_many_images_a_first_message_without_text_had(self):
        images = [{"id": str(uuid.uuid4()), "name": "a.png", "mediaType": "image/png", "size": 1}]
        for session, attachments in ((self.old, images), (self.current, images * 2)):
            self.append(
                session,
                (
                    "message.created",
                    {"role": "user", "content": "", "commandId": "1", "attachments": attachments},
                ),
            )

        response = self.client.get(f"{self.path}/sessions/?agentId={self.agent.id}")

        messages = {item["id"]: item["firstMessage"] for item in response.json()["results"]}
        self.assertEqual(messages[str(self.old.id)], "Image")
        self.assertEqual(messages[str(self.current.id)], "2 images")


class ReopenTests(HistoryTestCase):
    def reopen(self, session):
        return reopen_session(
            project_id=self.project.id, agent_id=self.agent.id, session_id=session.id
        )

    def status(self, session):
        session.refresh_from_db()
        return session.status

    def test_the_conversation_becomes_the_current_one_and_closes_the_other(self):
        response = self.client.post(f"{self.path}/sessions/{self.old.id}/reopen/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "waiting_for_input")
        self.assertEqual(self.status(self.old), RuntimeStatus.WAITING_FOR_INPUT)
        self.assertIsNone(self.old.ended_at)
        self.assertEqual(self.status(self.current), RuntimeStatus.CANCELLED)

    def test_does_not_interrupt_an_agent_that_works(self):
        Session.objects.filter(id=self.current.id).update(status=RuntimeStatus.RUNNING)

        with self.assertRaisesMessage(ValidationError, "already has an open conversation"):
            self.reopen(self.old)

        self.assertEqual(self.status(self.current), RuntimeStatus.RUNNING)
        self.assertEqual(self.status(self.old), RuntimeStatus.CANCELLED)

    def test_keeps_the_current_one_when_the_other_cannot_continue(self):
        Session.objects.filter(id=self.old.id).update(provider_session_id="")

        with self.assertRaisesMessage(ValidationError, "cannot be resumed"):
            self.reopen(self.old)

        self.assertEqual(self.status(self.current), RuntimeStatus.WAITING_FOR_INPUT)

    def test_rejects_the_conversation_that_is_already_open(self):
        with self.assertRaisesMessage(ValidationError, "already open"):
            self.reopen(self.current)

        self.assertEqual(self.status(self.current), RuntimeStatus.WAITING_FOR_INPUT)

    def test_only_finds_the_conversations_of_the_project(self):
        other, *_ = create_domain("Other")
        path = f"/api/v1/projects/{other.id}/sessions/{self.old.id}/reopen/"

        self.assertEqual(self.client.post(path).status_code, 404)


class GoneConversationTests(ProcessTestCase):
    def test_says_that_claude_code_no_longer_keeps_the_conversation(self):
        class ForgetfulClient(FakeClaudeClient):
            async def connect(self):
                raise ResultError("No conversation found with session ID: old")

        Session.objects.filter(id=self.session.id).update(provider_session_id="old")
        with patch("agents.runtime.claude_code.ClaudeSDKClient", ForgetfulClient):
            provider = ClaudeCodeProvider(*self.arguments)
            async_to_sync(provider.start)("Go", "command-1", "old")

        self.assertEqual(self.status(), RuntimeStatus.DISCONNECTED)
        failure = Event.objects.get(session=self.session, type="session.failed")
        self.assertIn("no longer keeps this conversation", failure.payload["message"])
