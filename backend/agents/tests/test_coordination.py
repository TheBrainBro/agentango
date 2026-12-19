import threading

from django.core.exceptions import ObjectDoesNotExist, ValidationError
from django.db import IntegrityError, connection, transaction
from django.test import TestCase, TransactionTestCase
from django.utils import timezone

from agents.models import (
    Agent,
    Artifact,
    CoordinationItem,
    CoordinationStatus,
    Event,
    ProjectEventCursor,
    TaskClaim,
)
from agents.services import EventInput, append_events
from agents.services.agent_lifecycle import archive_agent, delete_agent
from agents.services.coordination import (
    MAX_CONTENT_LENGTH,
    MAX_WAITING_ITEMS,
    change_item,
    claim_issue,
    create_item,
    find_artifacts,
    publish_artifact,
    release_issue,
    respond_to_item,
)
from agents.services.project_lifecycle import delete_project

from .factories import create_domain, end_session, use_database_file
from .test_active_session import MigrationTestCase


class CoordinationTestCase(TestCase):
    def setUp(self):
        self.project, self.repository, self.sender, self.session = create_domain()
        self.recipient = self.add_agent("Frontend")
        self.other_project, _, self.stranger, _ = create_domain("Beta")

    def add_agent(self, name):
        return Agent.objects.create(
            project=self.project, repository=self.repository, name=name, provider="Simulator"
        )

    def create(self, kind="handoff", requested_by="agent", **fields):
        values = {"recipient_id": self.recipient.id, "content": "The API is ready.", **fields}
        return create_item(
            project_id=self.project.id,
            sender_id=self.sender.id,
            kind=kind,
            requested_by=requested_by,
            **values,
        )

    def change(self, item, status, by="user", note=""):
        return change_item(
            project_id=self.project.id, item_id=item.id, status=status, by=by, note=note
        )

    def respond(self, item, status, note="", agent=None):
        return respond_to_item(
            project_id=self.project.id,
            agent_id=(agent or self.recipient).id,
            item_id=item.id,
            status=status,
            note=note,
        )


