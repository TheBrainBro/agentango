import asyncio
import uuid
from pathlib import Path
from unittest.mock import patch

from asgiref.sync import async_to_sync, sync_to_async
from claude_agent_sdk import ResultMessage
from django.core.exceptions import ValidationError

from agents.models import (
    Agent,
    CoordinationItem,
    Message,
    Relationship,
    RuntimeStatus,
    Session,
)
from agents.runtime.claude_code import ClaudeCodeProvider
from agents.runtime.preferences import Preferences
from agents.runtime.service import start_session
from agents.services.coordination import change_item, respond_to_item
from agents.services.relationships import (
    create_relationship,
    delete_relationship,
    follow_relationships,
)

from .factories import create_domain, end_session, separate_codebase
from .test_claude_code import FakeClaudeClient
from .test_delivery import DeliveryTestCase


class OwnSessionClient(FakeClaudeClient):
    """Each agent has its own conversation in Claude Code."""

    async def receive_response(self):
        async for message in super().receive_response():
            if isinstance(message, ResultMessage):
                message.session_id = f"claude-{id(self)}"
            yield message


class RelationshipTestCase(DeliveryTestCase):
    def setUp(self):
        super().setUp()
        # The fake agent answers with all it reads: these tests compare its answers.
        quiet = patch("agents.runtime.base.activity_text", return_value=None)
        quiet.start()
        self.addCleanup(quiet.stop)
        end_session(Session.objects.get(agent=self.sender))
        Agent.objects.filter(id=self.sender.id).update(provider="Claude Code")
        self.turns = []
        self.providers = {}

    def client_for(self, options):
        self.clients.append(OwnSessionClient(options))
        return self.clients[-1]

    def relate(self, kind="review", source=None, target=None):
        return create_relationship(
            project_id=self.project.id,
            kind=kind,
            source_id=(source or self.sender).id,
            target_id=(target or self.recipient).id,
            instructions="Check that the result is right.",
        )

    def provider_of(self, agent):
        """A conversation of the agent that reports how its turns end, as the service does."""
        if agent.id not in self.providers:
            session = Session.objects.create(
                project=self.project,
                agent=agent,
                provider="Claude Code",
                origin="live",
                status=RuntimeStatus.STARTING,
                started_at=agent.created_at,
            )
            provider = ClaudeCodeProvider(
                session.id, self.project.id, agent.id, Path(__file__).parent
            )
            provider.on_turn_completed = lambda item_id, command_id: self.turns.append(
                {
                    "project_id": self.project.id,
                    "agent_id": agent.id,
                    "session_id": session.id,
                    "item_id": item_id,
                    "command_id": command_id,
                }
            )
            self.providers[agent.id] = provider
        return self.providers[agent.id]

    async def turn(self, agent, instruction="", item=None, answers=None, status=None, note=""):
        """A turn of the user, or one that receives an item. Returns what followed from it.

        With `status`, the agent answers in that turn `answers`, or the item that it receives."""
        provider = await sync_to_async(self.provider_of)(agent)
        command_id = item.id if item else uuid.uuid4()
        item_id = item.id if item else None
        if provider.has_history:
            await provider.send(instruction, command_id, Preferences(), item_id=item_id)
        else:
            await provider.start(instruction, command_id, None, item_id)
        if status:
            await sync_to_async(respond_to_item)(
                project_id=self.project.id,
                agent_id=agent.id,
                item_id=(answers or item).id,
                status=status,
                note=note,
            )
        return await sync_to_async(follow_relationships)(**self.turns.pop())

    def play(self, scenario):
        async def play():
            return await scenario()

        return async_to_sync(play)()


