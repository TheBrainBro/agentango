from types import SimpleNamespace
from unittest.mock import patch

from django.core.exceptions import ValidationError

from agents.models import Agent, CoordinationItem, Relationship, Template
from agents.runtime.service import _wants_new_conversation
from agents.services.coordination import change_item
from agents.services.relationships import change_relationship, create_relationship

from .factories import separate_codebase
from .test_relationships import RelationshipTestCase


class CycleTestCase(RelationshipTestCase):
    def setUp(self):
        super().setUp()
        git = patch(
            "agents.services.relationships.describe_work",
            side_effect=lambda project_id, agent_id: (
                [{"kind": "branch", "title": "Branch", "reference": f"work/{agent_id}"}],
                0,
            ),
        )
        git.start()
        self.addCleanup(git.stop)
        self.dev, self.judge = self.sender, self.recipient

    def add_agent(self, name):
        return Agent.objects.create(
            project=self.project,
            repository=separate_codebase(self, self.project, name),
            name=name,
            provider="Claude Code",
        )

    def arrow(self, source, target, kind="handoff", max_rounds=None):
        return create_relationship(
            project_id=self.project.id,
            kind=kind,
            source_id=source.id,
            target_id=target.id,
            instructions=f"Work for {target.name}.",
            max_rounds=max_rounds,
        )

    def review_cycle(self, max_rounds=2):
        return self.arrow(self.dev, self.judge, "review", max_rounds)

    def notices(self):
        return list(CoordinationItem.objects.filter(kind="blocker", status="requested"))


class ReviewCycleTests(CycleTestCase):
    def test_the_work_goes_back_until_the_reviewer_says_that_it_is_right(self):
        self.review_cycle(max_rounds=3)
        summary = self.add_agent("Summary")
        self.arrow(self.judge, summary)

        async def scenario():
            [review] = await self.turn(self.dev, "Write a sum")
            [back] = await self.turn(
                self.judge, item=review, status="needs_changes", note="Add a test."
            )
            [again] = await self.turn(self.dev, item=back, status="completed", note="Added.")
            onward = await self.turn(self.judge, item=again, status="completed", note="Good.")
            return review, back, again, onward

        review, back, again, [onward] = self.play(scenario)

        self.assertEqual(
            (back.kind, back.sender_id, back.recipient_id, back.sender_response),
            ("handoff", self.judge.id, self.dev.id, "Add a test."),
        )
        self.assertEqual([item.round for item in (review, back, again)], [1, 2, 2])
        self.assertEqual({item.chain for item in (review, back, again, onward)}, {review.chain})
        # The reviewer can judge the second round only with the task and the changes.
        self.assertIn("Write a sum", again.sender_request)
        self.assertIn("Add a test.", again.sender_request)
        # The next agent gets the work, not only the answer of the reviewer.
        self.assertEqual(onward.recipient_id, summary.id)
        self.assertIn("Good.", onward.sender_response)
        self.assertIn(again.sender_response, onward.sender_response)
        self.assertIn(f"work/{self.dev.id}", [item["reference"] for item in onward.artifacts])
        self.assertEqual(self.notices(), [])

    def test_the_reviewer_knows_that_it_decides(self):
        self.review_cycle()

        async def scenario():
            [review] = await self.turn(self.dev, "Write a sum")
            await self.turn(self.judge, item=review, status="completed", note="Good.")

        self.play(scenario)

        prompt = self.providers[self.judge.id].client.prompts[-1]
        self.assertIn("needs_changes", prompt)
        self.assertIn(f"Agentango sends that to {self.dev.name}", prompt)

    def test_it_stops_at_its_limit_and_tells_the_user(self):
        cycle = self.review_cycle(max_rounds=2)
        self.arrow(self.judge, self.add_agent("Summary"))

        async def scenario():
            [review] = await self.turn(self.dev, "Write a sum")
            [back] = await self.turn(self.judge, item=review, status="needs_changes", note="A")
            [again] = await self.turn(self.dev, item=back)
            return await self.turn(self.judge, item=again, status="needs_changes", note="Still B")

        self.assertEqual(self.play(scenario), [])

        [notice] = self.notices()
        self.assertEqual((notice.relationship_id, notice.recipient_id), (cycle.id, None))
        self.assertIn("after 2 rounds", notice.content)
        self.assertIn("Still B", notice.content)
        # The developer reads the last changes with its next turn, without starting one.
        told = CoordinationItem.objects.get(recipient=self.dev, kind="message")
        self.assertIn("Still B", told.content)

    def test_new_instructions_of_the_user_begin_the_rounds_again(self):
        self.review_cycle(max_rounds=1)

        async def scenario():
            [review] = await self.turn(self.dev, "Write a sum")
            await self.turn(self.judge, item=review, status="needs_changes", note="A")
            stopped = self.notices_later()
            [fresh] = await self.turn(self.dev, "Use integers")
            return await stopped, review, fresh

        stopped, review, fresh = self.play(scenario)

        self.assertEqual(stopped, 1)
        self.assertNotEqual(fresh.chain, review.chain)
        self.assertEqual(fresh.round, 1)
        self.assertEqual(self.notices(), [])

    async def notices_later(self):
        return await CoordinationItem.objects.filter(kind="blocker").acount()

    def test_an_answer_about_older_work_does_not_send_it_back(self):
        self.review_cycle()

        async def scenario():
            [old] = await self.turn(self.dev, "Write a sum")
            await CoordinationItem.objects.filter(id=old.id).aupdate(status="delivered")
            [fresh] = await self.turn(self.dev, "Use integers")
            late = await self.turn_of_delivered(old)
            return fresh, late

        fresh, late = self.play(scenario)

        self.assertEqual(late, [])
        self.assertEqual(self.status(fresh), "pending")
        self.assertEqual(self.notices(), [])

    async def turn_of_delivered(self, item):
        await CoordinationItem.objects.filter(id=item.id).aupdate(status="pending")
        return await self.turn(self.judge, item=item, status="needs_changes", note="Old")

    def test_work_that_the_reviewer_has_not_begun_is_replaced(self):
        self.review_cycle()

        async def scenario():
            [old] = await self.turn(self.dev, "Write a sum")
            [fresh] = await self.turn(self.dev, "Use integers")
            return old, fresh

        old, fresh = self.play(scenario)

        self.assertEqual((self.status(old), self.status(fresh)), ("cancelled", "pending"))

    def test_a_reviewer_that_does_not_decide_can_do_it_later(self):
        self.review_cycle()

        async def scenario():
            [review] = await self.turn(self.dev, "Write a sum")
            nothing = await self.turn(self.judge, item=review)
            asked = await self.notices_later()
            back = await self.turn(
                self.judge, "So?", answers=review, status="needs_changes", note="Add a test."
            )
            return nothing, asked, back

        nothing, asked, [back] = self.play(scenario)

        self.assertEqual((nothing, asked), ([], 1))
        self.assertEqual((back.recipient_id, back.sender_response), (self.dev.id, "Add a test."))
        self.assertEqual(self.notices(), [])

    def test_a_reviewer_that_rejects_stops_it(self):
        self.review_cycle()

        async def scenario():
            [review] = await self.turn(self.dev, "Write a sum")
            return await self.turn(self.judge, item=review, status="rejected", note="No access")

        self.assertEqual(self.play(scenario), [])
        self.assertIn("No access", self.notices()[0].content)

    def test_a_paused_cycle_sends_nothing_back(self):
        cycle = self.review_cycle()

        async def scenario():
            [review] = await self.turn(self.dev, "Write a sum")
            await Relationship.objects.filter(id=cycle.id).aupdate(paused=True)
            return await self.turn(self.judge, item=review, status="needs_changes", note="A")

        self.assertEqual(self.play(scenario), [])

    def test_the_changes_go_to_the_conversation_that_did_the_work(self):
        cycle = self.review_cycle()
        busy = SimpleNamespace(new_conversation_per_task=True)
        fields = {"recipient": busy, "relationship": cycle, "relationship_id": cycle.id}

        self.assertTrue(_wants_new_conversation(SimpleNamespace(kind="review", **fields)))
        self.assertFalse(_wants_new_conversation(SimpleNamespace(kind="handoff", **fields)))


