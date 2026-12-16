import uuid
from pathlib import Path
from unittest.mock import patch

from asgiref.sync import async_to_sync
from django.core.exceptions import ValidationError
from django.test import SimpleTestCase, TransactionTestCase

from agents.models import Agent, Event, Repository, RuntimeStatus, Session
from agents.runtime import ProviderAdapter, provider_adapter, provider_catalog, register_provider
from agents.runtime.registry import unregister_provider
from agents.runtime.service import start_session

from .echo_provider import ECHO, EchoProvider
from .factories import create_domain, end_session


class RegistryTests(SimpleTestCase):
    def setUp(self):
        register_provider(ECHO)
        self.addCleanup(unregister_provider, "Echo")

    def test_the_built_in_providers_are_registered(self):
        self.assertIsNotNone(provider_adapter("Claude Code"))
        self.assertIsNotNone(provider_adapter("codex"))
        self.assertIsNone(provider_adapter("Simulator"))

    def test_a_registered_provider_is_in_the_catalog(self):
        echo = next(entry for entry in provider_catalog() if entry["name"] == "Echo")

        self.assertTrue(echo["available"])
        self.assertEqual(echo["configuration"]["models"][0]["id"], "echo-1")

    def test_a_provider_must_run_its_sessions_with_a_session_provider(self):
        with self.assertRaises(TypeError):
            register_provider(ProviderAdapter("Broken", object, ECHO.availability))
        with self.assertRaises(ValueError):
            register_provider(ProviderAdapter(" ", ECHO.session_provider, ECHO.availability))
        self.assertIsNone(provider_adapter("Broken"))


async def run(coroutine):
    await coroutine


class AdapterConversationTests(TransactionTestCase):
    def setUp(self):
        register_provider(ECHO)
        self.addCleanup(unregister_provider, "Echo")
        self.project, repository, self.agent, session = create_domain()
        end_session(session)
        Agent.objects.filter(id=self.agent.id).update(provider="Echo")
        Repository.objects.filter(id=repository.id).update(local_path=str(Path(__file__).parent))

    def start(self, instruction):
        started = []

        def connect(_session_id, create, start):
            provider = create()
            started.append((provider, start))
            return provider, True

        with patch("agents.runtime.service.supervisor") as supervisor:
            supervisor.connect.side_effect = connect
            start_session(
                project_id=self.project.id,
                agent_id=self.agent.id,
                instruction=instruction,
                command_id=uuid.uuid4(),
            )
        for provider, start in started:
            async_to_sync(run)(start(provider))
        return started

    def test_a_registered_provider_runs_a_conversation(self):
        [(provider, _start)] = self.start("Hello")

        self.assertIsInstance(provider, EchoProvider)
        reply = Event.objects.get(type="message.created", payload__role="assistant")
        self.assertEqual(reply.payload["content"], "Echo: Hello")
        session = Session.objects.get(id=reply.session_id)
        self.assertEqual(session.provider, "Echo")
        self.assertEqual(session.status, RuntimeStatus.WAITING_FOR_INPUT)

    def test_a_provider_that_is_not_registered_is_refused(self):
        unregister_provider("Echo")

        with self.assertRaisesMessage(ValidationError, "not supported"):
            self.start("Hello")
