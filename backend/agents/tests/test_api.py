import json
import uuid

from django.test import Client, TestCase
from django.utils import timezone

from agents.api.serializers import EventSerializer
from agents.models import Approval, Event
from agents.services import EventInput, append_events
from agents.services.event_stream import encode_sse

from .factories import create_domain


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

    def test_sse_uses_project_sequence_as_id(self):
        event = append_events(
            project_id=self.project.id,
            agent_id=self.agent.id,
            session_id=self.session.id,
            events=[EventInput(type="session.started", occurred_at=timezone.now())],
        )[0]

        encoded = encode_sse(event)

        self.assertTrue(encoded.startswith("id: 1\nevent: runtime-event\n"))
        self.assertEqual(EventSerializer(event).data["projectSequence"], 1)
