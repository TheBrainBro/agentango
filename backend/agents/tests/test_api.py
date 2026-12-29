import json
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from asgiref.sync import async_to_sync
from django.db import OperationalError, connection
from django.test import Client, TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from agents.api.errors import api_exception_handler
from agents.models import (
    Agent,
    Approval,
    Environment,
    EnvironmentGraph,
    Event,
    Project,
    Repository,
    Session,
)
from agents.services import EventInput, append_events
from agents.services.event_stream import encode_sse

from .factories import create_domain, end_session


class LocalApiTests(TestCase):
    origin = "http://127.0.0.1:5173"

    def setUp(self):
        self.client = Client(enforce_csrf_checks=True)
        self.project, self.repository, self.agent, self.session = create_domain()
        response = self.client.get("/api/v1/csrf/", HTTP_ORIGIN=self.origin)
        self.csrf = response.json()["csrfToken"]

    def post(self, path, data):
        return self.client.post(
            path,
            data=json.dumps(data),
            content_type="application/json",
            HTTP_ORIGIN=self.origin,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def mutate(self, method, path, data=None):
        return getattr(self.client, method)(
            path,
            data=json.dumps(data) if data is not None else "",
            content_type="application/json",
            HTTP_ORIGIN=self.origin,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_bootstrap_is_project_scoped_and_returns_cursor(self):
        other = create_domain("Other")
        append_events(
            project_id=self.project.id,
            agent_id=self.agent.id,
            session_id=self.session.id,
            events=[EventInput(type="session.started", occurred_at=timezone.now())],
        )

        response = self.client.get(
            f"/api/v1/projects/{self.project.id}/bootstrap/", HTTP_ORIGIN=self.origin
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["cursor"], 1)
        self.assertEqual([item["id"] for item in payload["agents"]], [str(self.agent.id)])
        self.assertNotIn(str(other[2].id), response.content.decode())

    @patch("agents.api.views.provider_catalog")
    def test_provider_catalog_exposes_availability(self, catalog):
        catalog.return_value = [
            {
                "id": "claude-code",
                "name": "Claude Code",
                "available": True,
                "authenticated": True,
                "version": "2.1.346",
                "reason": None,
                "capabilities": {"start": "supported"},
            }
        ]

        response = self.client.get("/api/v1/providers/", HTTP_ORIGIN=self.origin)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["results"][0]["name"], "Claude Code")

    def test_creates_a_project_with_its_codebase(self):
        with TemporaryDirectory() as folder:
            response = self.post(
                "/api/v1/projects/", {"name": "Shop", "slug": "shop", "localPath": folder}
            )

            self.assertEqual(response.status_code, 201)
            repository = Repository.objects.get(project_id=response.json()["id"])
            self.assertEqual(repository.local_path, str(Path(folder).resolve()))
            self.assertEqual(repository.name, Path(folder).name)

    def test_creates_a_project_from_a_folder_with_a_very_long_name(self):
        with TemporaryDirectory() as parent:
            folder = Path(parent) / ("a" * 220)
            folder.mkdir()
            response = self.post(
                "/api/v1/projects/", {"name": "Shop", "slug": "shop", "localPath": str(folder)}
            )

            self.assertEqual(response.status_code, 201)
            repository = Repository.objects.get(project_id=response.json()["id"])
            self.assertEqual(repository.name, "a" * 200)
            self.assertEqual(repository.local_path, str(folder.resolve()))

    def test_does_not_create_a_project_without_a_usable_folder(self):
        paths = (
            "/does/not/exist",
            "relative/folder",
            " ",
            "~user-that-does-not-exist/code",
            "/" + "a" * 300,
        )
        for path in paths:
            with self.subTest(path=path):
                response = self.post(
                    "/api/v1/projects/", {"name": "Shop", "slug": "shop", "localPath": path}
                )

                self.assertIn(response.status_code, (400, 422))
                self.assertFalse(Project.objects.filter(slug="shop").exists())

    def test_changes_the_name_and_the_folder_of_a_project(self):
        Session.objects.filter(id=self.session.id).update(status="completed")
        with TemporaryDirectory() as folder:
            response = self.mutate(
                "patch",
                f"/api/v1/projects/{self.project.id}/",
                {"name": "Shop", "slug": "shop", "localPath": folder},
            )

            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["name"], "Shop")
            # The same codebase, so its agents keep it.
            self.repository.refresh_from_db()
            self.assertEqual(self.repository.local_path, str(Path(folder).resolve()))
            self.assertEqual(self.repository.name, Path(folder).name)

    def test_adds_the_folder_that_a_project_does_not_have(self):
        project = Project.objects.create(name="Empty", slug="empty")
        with TemporaryDirectory() as folder:
            response = self.mutate(
                "patch", f"/api/v1/projects/{project.id}/", {"localPath": folder}
            )

            self.assertEqual(response.status_code, 200)
            repository = Repository.objects.get(project=project)
            self.assertEqual(repository.local_path, str(Path(folder).resolve()))

    def test_does_not_change_a_project_when_its_folder_cannot_change(self):
        path = f"/api/v1/projects/{self.project.id}/"
        Session.objects.filter(id=self.session.id).update(status="waiting_for_input")
        with TemporaryDirectory() as folder:
            in_use = self.mutate("patch", path, {"name": "Shop", "localPath": folder})
        missing = self.mutate("patch", path, {"name": "Shop", "localPath": "/does/not/exist"})

        self.assertEqual(in_use.status_code, 422)
        self.assertIn("Close the conversations", in_use.json()["error"]["message"])
        self.assertEqual(missing.status_code, 422)
        self.project.refresh_from_db()
        self.assertEqual(self.project.name, "Alpha")

    def test_renames_a_project_while_its_agents_talk(self):
        with TemporaryDirectory() as folder:
            path = str(Path(folder).resolve())
            Repository.objects.filter(id=self.repository.id).update(local_path=path)

            response = self.mutate(
                "patch",
                f"/api/v1/projects/{self.project.id}/",
                {"name": "Shop", "localPath": path},
            )

        self.assertEqual(response.status_code, 200)

    def test_deletes_a_project_with_its_history_and_nothing_else(self):
        other = create_domain("Other")
        command_id = str(uuid.uuid4())
        for project, _, agent, session in (
            (self.project, self.repository, self.agent, self.session),
            other,
        ):
            append_events(
                project_id=project.id,
                agent_id=agent.id,
                session_id=session.id,
                events=[
                    EventInput(
                        type="message.created",
                        occurred_at=timezone.now(),
                        payload={"role": "assistant", "content": "Hello", "commandId": command_id},
                    ),
                ],
            )
        graph = EnvironmentGraph.objects.create(project=self.project, name="Main", version=1)
        Environment.objects.create(project=self.project, graph=graph, key="dev", name="Dev")
        Session.objects.filter(id=self.session.id).update(status="waiting_for_input")
        with TemporaryDirectory() as folder:
            Repository.objects.filter(id=self.repository.id).update(local_path=folder)

            response = self.mutate("delete", f"/api/v1/projects/{self.project.id}/")

            self.assertEqual(response.status_code, 204)
            self.assertTrue(Path(folder).is_dir())
        self.assertEqual(list(Project.objects.all()), [other[0]])
        self.assertEqual(list(Agent.objects.all()), [other[2]])
        self.assertEqual(Event.objects.count(), 1)

    def test_does_not_delete_a_project_while_an_agent_works(self):
        idle = Agent.objects.create(project=self.project, name="Idle", provider="Simulator")
        idle_session = Session.objects.create(
            project=self.project,
            agent=idle,
            provider="Simulator",
            origin="simulated",
            status="waiting_for_input",
            started_at=timezone.now(),
        )

        response = self.mutate("delete", f"/api/v1/projects/{self.project.id}/")

        self.assertEqual(response.status_code, 422)
        self.assertTrue(Project.objects.filter(id=self.project.id).exists())
        # The conversations of the others stay open too.
        idle_session.refresh_from_db()
        self.assertEqual(idle_session.status, "waiting_for_input")

    def test_creates_persistent_project_and_repository(self):
        project_response = self.post(
            "/api/v1/projects/", {"name": "Workspace", "slug": "workspace"}
        )
        self.assertEqual(project_response.status_code, 201)

        repository_response = self.post(
            f"/api/v1/projects/{project_response.json()['id']}/repositories/",
            {"name": "Agentango", "localPath": "/tmp/agentango"},
        )

        self.assertEqual(repository_response.status_code, 201)
        self.assertEqual(
            repository_response.json()["localPath"], str(Path("/tmp/agentango").resolve())
        )

    def test_cross_project_reference_returns_not_found(self):
        other = create_domain("Other")

        response = self.client.get(
            f"/api/v1/projects/{self.project.id}/agents/{other[2].id}/",
            HTTP_ORIGIN=self.origin,
        )

        self.assertEqual(response.status_code, 404)

    def test_mutation_requires_csrf_and_allowed_origin(self):
        path = f"/api/v1/projects/{self.project.id}/agents/"
        body = json.dumps(
            {
                "name": "New agent",
                "provider": "Simulator",
                "repositoryId": str(self.repository.id),
                "definition": "Test the API",
            }
        )

        missing_csrf = self.client.post(
            path, data=body, content_type="application/json", HTTP_ORIGIN=self.origin
        )
        foreign_origin = self.client.post(
            path,
            data=body,
            content_type="application/json",
            HTTP_ORIGIN="https://example.com",
            HTTP_X_CSRFTOKEN=self.csrf,
        )

        self.assertEqual(missing_csrf.status_code, 403)
        self.assertEqual(foreign_origin.status_code, 403)

    def test_simulator_mutations_persist_ordered_events_and_approval(self):
        end_session(self.session)
        command_id = str(uuid.uuid4())
        start = self.post(
            f"/api/v1/projects/{self.project.id}/sessions/",
            {
                "agentId": str(self.agent.id),
                "instruction": "Start here",
                "commandId": command_id,
            },
        )
        self.assertEqual(start.status_code, 201)
        session_id = start.json()["id"]

        instruction = self.post(
            f"/api/v1/projects/{self.project.id}/sessions/{session_id}/instructions/",
            {"instruction": "Request approval", "commandId": str(uuid.uuid4())},
        )

        self.assertEqual(instruction.status_code, 202)
        sequences = list(
            Event.objects.for_project(self.project.id)
            .filter(session_id=session_id)
            .values_list("project_sequence", flat=True)
        )
        self.assertEqual(sequences, list(range(1, len(sequences) + 1)))
        self.assertTrue(Approval.objects.filter(session_id=session_id, status="pending").exists())

    def test_bootstrap_includes_what_each_approval_wants_to_run(self):
        tool = {"kind": "command", "name": "Bash", "detail": "git status", "description": ""}
        append_events(
            project_id=self.project.id,
            agent_id=self.agent.id,
            session_id=self.session.id,
            events=[
                EventInput(
                    type="approval.requested",
                    occurred_at=timezone.now(),
                    payload={
                        "approvalId": str(uuid.uuid4()),
                        "title": title,
                        "summary": "Run it",
                        **extra,
                    },
                )
                for title, extra in (("New", {"tool": tool}), ("From an older version", {}))
            ],
        )

        response = self.client.get(f"/api/v1/projects/{self.project.id}/bootstrap/")

        tools = {item["title"]: item["tool"] for item in response.json()["approvals"]}
        self.assertEqual(tools, {"New": tool, "From an older version": None})

    def test_bootstrap_gives_the_last_context_reading_of_each_session(self):
        reading = {"usedTokens": 50_000, "maxTokens": 200_000, "percentage": 25.0}
        append_events(
            project_id=self.project.id,
            agent_id=self.agent.id,
            session_id=self.session.id,
            events=[
                EventInput(type="context.reported", occurred_at=timezone.now(), payload=reading)
            ],
        )

        response = self.client.get(f"/api/v1/projects/{self.project.id}/bootstrap/")

        [session] = response.json()["sessions"]
        self.assertEqual(session["contextUsage"], reading)

    def test_event_page_filters_and_uses_durable_cursor(self):
        append_events(
            project_id=self.project.id,
            agent_id=self.agent.id,
            session_id=self.session.id,
            events=[
                EventInput(type="session.started", occurred_at=timezone.now()),
                EventInput(type="activity.reported", occurred_at=timezone.now()),
            ],
        )

        response = self.client.get(
            f"/api/v1/projects/{self.project.id}/events/?afterProjectSequence=1&limit=1",
            HTTP_ORIGIN=self.origin,
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["nextCursor"], 2)
        self.assertEqual(response.json()["results"][0]["projectSequence"], 2)

    def test_sse_serialization_does_not_load_relations_in_async_context(self):
        created = append_events(
            project_id=self.project.id,
            agent_id=self.agent.id,
            session_id=self.session.id,
            events=[EventInput(type="session.started", occurred_at=timezone.now())],
        )[0]
        event = Event.objects.get(id=created.id)

        async def serialize():
            return encode_sse(event)

        encoded = async_to_sync(serialize)()

        self.assertIn(f'"projectId":"{self.project.id}"', encoded)

    def test_session_for_an_agent_of_another_project_is_not_found(self):
        _, _, other_agent, _ = create_domain("Other")
        response = self.post(
            f"/api/v1/projects/{self.project.id}/sessions/",
            {
                "agentId": str(other_agent.id),
                "instruction": "Start",
                "commandId": str(uuid.uuid4()),
            },
        )
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()["error"]["code"], "not_found")

    def test_agent_can_be_renamed_while_it_works_but_not_to_a_taken_name(self):
        path = f"/api/v1/projects/{self.project.id}/agents/{self.agent.id}/"
        other = Agent.objects.create(project=self.project, name="Reviewer", provider="codex")

        renamed = self.mutate("patch", path, {"name": "  Dev 2  "})
        taken = self.mutate("patch", path, {"name": other.name})

        self.assertEqual(renamed.status_code, 200)
        self.assertEqual(renamed.json()["name"], "Dev 2")
        self.assertEqual(taken.status_code, 422)
        self.assertEqual(
            taken.json()["error"]["message"], "Another agent in this project is called Reviewer."
        )
        self.agent.refresh_from_db()
        self.assertEqual(self.agent.name, "Dev 2")

    def test_agent_can_be_archived_after_its_session_finishes(self):
        self.session.status = "completed"
        self.session.ended_at = timezone.now()
        self.session.save(update_fields=["status", "ended_at"])

        response = self.mutate(
            "patch",
            f"/api/v1/projects/{self.project.id}/agents/{self.agent.id}/",
            {"status": "archived"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "archived")
        bootstrap = self.client.get(
            f"/api/v1/projects/{self.project.id}/bootstrap/", HTTP_ORIGIN=self.origin
        )
        self.assertEqual(bootstrap.json()["agents"], [])

    def test_agent_can_be_permanently_deleted_with_its_history(self):
        append_events(
            project_id=self.project.id,
            agent_id=self.agent.id,
            session_id=self.session.id,
            events=[EventInput(type="session.started", occurred_at=timezone.now())],
        )
        self.session.status = "completed"
        self.session.ended_at = timezone.now()
        self.session.save(update_fields=["status", "ended_at"])

        response = self.mutate(
            "delete", f"/api/v1/projects/{self.project.id}/agents/{self.agent.id}/"
        )

        self.assertEqual(response.status_code, 204)
        self.assertFalse(Event.objects.filter(agent_id=self.agent.id).exists())

    def test_active_agent_cannot_be_archived_or_deleted(self):
        path = f"/api/v1/projects/{self.project.id}/agents/{self.agent.id}/"

        archived = self.mutate("patch", path, {"status": "archived"})
        deleted = self.mutate("delete", path)

        self.assertEqual(archived.status_code, 422)
        self.assertEqual(deleted.status_code, 422)

    def test_idle_agent_can_be_archived_without_closing_its_conversation_first(self):
        Session.objects.filter(id=self.session.id).update(status="waiting_for_input")
        path = f"/api/v1/projects/{self.project.id}/agents/{self.agent.id}/"

        response = self.mutate("patch", path, {"status": "archived"})

        self.assertEqual(response.status_code, 200)
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, "cancelled")

    def test_missing_schema_has_actionable_error(self):
        response = api_exception_handler(OperationalError("no such table: agents_project"), {})

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.data["error"]["code"], "database_not_initialized")
        self.assertIn("make migrate", response.data["error"]["message"])

    def test_validation_errors_say_what_is_wrong(self):
        rule = self.mutate(
            "delete", f"/api/v1/projects/{self.project.id}/agents/{self.agent.id}/"
        ).json()["error"]
        field = self.post("/api/v1/projects/", {"name": "", "slug": "empty"}).json()["error"]

        self.assertEqual(rule["message"], "Stop this agent before archiving or deleting it.")
        self.assertEqual(field["message"], "name: This field may not be blank.")
        self.assertEqual(list(field["fields"]), ["name"])

    def test_bootstrap_query_count_does_not_grow_with_the_project(self):
        path = f"/api/v1/projects/{self.project.id}/bootstrap/"
        with CaptureQueriesContext(connection) as small:
            self.client.get(path)
        for index in range(3):
            agent = Agent.objects.create(
                project=self.project,
                repository=self.repository,
                name=f"Agent {index}",
                provider="Simulator",
            )
            Session.objects.create(
                project=self.project,
                agent=agent,
                provider="Simulator",
                started_at=timezone.now(),
            )
        with CaptureQueriesContext(connection) as large:
            self.client.get(path)

        self.assertEqual(len(large), len(small))
