from unittest.mock import Mock, patch

from agents.models import Agent, CoordinationItem, Message, Session
from agents.runtime.service import deliver_waiting_soon
from agents.services.coordination import (
    create_item,
    deliver,
    next_work,
    report_waiting,
    respond_to_item,
    settle_waiting,
)
from agents.services.waiting import waiting_in, waiting_of

from .test_cycles import CycleTestCase


class WaitingTestCase(CycleTestCase):
    """A sends work to B and C, and both send theirs to D, which waits for all of it."""

    def setUp(self):
        super().setUp()
        self.a, self.b = self.dev, self.judge
        self.c = self.add_agent("Writer")
        self.d = self.add_agent("Joiner")
        Agent.objects.filter(id=self.d.id).update(wait_for_all=True)
        self.d.refresh_from_db()
        self.arrow(self.a, self.b)
        self.arrow(self.a, self.c)
        self.arrow(self.b, self.d)
        self.arrow(self.c, self.d)

    def fan_out(self):
        """A works, and B and C get its work."""

        async def scenario():
            return await self.turn(self.a, "Write the release notes")

        return {item.recipient_id: item for item in self.play(scenario)}

    def finish(self, agent, item, **answer):
        async def scenario():
            return await self.turn(agent, item=item, **answer)

        return self.play(scenario)

    def held(self):
        return next_work(self.d.id)

    def fail_on(self, agent, item):
        """The agent received the work, and its conversation failed."""
        session = self.provider_of(agent).session_id
        CoordinationItem.objects.filter(id=item.id).update(status="delivered")
        Session.objects.filter(id=session).update(status="failed")


class WaitForAllTests(WaitingTestCase):
    def test_the_agent_starts_once_with_the_work_of_both(self):
        work = self.fan_out()
        [from_b] = self.finish(self.b, work[self.b.id])

        self.assertIsNone(self.held())
        self.assertEqual(
            [agent.name for agent in waiting_of(self.d, from_b.chain).waits_for()], ["Writer"]
        )

        [from_c] = self.finish(self.c, work[self.c.id])

        self.assertEqual(self.held(), from_b)
        self.assertEqual(waiting_in(self.project.id), [])

        async def joined():
            return await self.turn(self.d, item=from_b, status="completed", note="Merged.")

        self.play(joined)

        self.assertEqual({self.status(item) for item in (from_b, from_c)}, {"completed"})
        received = Message.objects.filter(session__agent=self.d, role="user")
        self.assertEqual(
            {message.event.payload["coordination"]["itemId"] for message in received},
            {str(from_b.id), str(from_c.id)},
        )
        # Both sources hear the one answer.
        reports = CoordinationItem.objects.filter(kind="message", sender=self.d)
        self.assertEqual({item.recipient_id for item in reports}, {self.b.id, self.c.id})

    def test_without_the_setting_each_arrow_starts_its_own_work(self):
        Agent.objects.filter(id=self.d.id).update(wait_for_all=False)
        work = self.fan_out()

        [from_b] = self.finish(self.b, work[self.b.id])

        self.assertEqual(self.held(), from_b)

    def test_the_turn_says_that_the_work_arrived_together(self):
        work = self.fan_out()
        [from_b] = self.finish(self.b, work[self.b.id])
        [from_c] = self.finish(self.c, work[self.c.id])
        session = self.provider_of(self.d).session_id

        texts = deliver(
            project_id=self.project.id, agent_id=self.d.id, session_id=session, item_id=from_b.id
        )

        self.assertEqual(len(texts), 3)
        self.assertIn(str(from_c.id), texts[1])
        self.assertIn("arrived from 2 agents", texts[2])
        self.assertIn(f"respond_handoff on {from_b.id}", texts[2])

    def test_an_arrow_that_the_chain_cannot_reach_does_not_count(self):
        outsider = self.add_agent("Outsider")
        self.arrow(outsider, self.d)
        work = self.fan_out()
        [from_b] = self.finish(self.b, work[self.b.id])
        self.finish(self.c, work[self.c.id])

        self.assertEqual(self.held(), from_b)

    def test_newer_work_of_the_same_arrow_replaces_the_older(self):
        work = self.fan_out()
        [older] = self.finish(self.b, work[self.b.id])
        newer = create_item(
            project_id=self.project.id,
            sender_id=self.b.id,
            recipient_id=self.d.id,
            kind="handoff",
            content="The second round.",
            requested_by="relationship",
            relationship_id=older.relationship_id,
            chain=older.chain,
            round=2,
        )
        [from_c] = self.finish(self.c, work[self.c.id])

        self.assertEqual(self.held(), newer)
        deliver(
            project_id=self.project.id,
            agent_id=self.d.id,
            session_id=self.provider_of(self.d).session_id,
            item_id=newer.id,
        )
        self.assertEqual(
            [self.status(item) for item in (older, newer, from_c)],
            ["cancelled", "delivered", "delivered"],
        )


