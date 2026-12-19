import json
import uuid
from unittest.mock import patch

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone

from agents.api.serializers import EventSerializer
from agents.mcp.connections import Caller
from agents.mcp.tools import TOOLS, call_tool
from agents.models import Agent, Event, KnowledgeEntry, ProjectEventCursor
from agents.services import EventInput, append_events
from agents.services.activity import INSTRUCTIONS
from agents.services.agent_lifecycle import archive_agent, delete_agent
from agents.services.coordination import PROTOCOL_VERSION
from agents.services.knowledge import (
    MAX_CONTENT_LENGTH,
    MAX_TITLE_LENGTH,
    delete_entry,
    save_entry,
    search_entries,
)
from agents.services.project_lifecycle import delete_project

from .factories import create_domain, end_session


class KnowledgeTestCase(TestCase):
    def setUp(self):
        self.project, self.repository, self.agent, self.session = create_domain()
        end_session(self.session)
        self.other_project, _, self.stranger, _ = create_domain("Beta")

    def call(self, name, agent=None, **arguments):
        agent = agent or self.agent
        return call_tool(Caller(agent.project_id, agent.id), name, arguments)

    def ok(self, name, agent=None, **arguments):
        text, failed = self.call(name, agent, **arguments)
        self.assertFalse(failed, text)
        return json.loads(text)

    def save(self, **fields):
        return save_entry(
            project_id=self.project.id,
            **{"kind": "finding", "title": "Title", "content": "Content", **fields},
        )


class ServiceTests(KnowledgeTestCase):
    def test_an_agent_writes_an_entry_as_an_event(self):
        entry = self.save(agent_id=self.agent.id, title="  SQLite  has one writer ")

        self.assertEqual(entry.title, "SQLite has one writer")
        self.assertEqual((entry.created_by, entry.created_by_agent), ("agent", self.agent))
        self.assertEqual(entry.created_by_name, "Alpha agent")
        event = Event.objects.get(type="knowledge.created")
        self.assertEqual(event.agent, self.agent)
        self.assertIsNone(event.session)
        self.assertEqual(event.payload["entryId"], str(entry.id))
        self.assertEqual(event.payload["protocolVersion"], PROTOCOL_VERSION)
        self.assertEqual(event.payload["by"], "agent")

    def test_the_user_writes_without_an_agent(self):
        entry = self.save(kind="decision")

        self.assertEqual((entry.created_by, entry.created_by_agent), ("user", None))
        event = Event.objects.get(type="knowledge.created")
        self.assertIsNone(event.agent)
        self.assertIsNone(EventSerializer(event).data["agentId"])

    def test_an_edit_keeps_who_wrote_it_and_says_who_changed_it(self):
        entry = self.save(agent_id=self.agent.id)
        changed = self.save(entry_id=entry.id, content="Corrected")

        self.assertEqual(changed.content, "Corrected")
        self.assertEqual((changed.created_by, changed.updated_by), ("agent", "user"))
        self.assertEqual(changed.created_by_agent, self.agent)
        self.assertEqual(
            list(Event.objects.values_list("type", flat=True)),
            ["knowledge.created", "knowledge.updated"],
        )

    def test_an_edit_that_changes_nothing_records_nothing(self):
        entry = self.save()
        self.save(entry_id=entry.id)

        self.assertEqual(Event.objects.filter(type__startswith="knowledge.").count(), 1)

    def test_deleting_keeps_what_it_said_in_its_events(self):
        entry = self.save(agent_id=self.agent.id)
        delete_entry(project_id=self.project.id, entry_id=entry.id, agent_id=self.agent.id)

        self.assertFalse(KnowledgeEntry.objects.exists())
        created = Event.objects.get(type="knowledge.created")
        self.assertEqual(created.payload["content"], "Content")
        self.assertTrue(Event.objects.filter(type="knowledge.deleted").exists())

    def test_rejects_what_breaks_the_rules(self):
        for fields in (
            {"kind": "summary"},
            {"title": " "},
            {"content": "\n"},
            {"title": "x" * (MAX_TITLE_LENGTH + 1)},
            {"content": "x" * (MAX_CONTENT_LENGTH + 1)},
        ):
            with self.subTest(fields=fields), self.assertRaises(ValidationError):
                self.save(**fields)
        self.assertFalse(KnowledgeEntry.objects.exists())

    def test_a_project_has_a_limit_of_entries(self):
        with patch("agents.services.knowledge.MAX_ENTRIES", 2):
            self.save()
            self.save()
            with self.assertRaisesMessage(ValidationError, "Merge or delete"):
                self.save()

    def test_never_reaches_another_project(self):
        entry = self.save()

        with self.assertRaises(KnowledgeEntry.DoesNotExist):
            save_entry(
                project_id=self.other_project.id,
                entry_id=entry.id,
                kind="finding",
                title="Stolen",
                content="Stolen",
            )
        with self.assertRaises(KnowledgeEntry.DoesNotExist):
            delete_entry(project_id=self.other_project.id, entry_id=entry.id)
        with self.assertRaises(ValidationError):
            self.save(agent_id=self.stranger.id)
        self.assertEqual(search_entries(project_id=self.other_project.id), [])
        self.assertEqual(KnowledgeEntry.objects.get().title, "Title")

    def test_an_archived_agent_cannot_write(self):
        archive_agent(project_id=self.project.id, agent_id=self.agent.id)

        with self.assertRaises(ValidationError):
            self.save(agent_id=self.agent.id)

    def test_only_knowledge_events_go_without_an_agent(self):
        with self.assertRaises(ValidationError):
            append_events(
                project_id=self.project.id,
                agent_id=None,
                session_id=None,
                events=[
                    EventInput(type="artifact.published", occurred_at=timezone.now(), payload={})
                ],
            )

    def test_the_database_also_requires_an_agent_for_other_events(self):
        cursor = ProjectEventCursor.objects.create(project=self.project)
        with self.assertRaises(IntegrityError), transaction.atomic():
            Event.objects.create(
                project=self.project,
                project_sequence=cursor.next_sequence,
                type="task.claimed",
                origin="live",
                occurred_at=timezone.now(),
            )

    def test_an_agent_cannot_write_in_the_name_of_the_user(self):
        with self.assertRaises(ValidationError):
            append_events(
                project_id=self.project.id,
                agent_id=self.agent.id,
                session_id=None,
                events=[
                    EventInput(
                        type="knowledge.created",
                        occurred_at=timezone.now(),
                        payload={
                            "entryId": str(uuid.uuid4()),
                            "kind": "finding",
                            "title": "Title",
                            "content": "Content",
                            "by": "user",
                        },
                    )
                ],
            )