class FollowTests(RelationshipTestCase):
    def test_each_turn_sends_its_own_answer_to_review(self):
        self.relate()
        branch = [{"kind": "branch", "title": "Branch", "reference": "feat/sum"}]
        git = patch("agents.services.relationships.describe_work", return_value=(branch, 2))
        git.start()
        self.addCleanup(git.stop)

        async def scenario():
            [first] = await self.turn(self.sender, "Write the result of 1 + 1")
            [second] = await self.turn(self.sender, "Now answer 3")
            await self.turn(self.recipient, item=first)
            return first, second

        first, second = self.play(scenario)

        self.assertEqual(
            (first.sender_request, first.sender_response),
            ("Write the result of 1 + 1", "Done: Write the result of 1 + 1"),
        )
        self.assertEqual(
            (second.sender_request, second.sender_response), ("Now answer 3", "Done: Now answer 3")
        )
        for item in (first, second):
            self.assertEqual(item.content, "Check that the result is right.")
            self.assertEqual(item.requested_by, "relationship")
            self.assertEqual((item.artifacts, item.uncommitted_changes), (branch, 2))
        self.assertNotEqual(first.chain, second.chain)
        self.assertEqual((self.status(first), self.status(second)), ("delivered", "pending"))
        received = Message.objects.get(session__agent=self.recipient, role="user")
        self.assertEqual(
            received.event.payload["coordination"],
            {
                "itemId": str(first.id),
                "kind": "review",
                "senderName": "Alpha agent",
                "requestedBy": "relationship",
                "senderRequest": "Write the result of 1 + 1",
                "senderResponse": "Done: Write the result of 1 + 1",
            },
        )
        prompt = self.providers[self.recipient.id].client.prompts[-1]
        self.assertIn("Alpha agent was asked:\nWrite the result of 1 + 1", prompt)
        self.assertIn("Done: Write the result of 1 + 1", prompt)
        self.assertIn("each time Alpha agent finishes a turn", prompt)

    def test_a_message_starts_no_work(self):
        self.relate("message")

        [item] = self.play(lambda: self.turn(self.sender, "Use port 3000"))

        self.assertEqual((item.kind, item.status, item.artifacts), ("message", "pending", []))
        self.deliver()
        self.assertEqual(self.status(item), "pending")

    def test_only_a_turn_that_ends_well_counts(self):
        provider = self.provider_of(self.recipient)
        calls = []
        provider.on_turn_completed = lambda item_id, command_id: calls.append(command_id)

        async def scenario():
            await provider.start("first", "command-1")
            stopped = asyncio.create_task(provider.send("wait", "command-2", Preferences()))
            async with asyncio.timeout(5):
                while not provider.turn_running:
                    await asyncio.sleep(0.01)
            await provider.stop()
            await stopped
            await provider.send("lose connection", "command-3", Preferences())

        self.play(scenario)

        self.assertEqual(calls, ["command-1"])

    def test_a_cycle_ends(self):
        self.relate(source=self.sender, target=self.recipient)
        self.relate(source=self.recipient, target=self.sender)

        async def scenario():
            [review] = await self.turn(self.sender, "Build it")
            [back] = await self.turn(self.recipient, item=review)
            after = await self.turn(self.sender, item=back)
            return review, back, after

        review, back, after = self.play(scenario)

        self.assertEqual((back.recipient_id, back.chain), (self.sender.id, review.chain))
        self.assertEqual(self.status(back), "delivered")
        self.assertEqual(after, [])

    def test_a_paused_relationship_sends_nothing(self):
        Relationship.objects.filter(id=self.relate().id).update(paused=True)

        self.assertEqual(self.play(lambda: self.turn(self.sender, "Build it")), [])

    def test_what_a_deleted_relationship_sent_still_runs(self):
        relationship = self.relate()
        [item] = self.play(lambda: self.turn(self.sender, "Build it"))

        delete_relationship(project_id=self.project.id, relationship_id=relationship.id)
        self.deliver()

        self.assertEqual(self.status(item), "delivered")
        item.refresh_from_db()
        self.assertIsNone(item.relationship_id)

    def test_the_result_goes_back_to_the_source(self):
        self.relate()
        [item] = self.play(lambda: self.turn(self.sender, "Write the result of 1 + 1"))
        change_item(project_id=self.project.id, item_id=item.id, status="delivered", by="system")

        respond_to_item(
            project_id=self.project.id,
            agent_id=self.recipient.id,
            item_id=item.id,
            status="completed",
            note="1 + 1 = 2 is right.",
        )

        notice = CoordinationItem.objects.get(recipient=self.sender)
        self.assertEqual((notice.kind, notice.requested_by), ("message", "system"))
        self.assertIn("1 + 1 = 2 is right.", notice.content)
        self.assertIn("You did not ask for it", notice.content)