class ReviewTests(WaitingTestCase):
    def test_work_under_review_counts_only_when_it_is_right(self):
        reviewer = self.add_agent("Reviewer")
        self.arrow(self.b, reviewer, "review", max_rounds=2)
        work = self.fan_out()
        sent = self.finish(self.b, work[self.b.id])
        review = next(item for item in sent if item.recipient_id == reviewer.id)
        self.finish(self.c, work[self.c.id])

        self.assertIsNone(self.held())
        self.assertEqual(
            [agent.name for agent in waiting_of(self.d, review.chain).waits_for()], [self.b.name]
        )

        self.finish(reviewer, review, status="completed", note="Good.")

        self.assertIsNotNone(self.held())


class TroubleTests(WaitingTestCase):
    def test_the_user_is_told_when_the_work_may_not_come(self):
        work = self.fan_out()
        [from_c] = self.finish(self.c, work[self.c.id])
        self.fail_on(self.b, work[self.b.id])

        [blocker] = report_waiting(project_id=self.project.id, agent_id=self.d.id)

        self.assertEqual(
            (blocker.kind, blocker.recipient_id, blocker.chain), ("blocker", None, from_c.chain)
        )
        self.assertIn("Joiner waits for the work of " + self.b.name, blocker.content)
        self.assertIn(f"{self.b.name} stopped with an error", blocker.content)
        # Once for each chain.
        self.assertEqual(report_waiting(project_id=self.project.id, agent_id=self.d.id), [])

    def test_nothing_is_said_while_the_work_can_still_come(self):
        work = self.fan_out()
        self.finish(self.c, work[self.c.id])

        self.assertEqual(report_waiting(project_id=self.project.id, agent_id=self.d.id), [])
        [waiting] = waiting_in(self.project.id)
        self.assertEqual(
            (waiting["agentId"], waiting["arrivedFrom"], waiting["waitingFor"]),
            (str(self.d.id), [str(self.c.id)], [str(self.b.id)]),
        )

    def test_the_user_starts_it_with_what_arrived(self):
        work = self.fan_out()
        [from_c] = self.finish(self.c, work[self.c.id])
        self.fail_on(self.b, work[self.b.id])
        [blocker] = report_waiting(project_id=self.project.id, agent_id=self.d.id)

        settle_waiting(project_id=self.project.id, blocker_id=blocker.id, start=True)

        self.assertEqual(self.held(), from_c)
        texts = deliver(
            project_id=self.project.id,
            agent_id=self.d.id,
            session_id=self.provider_of(self.d).session_id,
            item_id=from_c.id,
        )
        self.assertIn(f"before the work of {self.b.name} was ready", texts[-1])

    def test_the_user_stops_waiting(self):
        work = self.fan_out()
        [from_c] = self.finish(self.c, work[self.c.id])
        self.fail_on(self.b, work[self.b.id])
        [blocker] = report_waiting(project_id=self.project.id, agent_id=self.d.id)

        settle_waiting(project_id=self.project.id, blocker_id=blocker.id, start=False)

        self.assertEqual((self.status(blocker), self.status(from_c)), ("cancelled", "cancelled"))
        self.assertIsNone(self.held())

    def test_the_notice_goes_away_when_all_the_work_arrives(self):
        work = self.fan_out()
        [from_c] = self.finish(self.c, work[self.c.id])
        # B fails, and then the user gives it its work again and it ends well.
        self.fail_on(self.b, work[self.b.id])
        [blocker] = report_waiting(project_id=self.project.id, agent_id=self.d.id)
        CoordinationItem.objects.filter(id=work[self.b.id].id).update(status="pending")
        [from_b] = self.finish(self.b, work[self.b.id])

        deliver(
            project_id=self.project.id,
            agent_id=self.d.id,
            session_id=self.provider_of(self.d).session_id,
            item_id=from_c.id,
        )

        self.assertEqual(self.status(blocker), "cancelled")
        self.assertEqual(self.status(from_b), "delivered")