class ChainCycleTests(CycleTestCase):
    def setUp(self):
        super().setUp()
        self.tester = self.add_agent("Tester")
        self.arrow(self.dev, self.judge)
        self.arrow(self.judge, self.tester)
        self.back = self.arrow(self.tester, self.dev, max_rounds=1)

    async def round(self, first):
        [second] = await self.turn(self.judge, item=first, status="completed", note="Done")
        return second

    def test_the_last_one_sends_it_back_to_the_first(self):
        async def scenario():
            [first] = await self.turn(self.dev, "Build it")
            test = await self.round(first)
            [back] = await self.turn(
                self.tester, item=test, status="needs_changes", note="It fails"
            )
            [again] = await self.turn(self.dev, item=back)
            test = await self.round(again)
            end = await self.turn(self.tester, item=test, status="needs_changes", note="It fails 2")
            return back, again, end

        back, again, end = self.play(scenario)

        self.assertEqual((back.recipient_id, back.content), (self.dev.id, self.back.instructions))
        self.assertEqual((again.recipient_id, again.round), (self.judge.id, 2))
        self.assertEqual(end, [])
        self.assertIn("after 1 round,", self.notices()[0].content)

    def test_it_ends_when_the_last_one_says_that_it_is_right(self):
        async def scenario():
            [first] = await self.turn(self.dev, "Build it")
            test = await self.round(first)
            return await self.turn(self.tester, item=test, status="completed", note="It works")

        self.assertEqual(self.play(scenario), [])
        self.assertEqual(self.notices(), [])