class ServiceTests(RelationshipTestCase):
    def setUp(self):
        super().setUp()
        replacement = patch(
            "agents.runtime.service.follow_relationships_soon",
            lambda **turn: self.turns.append(turn),
        )
        replacement.start()
        self.addCleanup(replacement.stop)
        start_session(
            project_id=self.project.id,
            agent_id=self.sender.id,
            instruction="Now answer 3",
            command_id=uuid.uuid4(),
        )
        self.supervisor.run()

    def test_a_conversation_follows_its_relationships(self):
        [turn] = self.turns
        session = Session.objects.get(agent=self.sender, status=RuntimeStatus.WAITING_FOR_INPUT)
        self.assertEqual((turn["agent_id"], turn["session_id"]), (self.sender.id, session.id))
        self.assertIsNone(turn["item_id"])

    def test_a_review_of_the_user_carries_the_last_answer_of_its_sender(self):
        response = self.post(
            "coordination/",
            commandId=str(uuid.uuid4()),
            kind="review",
            senderId=str(self.sender.id),
            recipientId=str(self.recipient.id),
            content="Check the operation.",
        )
        self.supervisor.run()

        self.assertEqual(response.status_code, 201, response.content)
        sent = response.json()["item"]
        self.assertEqual(
            (sent["senderRequest"], sent["senderResponse"]), ("Now answer 3", "Done: Now answer 3")
        )
        self.assertIn("Done: Now answer 3", self.prompts()[-1])


class RelationshipApiTests(RelationshipTestCase):
    def create(self, **fields):
        data = {
            "kind": "review",
            "sourceId": str(self.sender.id),
            "targetId": str(self.recipient.id),
            "instructions": "Review every change.",
            **fields,
        }
        return self.post("relationships/", **data)

    def test_the_user_creates_pauses_and_deletes_one(self):
        response = self.create()
        self.assertEqual(response.status_code, 201, response.content)
        relationship = response.json()
        self.assertEqual(relationship["paused"], False)
        path = f"{self.path}/relationships/{relationship['id']}/"

        paused = self.client.patch(path, {"paused": True}, content_type="application/json")
        self.assertEqual(paused.json()["paused"], True)
        bootstrap = self.client.get(f"{self.path}/bootstrap/").json()
        self.assertEqual([item["id"] for item in bootstrap["relationships"]], [relationship["id"]])

        self.assertEqual(self.client.delete(path).status_code, 204)
        self.assertFalse(Relationship.objects.exists())

    def test_a_reviewer_starts_a_new_conversation_for_each_review(self):
        other = Agent.objects.create(
            project=self.project,
            repository=separate_codebase(self, self.project, "planner"),
            name="Planner",
            provider="Simulator",
        )
        self.assertEqual(self.create(kind="handoff", targetId=str(other.id)).status_code, 201)
        other.refresh_from_db()
        self.assertFalse(other.new_conversation_per_task)

        self.assertEqual(self.create().status_code, 201)
        self.recipient.refresh_from_db()
        self.assertTrue(self.recipient.new_conversation_per_task)
        self.sender.refresh_from_db()
        self.assertFalse(self.sender.new_conversation_per_task)

    def test_rejects_what_is_not_allowed(self):
        self.create()
        _, _, stranger, _ = create_domain("Beta")
        for fields in (
            {},
            {"targetId": str(self.sender.id)},
            {"targetId": str(stranger.id)},
            {"kind": "blocker"},
            {"kind": "handoff", "instructions": " "},
        ):
            with self.subTest(fields=fields):
                self.assertIn(self.create(**fields).status_code, (400, 422))
        self.assertEqual(Relationship.objects.count(), 1)

    def test_never_reaches_another_project(self):
        relationship = self.relate()
        other, _, _, _ = create_domain("Beta")
        path = f"/api/v1/projects/{other.id}/relationships/{relationship.id}/"

        self.assertEqual(self.client.delete(path).status_code, 404)
        self.assertTrue(Relationship.objects.exists())

    def test_ends_with_its_agents(self):
        self.relate()
        response = self.client.patch(
            f"{self.path}/agents/{self.recipient.id}/",
            {"status": "archived"},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(Relationship.objects.exists())
        with self.assertRaises(ValidationError):
            self.relate()