class AnswerTests(WaitingTestCase):
    def test_answering_any_of_them_answers_all(self):
        work = self.fan_out()
        [from_b] = self.finish(self.b, work[self.b.id])
        [from_c] = self.finish(self.c, work[self.c.id])
        deliver(
            project_id=self.project.id,
            agent_id=self.d.id,
            session_id=self.provider_of(self.d).session_id,
            item_id=from_b.id,
        )

        respond_to_item(
            project_id=self.project.id, agent_id=self.d.id, item_id=from_c.id, status="accepted"
        )

        self.assertEqual({self.status(from_b), self.status(from_c)}, {"accepted"})


class WaitingApiTests(WaitingTestCase):
    def setUp(self):
        super().setUp()
        self.started = []
        record = patch("agents.api.views.deliver_work", lambda **call: self.started.append(call))
        record.start()
        self.addCleanup(record.stop)

    def blocked(self):
        work = self.fan_out()
        [from_c] = self.finish(self.c, work[self.c.id])
        self.fail_on(self.b, work[self.b.id])
        [blocker] = report_waiting(project_id=self.project.id, agent_id=self.d.id)
        return blocker, from_c

    def test_the_canvas_reads_what_each_agent_waits_for(self):
        self.finish(self.c, self.fan_out()[self.c.id])

        response = self.client.get(f"{self.path}/waiting/")

        [waiting] = response.json()["results"]
        self.assertEqual(waiting["waitingFor"], [str(self.b.id)])

    def test_starting_from_the_inbox_starts_the_agent_with_what_arrived(self):
        blocker, from_c = self.blocked()

        response = self.post(f"coordination/{blocker.id}/", action="complete")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.status(blocker), "completed")
        self.assertEqual(
            self.started, [{"project_id": self.project.id, "agent_id": self.d.id, "by_user": True}]
        )
        self.assertEqual(self.held(), from_c)

    def test_cancelling_from_the_inbox_stops_waiting(self):
        blocker, from_c = self.blocked()

        self.post(f"coordination/{blocker.id}/", action="cancel")

        self.assertEqual((self.status(blocker), self.status(from_c)), ("cancelled", "cancelled"))
        self.assertEqual(self.started, [])

    def test_start_now_gives_the_agent_that_work_even_if_it_waits(self):
        [from_c] = self.finish(self.c, self.fan_out()[self.c.id])

        self.post(f"coordination/{from_c.id}/", action="deliver")

        self.assertEqual(self.started[0]["item_id"], from_c.id)

    def test_turning_the_setting_off_starts_what_waited(self):
        response = self.client.patch(
            f"{self.path}/agents/{self.d.id}/",
            {"waitForAll": False},
            content_type="application/json",
        )

        self.assertFalse(response.json()["waitForAll"])
        self.assertEqual(self.started, [{"project_id": self.project.id, "agent_id": self.d.id}])


class RuntimeTests(WaitingTestCase):
    def test_the_agents_that_wait_look_again_when_their_chain_changes(self):
        [from_c] = self.finish(self.c, self.fan_out()[self.c.id])
        calls = []

        with patch("agents.runtime.service.deliver_work_soon", lambda *call: calls.append(call)):
            deliver_waiting_soon(self.project.id, {from_c.chain, None})

        self.assertEqual(calls, [(self.project.id, self.d.id)])

    def test_a_failed_conversation_tells_the_ones_that_wait(self):
        provider = self.provider_of(self.b)
        provider.on_failed = Mock()

        async def fail():
            await provider._fail(RuntimeError("The provider stopped."))

        self.play(fail)

        provider.on_failed.assert_called_once_with()
