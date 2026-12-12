from pathlib import Path

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models.deletion import ProtectedError
from django.test import TestCase
from django.utils import timezone

from agents.models import Agent, Project, Repository, RuntimeStatus, Session

from .factories import create_domain


class DomainModelTests(TestCase):
    def test_domain_entities_use_stable_uuid_identifiers(self):
        project, repository, agent, session = create_domain()

        for value in (project.id, repository.id, agent.id, session.id):
            self.assertEqual(value.version, 4)

    def test_repository_normalizes_absolute_path(self):
        project = Project.objects.create(name="Alpha", slug="alpha")
        repository = Repository(project=project, name="API", local_path="/tmp/alpha/../api")

        repository.full_clean()

        self.assertEqual(repository.local_path, str(Path("/tmp/api").resolve()))

    def test_repository_rejects_relative_path(self):
        project = Project.objects.create(name="Alpha", slug="alpha")
        repository = Repository(project=project, name="API", local_path="relative/api")

        with self.assertRaises(ValidationError):
            repository.full_clean()

    def test_agent_rejects_repository_from_another_project(self):
        first = create_domain("First")
        second = create_domain("Second")
        agent = Agent(
            project=first[0], repository=second[1], name="Invalid", provider="Simulator"
        )

        with self.assertRaises(ValidationError):
            agent.full_clean()

    def test_agent_persists_provider_runtime_preferences(self):
        project, repository, _, _ = create_domain()
        agent = Agent.objects.create(
            project=project,
            repository=repository,
            name="Configured agent",
            provider="Codex",
            model="gpt-6.3-astra",
            reasoning_effort="high",
            approval_mode="auto_review",
        )

        agent.refresh_from_db()
        self.assertEqual(agent.model, "gpt-6.3-astra")
        self.assertEqual(agent.reasoning_effort, "high")
        self.assertEqual(agent.approval_mode, "auto_review")

    def test_session_rejects_agent_from_another_project(self):
        first = create_domain("First")
        second = create_domain("Second")
        session = Session(
            project=first[0],
            agent=second[2],
            provider="Simulator",
            status=RuntimeStatus.RUNNING,
            started_at=timezone.now(),
        )

        with self.assertRaises(ValidationError):
            session.full_clean()

    def test_terminal_session_requires_end_timestamp(self):
        project, _, agent, _ = create_domain()
        session = Session(
            project=project,
            agent=agent,
            provider="Simulator",
            status=RuntimeStatus.COMPLETED,
            started_at=timezone.now(),
        )

        with self.assertRaises(ValidationError):
            session.full_clean()

    def test_repository_name_is_unique_within_project(self):
        project, repository, _, _ = create_domain()

        with self.assertRaises(IntegrityError), transaction.atomic():
            Repository.objects.create(
                project=project, name=repository.name, local_path="/tmp/another"
            )

    def test_project_history_is_protected_from_cascade_deletion(self):
        project, _, _, _ = create_domain()

        with self.assertRaises(ProtectedError):
            project.delete()

    def test_project_scoped_manager_filters_entities(self):
        first = create_domain("First")
        create_domain("Second")

        self.assertEqual(list(Agent.objects.for_project(first[0].id)), [first[2]])
