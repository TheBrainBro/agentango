import uuid

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone

from agents.models import Approval, Event, Message, ProjectEventCursor, Session
from agents.services import EventInput, append_events

from .factories import create_domain, end_session


class EventWriterTests(TestCase):
    def test_assigns_durable_project_and_session_order(self):
        project, _, agent, session = create_domain()
        now = timezone.now()

        first_batch = append_events(
            project_id=project.id,
            agent_id=agent.id,
            session_id=session.id,
            events=[
                EventInput(type="session.started", occurred_at=now),
                EventInput(type="activity.reported", occurred_at=now, payload={"summary": "Ready"}),
            ],
        )
        second_batch = append_events(
            project_id=project.id,
            agent_id=agent.id,
            session_id=session.id,
            events=[EventInput(type="session.status_changed", occurred_at=now)],
        )

        self.assertEqual([event.session_sequence for event in first_batch], [1, 2])
        self.assertEqual(second_batch[0].session_sequence, 3)
        self.assertEqual(list(Event.objects.values_list("project_sequence", flat=True)), [1, 2, 3])
        session.refresh_from_db()
        self.assertEqual(session.next_event_sequence, 4)
        self.assertEqual(ProjectEventCursor.objects.get(project=project).next_sequence, 4)

    def test_project_order_spans_sessions(self):
        project, _, agent, first_session = create_domain()
        end_session(first_session)
        second_session = Session.objects.create(
            project=project,
            agent=agent,
            provider="Simulator",
            status="running",
            origin="simulated",
            started_at=timezone.now(),
        )
        now = timezone.now()

        first = append_events(
            project_id=project.id,
            agent_id=agent.id,
            session_id=first_session.id,
            events=[EventInput(type="session.started", occurred_at=now)],
        )[0]
        second = append_events(
            project_id=project.id,
            agent_id=agent.id,
            session_id=second_session.id,
            events=[EventInput(type="session.started", occurred_at=now)],
        )[0]

        self.assertEqual((first.project_sequence, second.project_sequence), (1, 2))
        self.assertEqual((first.session_sequence, second.session_sequence), (1, 1))

    def test_message_event_creates_projection(self):
        project, _, agent, session = create_domain()
        now = timezone.now()

        event = append_events(
            project_id=project.id,
            agent_id=agent.id,
            session_id=session.id,
            events=[
                EventInput(
                    type="message.created",
                    occurred_at=now,
                    command_id="command-1",
                    payload={"role": "user", "content": "Proceed", "commandId": "command-1"},
                )
            ],
        )[0]

        message = Message.objects.get(event=event)
        self.assertEqual(message.content, "Proceed")
        self.assertEqual(message.project, project)

    def test_approval_request_and_resolution_update_projection(self):
        project, _, agent, session = create_domain()
        approval_id = uuid.uuid4()
        now = timezone.now()

        append_events(
            project_id=project.id,
            agent_id=agent.id,
            session_id=session.id,
            events=[
                EventInput(
                    type="approval.requested",
                    occurred_at=now,
                    payload={
                        "approvalId": str(approval_id),
                        "title": "Approval required",
                        "summary": "Run a protected action",
                    },
                ),
                EventInput(
                    type="approval.resolved",
                    occurred_at=now,
                    payload={"approvalId": str(approval_id), "resolution": "approved"},
                ),
            ],
        )

        approval = Approval.objects.get(id=approval_id)
        self.assertEqual(approval.status, "approved")
        self.assertIsNotNone(approval.resolved_event)

    def test_finished_session_cancels_its_pending_answers(self):
        project, _, agent, session = create_domain()
        now = timezone.now()

        append_events(
            project_id=project.id,
            agent_id=agent.id,
            session_id=session.id,
            events=[
                EventInput(
                    type="approval.requested",
                    occurred_at=now,
                    payload={
                        "approvalId": str(uuid.uuid4()),
                        "title": "Approval required",
                        "summary": "Run a protected action",
                    },
                ),
                EventInput(
                    type="session.status_changed", occurred_at=now, payload={"status": "failed"}
                ),
            ],
        )

        approval = Approval.objects.get(session=session)
        self.assertEqual(approval.status, "cancelled")
        self.assertEqual(approval.resolved_at, now)
        approval.full_clean()

    def test_the_session_keeps_the_last_context_reading(self):
        project, _, agent, session = create_domain()
        readings = [
            {"usedTokens": 50_000, "maxTokens": 200_000, "percentage": 25.0},
            # Compacting the conversation makes it smaller.
            {"usedTokens": 8_000, "maxTokens": 200_000, "percentage": 4.0},
        ]

        append_events(
            project_id=project.id,
            agent_id=agent.id,
            session_id=session.id,
            events=[
                EventInput(type="context.reported", occurred_at=timezone.now(), payload=reading)
                for reading in readings
            ],
        )

        session.refresh_from_db()
        self.assertEqual(session.context_usage, readings[1])

    def test_rejects_a_context_reading_that_is_not_one(self):
        project, _, agent, session = create_domain()
        known = {"usedTokens": 10, "maxTokens": 100, "percentage": 10.0}
        cases = [
            {"usedTokens": 10, "maxTokens": 100},
            {**known, "usedTokens": None},
            {**known, "maxTokens": 0},
            {**known, "percentage": -1},
            {**known, "usedTokens": True},
            {**known, "percentage": "10"},
        ]
        for payload in cases:
            with self.subTest(payload=payload), self.assertRaises(ValidationError):
                append_events(
                    project_id=project.id,
                    agent_id=agent.id,
                    session_id=session.id,
                    events=[
                        EventInput(
                            type="context.reported", occurred_at=timezone.now(), payload=payload
                        )
                    ],
                )
        session.refresh_from_db()
        self.assertIsNone(session.context_usage)

    def test_invalid_projection_rolls_back_entire_batch(self):
        project, _, agent, session = create_domain()

        with self.assertRaises(ValidationError):
            append_events(
                project_id=project.id,
                agent_id=agent.id,
                session_id=session.id,
                events=[
                    EventInput(type="session.started", occurred_at=timezone.now()),
                    EventInput(type="message.created", occurred_at=timezone.now(), payload={}),
                ],
            )

        self.assertFalse(Event.objects.exists())
        self.assertFalse(Message.objects.exists())
        session.refresh_from_db()
        self.assertEqual(session.next_event_sequence, 1)

    def test_writer_rejects_cross_project_scope(self):
        first = create_domain("First")
        second = create_domain("Second")

        with self.assertRaises(Session.DoesNotExist):
            append_events(
                project_id=first[0].id,
                agent_id=second[2].id,
                session_id=second[3].id,
                events=[EventInput(type="session.started", occurred_at=timezone.now())],
            )

    def test_duplicate_command_event_is_rejected(self):
        project, _, agent, session = create_domain()
        event = EventInput(
            type="message.created",
            occurred_at=timezone.now(),
            command_id="command-1",
            payload={"role": "user", "content": "Proceed", "commandId": "command-1"},
        )
        append_events(
            project_id=project.id,
            agent_id=agent.id,
            session_id=session.id,
            events=[event],
        )

        with self.assertRaises((IntegrityError, ValidationError)), transaction.atomic():
            append_events(
                project_id=project.id,
                agent_id=agent.id,
                session_id=session.id,
                events=[event],
            )