class CycleRulesTests(CycleTestCase):
    def test_the_rounds_have_limits(self):
        for kind, rounds in (("review", 0), ("review", 11), ("message", 2)):
            with self.subTest(kind=kind, rounds=rounds), self.assertRaises(ValidationError):
                self.arrow(self.dev, self.judge, kind, rounds)

    def test_the_user_changes_the_rounds(self):
        cycle = self.review_cycle()
        path = f"{self.path}/relationships/{cycle.id}/"

        changed = self.client.patch(path, {"maxRounds": 5}, content_type="application/json")
        self.assertEqual(changed.json()["maxRounds"], 5)
        plain = change_relationship(
            project_id=self.project.id, relationship_id=cycle.id, max_rounds=None
        )
        self.assertIsNone(plain.max_rounds)

    def test_a_review_without_rounds_does_not_go_back(self):
        self.relate()

        async def scenario():
            [review] = await self.turn(self.dev, "Write a sum")
            return await self.turn(self.judge, item=review, status="needs_changes", note="A test")

        self.assertEqual(self.play(scenario), [])
        told = CoordinationItem.objects.get(recipient=self.dev)
        self.assertEqual(told.kind, "message")
        self.assertIn("asks for changes in", told.content)

    def test_a_finished_answer_does_not_change(self):
        item = self.create("review")
        for status in ("delivered", "needs_changes"):
            change_item(project_id=self.project.id, item_id=item.id, status=status, by="agent")
        with self.assertRaises(ValidationError):
            change_item(project_id=self.project.id, item_id=item.id, status="completed", by="agent")


class TemplateTests(CycleTestCase):
    def setUp(self):
        super().setUp()
        support = patch("agents.api.views.require_worktree_support")
        self.support = support.start()
        self.addCleanup(support.stop)

    def group(self, **fields):
        return {
            "agents": [
                {"key": "a", "name": "Builder", "provider": "Claude Code", "x": 0, "y": 0},
                {"key": "b", "name": "Checker", "provider": "Codex", "x": 460, "y": 0},
            ],
            "relationships": [
                {
                    "source": "a",
                    "target": "b",
                    "kind": "review",
                    "instructions": "Check it.",
                    "maxRounds": 3,
                }
            ],
            **fields,
        }

    def create_group(self, **fields):
        return self.post(
            "agent-groups/", repositoryId=str(self.repository.id), **self.group(**fields)
        )

    def save(self, **fields):
        return self.client.post(
            "/api/v1/templates/",
            {"name": "Mine", **self.group(), **fields},
            content_type="application/json",
        )

    def test_creates_the_agents_and_their_relationships(self):
        response = self.create_group()

        self.assertEqual(response.status_code, 201, response.content)
        created = response.json()
        builder, checker = created["agents"]
        [arrow] = created["relationships"]
        self.assertEqual((builder["name"], checker["name"]), ("Builder", "Checker"))
        self.assertEqual({builder["workspaceMode"], checker["workspaceMode"]}, {"worktree"})
        self.assertTrue(checker["newConversationPerTask"])
        self.assertEqual(
            (arrow["sourceId"], arrow["targetId"], arrow["maxRounds"]),
            (builder["id"], checker["id"], 3),
        )

    def test_creates_all_of_it_or_nothing(self):
        before = Agent.objects.count()
        taken = [
            {"key": "a", "name": "Builder", "provider": "Claude Code"},
            {"key": "b", "name": self.dev.name, "provider": "Codex"},
        ]

        response = self.create_group(agents=taken)

        self.assertIn(response.status_code, (400, 422))
        self.assertEqual(Agent.objects.count(), before)
        self.assertFalse(Relationship.objects.exists())

    def test_the_ones_of_agentango_can_be_created(self):
        for template in self.client.get("/api/v1/templates/").json()["results"]:
            with self.subTest(template=template["name"]):
                self.assertTrue(template["builtIn"])
                agents = [
                    {
                        **agent,
                        "provider": "Claude Code",
                        "name": f"{template['id']} {agent['name']}",
                    }
                    for agent in template["agents"]
                ]
                response = self.create_group(agents=agents, relationships=template["relationships"])
                self.assertEqual(response.status_code, 201, response.content)

    def test_the_user_saves_and_deletes_one(self):
        saved = self.save()
        self.assertEqual(saved.status_code, 201, saved.content)
        self.assertFalse(saved.json()["builtIn"])
        self.assertEqual(saved.json()["relationships"][0]["maxRounds"], 3)
        listed = self.client.get("/api/v1/templates/").json()["results"]
        self.assertEqual(listed[-1]["name"], "Mine")

        path = f"/api/v1/templates/{saved.json()['id']}/"
        self.assertEqual(self.client.delete(path).status_code, 204)
        self.assertFalse(Template.objects.exists())

    def test_rejects_what_could_not_be_created(self):
        self.save()
        arrow = self.group()["relationships"][0]
        for fields in (
            {"name": "mine"},
            {"name": "Implement and review"},
            {"name": "Other", "agents": []},
            {"name": "Other", "relationships": [{**arrow, "target": "nobody"}]},
            {"name": "Other", "relationships": [arrow, arrow]},
            {"name": "Other", "relationships": [{**arrow, "maxRounds": 99}]},
        ):
            with self.subTest(fields=fields):
                self.assertIn(self.save(**fields).status_code, (400, 422))
        self.assertEqual(Template.objects.count(), 1)