class SearchTests(KnowledgeTestCase):
    def test_finds_the_entries_with_most_words_and_the_title_first(self):
        content = self.save(title="Database", content="SQLite has one writer")
        title = self.save(title="SQLite writer", content="Never wait inside a transaction")
        self.save(title="Logos", content="Follow the branding guide")

        found = search_entries(project_id=self.project.id, query="sqlite WRITER")

        self.assertEqual(found, [title, content])

    def test_without_a_query_gives_the_latest(self):
        first = self.save(title="First")
        second = self.save(title="Second")

        self.assertEqual(search_entries(project_id=self.project.id), [second, first])

    def test_filters_by_kind(self):
        decision = self.save(kind="decision", content="Use SQLite")
        self.save(kind="pitfall", content="SQLite locks")

        found = search_entries(project_id=self.project.id, query="sqlite", kind="decision")
        self.assertEqual(found, [decision])


class ToolTests(KnowledgeTestCase):
    def test_agents_write_search_correct_and_delete(self):
        saved = self.ok(
            "save_knowledge",
            kind="pitfall",
            title="Migrations",
            content="Never apply them to a real database.",
        )
        found = self.ok("search_knowledge", query="migrations")
        self.assertEqual([entry["id"] for entry in found["entries"]], [saved["id"]])
        self.assertEqual(found["entries"][0]["by"], "Alpha agent")

        corrected = self.ok(
            "save_knowledge",
            id=saved["id"],
            kind="pitfall",
            title="Migrations",
            content="Only makemigrations.",
        )
        self.assertEqual(corrected["content"], "Only makemigrations.")
        self.assertEqual(KnowledgeEntry.objects.count(), 1)

        self.assertTrue(self.ok("delete_knowledge", id=saved["id"])["deleted"])
        self.assertEqual(self.ok("search_knowledge")["entries"], [])

    def test_the_entries_of_the_user_say_so(self):
        self.save(kind="decision", title="Spanish", content="Talk to the user in Spanish.")

        [entry] = self.ok("search_knowledge")["entries"]
        self.assertEqual(entry["by"], "the user")

    def test_another_project_is_not_reachable(self):
        entry = self.save()

        for name, arguments in (
            (
                "save_knowledge",
                {"id": str(entry.id), "kind": "finding", "title": "X", "content": "Y"},
            ),
            ("delete_knowledge", {"id": str(entry.id)}),
        ):
            with self.subTest(name=name):
                text, failed = self.call(name, self.stranger, **arguments)
                self.assertTrue(failed)
                self.assertEqual(text, "It is not in this project.")
        self.assertEqual(self.ok("search_knowledge", self.stranger)["entries"], [])

    def test_the_tools_check_their_limits(self):
        text, failed = self.call(
            "save_knowledge", kind="finding", title="x" * (MAX_TITLE_LENGTH + 1), content="Y"
        )
        self.assertTrue(failed, text)
        text, failed = self.call("save_knowledge", kind="summary", title="X", content="Y")
        self.assertTrue(failed, text)

    def test_every_provider_gets_them_and_is_told_to_use_them(self):
        self.assertTrue({"search_knowledge", "save_knowledge", "delete_knowledge"} <= TOOLS.keys())
        self.assertIn("search_knowledge", INSTRUCTIONS)
        self.assertIn("save_knowledge", INSTRUCTIONS)


