import threading
import uuid
from datetime import timedelta
from pathlib import Path
from unittest.mock import MagicMock, patch

from django.core.exceptions import ValidationError
from django.db import IntegrityError, connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TestCase, TransactionTestCase
from django.utils import timezone

from agents.models import Agent, Event, ProjectEventCursor, Repository, RuntimeStatus, Session
from agents.models.session import TERMINAL_RUNTIME_STATUSES
from agents.runtime.recovery import recover_interrupted_sessions
from agents.runtime.service import start_session

from .factories import create_domain, end_session, separate_codebase, use_database_file

REJECTED = "already has an open conversation"


def add_session(agent, **fields):
    defaults = {"provider": agent.provider, "status": "running", "started_at": timezone.now()}
    return Session.objects.create(project=agent.project, agent=agent, **{**defaults, **fields})


class ActiveSessionTests(TestCase):
    def setUp(self):
        self.project, self.repository, self.agent, self.session = create_domain()

    def start(self, agent):
        return self.client.post(
            f"/api/v1/projects/{self.project.id}/sessions/",
            {"agentId": str(agent.id), "instruction": "Go", "commandId": str(uuid.uuid4())},
            content_type="application/json",
        )

    def test_starting_another_session_is_a_validation_error_whatever_the_active_one_does(self):
        active = [status for status in RuntimeStatus if status not in TERMINAL_RUNTIME_STATUSES]
        for provider in ("Simulator", "Codex"):
            Agent.objects.filter(id=self.agent.id).update(provider=provider)
            for status in active:
                with self.subTest(provider=provider, status=status):
                    Session.objects.filter(id=self.session.id).update(status=status)
                    # It answers before the checks of the provider, which take seconds.
                    with patch("agents.runtime.service._require_available_provider") as check:
                        response = self.start(self.agent)

                    check.assert_not_called()
                    self.assertEqual(response.status_code, 422)
                    error = response.json()["error"]
                    self.assertEqual(error["code"], "validation_error")
                    self.assertIn(REJECTED, error["message"])
                    self.assertEqual(list(error["fields"]), ["session"])
        self.assertEqual(Session.objects.count(), 1)

    def test_a_session_that_ended_does_not_block_the_next_one(self):
        end_session(self.session)

        self.assertEqual(self.start(self.agent).status_code, 201)
        self.assertEqual(self.start(self.agent).status_code, 422)

    def test_different_agents_have_their_sessions_at_once(self):
        others = [
            Agent.objects.create(
                project=self.project,
                repository=separate_codebase(self, self.project, provider),
                name=provider,
                provider=provider,
            )
            for provider in ("Simulator", "Codex", "Claude Code")
        ]
        Repository.objects.filter(id=self.repository.id).update(
            local_path=str(Path(__file__).parent)
        )
        with (
            patch("agents.runtime.service._require_available_provider"),
            patch("agents.runtime.service.supervisor") as supervisor,
        ):
            supervisor.connect.return_value = (MagicMock(), True)
            statuses = [self.start(agent).status_code for agent in others]

        self.assertEqual(statuses, [201, 201, 201])
        self.assertEqual(Session.objects.exclude(status="cancelled").count(), 4)

    def test_the_database_rejects_it_for_any_other_path(self):
        with self.assertRaises(IntegrityError):
            add_session(self.agent)


class SimultaneousStartTests(TransactionTestCase):
    def setUp(self):
        self.project, _, self.agent, session = create_domain()
        end_session(session)
        Agent.objects.filter(id=self.agent.id).update(provider="Codex")
        Repository.objects.update(local_path=str(Path(__file__).parent))

    def test_two_requests_at_once_start_one_session(self):
        use_database_file(self)
        # Both pass the first check before any of them creates its session.
        both_checked = threading.Barrier(2, timeout=10)
        results = []
        counts = []

        def start():
            try:
                start_session(
                    project_id=self.project.id,
                    agent_id=self.agent.id,
                    instruction="Go",
                    command_id=uuid.uuid4(),
                )
                results.append("started")
            except ValidationError as error:
                results.append(error.messages[0])
            except Exception as error:
                results.append(repr(error))
            finally:
                connection.close()

        def count():
            counts.append(Session.objects.exclude(status="cancelled").count())
            connection.close()

        def run(*targets):
            threads = [threading.Thread(target=target) for target in targets]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(timeout=30)

        with (
            patch(
                "agents.runtime.service._require_available_provider",
                lambda _agent: both_checked.wait(),
            ),
            patch("agents.runtime.service.supervisor") as supervisor,
        ):
            supervisor.connect.return_value = (MagicMock(), True)
            run(start, start)
            run(count)

        self.assertEqual(results.count("started"), 1, results)
        self.assertEqual(sum(REJECTED in result for result in results), 1, results)
        self.assertEqual(supervisor.connect.call_count, 1)
        self.assertEqual(counts, [1])


class MigrationTestCase(TransactionTestCase):
    def migrate(self, name):
        """Return the models of that moment: the current ones have fields that do not exist yet."""
        return MigrationExecutor(connection).migrate([("agents", name)]).apps

    def migrate_to_latest(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes("agents"))


class CloseExtraSessionsMigrationTests(MigrationTestCase):
    def test_keeps_the_session_that_started_last_and_closes_the_others(self):
        _, _, agent, shown = create_domain()
        _, _, _, untouched = create_domain("Other")
        self.addCleanup(self.migrate_to_latest)
        OldSession = self.migrate("0003_question").get_model("agents", "Session")
        earlier = timezone.now() - timedelta(hours=1)
        # Its last activity does not matter: it is not the one the interface shows.
        scope = {"project_id": agent.project_id, "agent_id": agent.id, "started_at": earlier}
        created = OldSession.objects.create(
            **scope, provider=shown.provider, status=shown.status, last_event_at=timezone.now()
        )
        ended = OldSession.objects.create(
            **scope, provider=shown.provider, status="failed", ended_at=earlier
        )
        before = {item.id: item.updated_at for item in (shown, untouched, ended)}

        self.migrate("0004_one_active_session_per_agent")
        self.migrate_to_latest()

        hidden = Session.objects.get(id=created.id)
        for session_id, updated_at in before.items():
            self.assertEqual(Session.objects.get(id=session_id).updated_at, updated_at)
        self.assertEqual(hidden.status, RuntimeStatus.CANCELLED)
        self.assertIsNotNone(hidden.ended_at)
        self.assertEqual(hidden.next_event_sequence, 3)
        events = Event.objects.order_by("project_sequence")
        self.assertEqual(
            [(event.session_id, event.type, event.project_sequence) for event in events],
            [
                (hidden.id, "activity.reported", 1),
                (hidden.id, "session.status_changed", 2),
            ],
        )
        self.assertEqual(ProjectEventCursor.objects.get(project=agent.project).next_sequence, 3)


class RemoveWorkingLimitMigrationTests(MigrationTestCase):
    def test_a_queued_session_is_closed_by_the_recovery(self):
        _, _, agent, session = create_domain()
        self.addCleanup(self.migrate_to_latest)
        OldSession = self.migrate("0007_working_limit").get_model("agents", "Session")
        OldSession.objects.filter(id=session.id).update(status="queued", origin="live")

        self.migrate_to_latest()
        recover_interrupted_sessions()

        session.refresh_from_db()
        self.assertEqual(session.status, RuntimeStatus.FAILED)
        failure = Event.objects.get(session=session, type="session.failed")
        self.assertIn("Send your message again", failure.payload["message"])