class ItemTests(CoordinationTestCase):
    def test_what_an_agent_asks_another_waits_for_the_user(self):
        for kind in ("handoff", "review"):
            self.assertEqual(self.create(kind).status, "requested")
            self.assertEqual(self.create(kind, requested_by="user").status, "pending")
        self.assertEqual(self.create("message").status, "pending")
        self.assertEqual(self.create("blocker", recipient_id=None).status, "requested")
        self.assertEqual(self.create("review", recipient_id=None).status, "requested")

    def test_an_approved_handoff_goes_to_its_end_and_the_sender_learns_the_result(self):
        item = self.create()
        self.change(item, "pending")
        self.change(item, "delivered", by="system")
        self.respond(item, "accepted")
        item = self.respond(item, "completed", "Merged in #12.")

        self.assertEqual((item.status, item.note), ("completed", "Merged in #12."))
        result = CoordinationItem.objects.get(kind="message")
        self.assertEqual((result.sender, result.recipient), (self.recipient, self.sender))
        self.assertIn("Merged in #12.", result.content)
        changes = Event.objects.filter(type="coordination.status_changed")
        self.assertEqual(
            [(event.payload["status"], event.payload["by"]) for event in changes],
            [
                ("pending", "user"),
                ("delivered", "system"),
                ("accepted", "agent"),
                ("completed", "agent"),
            ],
        )

    def test_rejects_the_changes_that_the_protocol_does_not_have(self):
        # An agent cannot skip the user.
        requested = self.create()
        for status in ("delivered", "accepted", "completed", "rejected"):
            with self.subTest(status=status), self.assertRaises(ValidationError):
                self.change(requested, status)
        declined = self.change(requested, "declined")
        with self.assertRaises(ValidationError):
            self.change(declined, "pending")
        message = self.change(self.create("message"), "delivered")
        with self.assertRaises(ValidationError):
            self.change(message, "pending")
        blocker = self.create("blocker", recipient_id=None)
        with self.assertRaises(ValidationError):
            self.change(blocker, "pending")
        self.assertEqual(self.change(blocker, "completed").status, "completed")

    def test_only_the_agent_that_received_it_can_answer(self):
        item = self.create(requested_by="user")
        self.change(item, "delivered")
        for agent in (self.sender, self.add_agent("Third"), self.stranger):
            with self.subTest(agent=agent.name), self.assertRaises(ValidationError):
                self.respond(item, "accepted", agent=agent)
        for status in ("pending", "cancelled", "declined"):
            with self.subTest(status=status), self.assertRaises(ValidationError):
                self.respond(item, status, "No")
        with self.assertRaises(ValidationError):
            self.respond(item, "rejected")
        item.refresh_from_db()
        self.assertEqual(item.status, "delivered")

    def test_never_leaves_the_project(self):
        with self.assertRaises(ValidationError):
            self.create(recipient_id=self.stranger.id)
        item = self.create()
        with self.assertRaises(ObjectDoesNotExist):
            change_item(
                project_id=self.other_project.id, item_id=item.id, status="pending", by="user"
            )

    def test_rejects_items_that_make_no_sense(self):
        self.recipient.status = "archived"
        self.recipient.archived_at = timezone.now()
        self.recipient.save()
        cases = [
            {"recipient_id": self.recipient.id},
            {"recipient_id": self.sender.id},
            {"recipient_id": None},
            {"kind": "unknown"},
            {"kind": "blocker", "recipient_id": self.add_agent("Third").id},
            {"recipient_id": self.add_agent("Fourth").id, "content": " "},
            {"recipient_id": self.add_agent("Fifth").id, "content": "a" * (MAX_CONTENT_LENGTH + 1)},
            {"recipient_id": self.add_agent("Sixth").id, "artifacts": [{"kind": "file"}]},
        ]
        for case in cases:
            with self.subTest(case=case), self.assertRaises(ValidationError):
                self.create(**case)
        self.assertFalse(CoordinationItem.objects.exists())

    def test_an_agent_cannot_fill_the_inbox(self):
        for _ in range(MAX_WAITING_ITEMS):
            self.create("message")
        with self.assertRaises(ValidationError):
            self.create("message")
        self.create("message", requested_by="user")

    def test_the_events_are_of_no_conversation(self):
        self.create()
        event = Event.objects.get()
        self.assertEqual((event.session, event.session_sequence), (None, None))
        self.assertEqual((event.agent, event.project_sequence), (self.sender, 1))
        self.assertEqual(event.payload["protocolVersion"], 2)
        self.session.refresh_from_db()
        self.assertEqual(self.session.next_event_sequence, 1)
        for session_id, event_type in (
            (None, "activity.reported"),
            (self.session.id, "task.claimed"),
        ):
            with self.subTest(event_type=event_type), self.assertRaises(ValidationError):
                append_events(
                    project_id=self.project.id,
                    agent_id=self.sender.id,
                    session_id=session_id,
                    events=[EventInput(type=event_type, occurred_at=timezone.now())],
                )

    def test_the_database_asks_for_a_sequence_in_every_conversation(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            Event.objects.create(
                project=self.project,
                agent=self.sender,
                session=self.session,
                project_sequence=1,
                type="activity.reported",
                origin="live",
                occurred_at=timezone.now(),
            )


class ArtifactTests(CoordinationTestCase):
    def test_a_published_artifact_can_be_attached(self):
        artifact = publish_artifact(
            project_id=self.project.id,
            agent_id=self.sender.id,
            kind="commit",
            title="Orders endpoint",
            reference="abc123",
        )
        attached = find_artifacts(project_id=self.project.id, artifact_ids=[artifact.id])
        item = self.create(artifacts=attached)

        self.assertEqual(
            item.artifacts, [{"kind": "commit", "title": "Orders endpoint", "reference": "abc123"}]
        )
        with self.assertRaises(ValidationError):
            find_artifacts(project_id=self.other_project.id, artifact_ids=[artifact.id])


class ClaimTests(CoordinationTestCase):
    def claim(self, agent, issue=7):
        return claim_issue(project_id=self.project.id, agent_id=agent.id, issue=issue)

    def test_only_one_agent_has_an_issue(self):
        claim = self.claim(self.sender)
        self.assertEqual(self.claim(self.sender), claim)
        with self.assertRaisesMessage(ValidationError, "Alpha agent already works on #7."):
            self.claim(self.recipient)
        release_issue(project_id=self.project.id, agent_id=self.sender.id, issue=7, by="agent")
        self.assertEqual(self.claim(self.recipient).agent, self.recipient)

    def test_an_agent_cannot_release_the_issue_of_another(self):
        self.claim(self.sender)
        with self.assertRaises(ValidationError):
            release_issue(
                project_id=self.project.id, agent_id=self.recipient.id, issue=7, by="agent"
            )

    def test_each_project_has_its_own_claims(self):
        self.claim(self.sender)
        claim_issue(project_id=self.other_project.id, agent_id=self.stranger.id, issue=7)
        self.assertEqual(TaskClaim.objects.filter(released_at__isnull=True).count(), 2)

    def test_stays_when_the_conversation_ends(self):
        self.claim(self.sender)
        end_session(self.session)
        with self.assertRaises(ValidationError):
            self.claim(self.recipient)


class LifecycleTests(CoordinationTestCase):
    def setUp(self):
        super().setUp()
        self.sent = self.create()
        self.received = create_item(
            project_id=self.project.id,
            sender_id=self.recipient.id,
            recipient_id=self.sender.id,
            kind="message",
            content="Hello",
            requested_by="agent",
        )
        claim_issue(project_id=self.project.id, agent_id=self.sender.id, issue=7)
        publish_artifact(
            project_id=self.project.id,
            agent_id=self.sender.id,
            kind="file",
            title="Plan",
            reference="docs/plan.md",
        )
        end_session(self.session)

    def test_archiving_an_agent_closes_what_it_had_open(self):
        archive_agent(project_id=self.project.id, agent_id=self.sender.id)

        statuses = set(CoordinationItem.objects.values_list("status", flat=True))
        self.assertEqual(statuses, {CoordinationStatus.CANCELLED})
        self.assertIsNotNone(TaskClaim.objects.get().released_at)

    def test_deleting_an_agent_deletes_what_it_sent_and_received(self):
        delete_agent(project_id=self.project.id, agent_id=self.sender.id)

        for model in (CoordinationItem, TaskClaim, Artifact):
            self.assertFalse(model.objects.exists())
        self.assertTrue(Agent.objects.filter(id=self.recipient.id).exists())

    def test_deleting_a_project_deletes_everything(self):
        delete_project(project_id=self.project.id)

        for model in (CoordinationItem, TaskClaim, Artifact):
            self.assertFalse(model.objects.exists())


class SimultaneousTests(TransactionTestCase):
    def setUp(self):
        self.project, self.repository, self.first, _ = create_domain()
        self.second = Agent.objects.create(
            project=self.project, repository=self.repository, name="Second", provider="Simulator"
        )
        # It copies what exists until now.
        use_database_file(self)
        self.results = []

    def together(self, *calls):
        barrier = threading.Barrier(len(calls))

        def run(call):
            try:
                barrier.wait()
                call()
                self.results.append("done")
            except ValidationError:
                self.results.append("rejected")
            finally:
                connection.close()

        threads = [threading.Thread(target=run, args=(call,)) for call in calls]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        return sorted(self.results)

    def test_two_agents_claim_the_same_issue(self):
        results = self.together(
            *(
                lambda agent=agent: claim_issue(
                    project_id=self.project.id, agent_id=agent.id, issue=7
                )
                for agent in (self.first, self.second)
            )
        )
        self.assertEqual(results, ["done", "rejected"])


class CoordinationMigrationTests(MigrationTestCase):
    def test_keeps_the_events_of_the_conversations(self):
        project, _, agent, session = create_domain()
        self.addCleanup(self.migrate_to_latest)
        apps = self.migrate("0008_remove_working_limit")
        scope = {"project_id": project.id, "agent_id": agent.id, "session_id": session.id}
        now = timezone.now()
        event = apps.get_model("agents", "Event").objects.create(
            **scope,
            session_sequence=1,
            project_sequence=1,
            type="message.created",
            origin="live",
            occurred_at=now,
            payload={"role": "user", "content": "Hi", "commandId": "1"},
        )
        apps.get_model("agents", "Message").objects.create(
            **scope, event=event, role="user", content="Hi", command_id="1", created_at=now
        )
        apps.get_model("agents", "ProjectEventCursor").objects.create(
            project_id=project.id, next_sequence=2
        )

        self.migrate_to_latest()

        stored = Event.objects.get()
        self.assertEqual(
            (stored.id, stored.session, stored.session_sequence), (event.id, session, 1)
        )
        self.assertEqual(stored.message.content, "Hi")
        self.assertEqual(ProjectEventCursor.objects.get().next_sequence, 2)