class LifecycleTests(KnowledgeTestCase):
    def test_entries_and_their_history_stay_when_their_agent_is_deleted(self):
        entry = self.save(agent_id=self.agent.id)
        self.save(entry_id=entry.id, agent_id=self.agent.id, content="Changed")
        name = self.agent.name

        delete_agent(project_id=self.project.id, agent_id=self.agent.id)

        entry.refresh_from_db()
        self.assertIsNone(entry.created_by_agent)
        self.assertEqual((entry.created_by_name, entry.updated_by_name), (name, name))
        events = Event.objects.filter(type__startswith="knowledge.")
        self.assertEqual(events.count(), 2)
        self.assertFalse(events.filter(agent__isnull=False).exists())
        [found] = self.ok("search_knowledge", self.agent_of_project())["entries"]
        self.assertEqual(found["by"], name)

    def test_deleting_the_project_deletes_its_knowledge(self):
        self.save(agent_id=self.agent.id)
        self.save()

        delete_project(project_id=self.project.id)

        self.assertFalse(KnowledgeEntry.objects.exists())
        self.assertFalse(Event.objects.filter(project_id=self.project.id).exists())

    def agent_of_project(self):
        return Agent.objects.create(
            project=self.project, repository=self.repository, name="New", provider="Simulator"
        )


class ApiTests(KnowledgeTestCase):
    def setUp(self):
        super().setUp()
        self.path = f"/api/v1/projects/{self.project.id}/knowledge/"

    def create(self, **fields):
        body = {"kind": "decision", "title": "Title", "content": "Content", **fields}
        return self.client.post(self.path, body, content_type="application/json")

    def test_the_user_creates_lists_edits_and_deletes(self):
        response = self.create(title="Use worktrees")
        self.assertEqual(response.status_code, 201, response.content)
        entry = response.json()
        self.assertEqual(entry["createdBy"], {"kind": "user", "agentId": None, "name": ""})

        listed = self.client.get(self.path).json()["results"]
        self.assertEqual([item["id"] for item in listed], [entry["id"]])

        path = f"{self.path}{entry['id']}/"
        changed = self.client.patch(path, {"content": "Always"}, content_type="application/json")
        self.assertEqual(changed.status_code, 200, changed.content)
        self.assertEqual(
            (changed.json()["title"], changed.json()["content"]), ("Use worktrees", "Always")
        )

        self.assertEqual(self.client.delete(path).status_code, 204)
        self.assertEqual(self.client.get(self.path).json()["results"], [])

    def test_searches_and_filters(self):
        self.create(title="SQLite", kind="pitfall")
        self.create(title="Logos")

        found = self.client.get(self.path, {"query": "sqlite"}).json()["results"]
        self.assertEqual([item["title"] for item in found], ["SQLite"])
        found = self.client.get(self.path, {"kind": "decision"}).json()["results"]
        self.assertEqual([item["title"] for item in found], ["Logos"])
        self.assertEqual(self.client.get(self.path, {"kind": "other"}).status_code, 422)

    def test_shows_the_agent_by_its_name_of_now(self):
        self.save(agent_id=self.agent.id)
        Agent.objects.filter(id=self.agent.id).update(name="Renamed")

        [entry] = self.client.get(self.path).json()["results"]
        self.assertEqual(
            entry["createdBy"], {"kind": "agent", "agentId": str(self.agent.id), "name": "Renamed"}
        )

    def test_rejects_what_breaks_the_rules(self):
        for fields in ({"kind": "summary"}, {"title": " "}, {"content": "x" * 2001}):
            with self.subTest(fields=fields):
                self.assertIn(self.create(**fields).status_code, (400, 422))
        self.assertFalse(KnowledgeEntry.objects.exists())

    def test_never_reaches_another_project(self):
        entry = self.save()
        path = f"/api/v1/projects/{self.other_project.id}/knowledge/{entry.id}/"

        self.assertEqual(self.client.delete(path).status_code, 404)
        response = self.client.patch(path, {"title": "X"}, content_type="application/json")
        self.assertEqual(response.status_code, 404)
        other = self.client.get(f"/api/v1/projects/{self.other_project.id}/knowledge/")
        self.assertEqual(other.json()["results"], [])
        self.assertTrue(KnowledgeEntry.objects.exists())
