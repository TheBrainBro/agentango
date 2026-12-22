import asyncio
import json
import uuid

from asgiref.sync import sync_to_async
from django.test import TestCase
from django.utils import timezone

from agents.models import Agent, Session
from agents.services import EventInput, append_events
from agents.services.agent_lifecycle import delete_agent
from agents.services.event_stream import read_new_events, stream_events
from agents.services.project_lifecycle import delete_project

from .factories import create_domain, end_session

STREAM_URL = "/api/v1/events/stream/"


def report(session, *summaries):
    now = timezone.now()
    return append_events(
        project_id=session.project_id,
        agent_id=session.agent_id,
        session_id=session.id,
        events=[
            EventInput(type="activity.reported", occurred_at=now, payload={"summary": summary})
            for summary in summaries
        ],
    )


async def take(stream, count):
    """The project and the sequence of the next events."""
    received = []
    while len(received) < count:
        chunk = await anext(stream)
        chunk = chunk.decode() if isinstance(chunk, bytes) else chunk
        if chunk.startswith(":"):
            continue
        event = json.loads(chunk.split("data: ", 1)[1])
        received.append((event["projectId"], event["projectSequence"]))
    return received


class EventStreamTests(TestCase):
    def setUp(self):
        self.alpha, _, self.alpha_agent, self.alpha_session = create_domain("Alpha")
        self.beta, _, _, self.beta_session = create_domain("Beta")

    def follow(self, cursors):
        return stream_events(cursors, poll_interval=0)

    async def test_continues_each_project_from_its_own_cursor(self):
        await sync_to_async(report)(self.alpha_session, "1", "2", "3")
        await sync_to_async(report)(self.beta_session, "1", "2")

        stream = self.follow({self.alpha.id: 2, self.beta.id: 0})
        received = await take(stream, 3)
        # Nothing is repeated: what comes next is new.
        await sync_to_async(report)(self.alpha_session, "4")
        received += await take(stream, 1)
        await stream.aclose()

        alpha, beta = str(self.alpha.id), str(self.beta.id)
        self.assertEqual(received, [(alpha, 3), (beta, 1), (beta, 2), (alpha, 4)])

    async def test_sends_everything_when_more_than_one_batch_is_pending(self):
        await sync_to_async(report)(self.alpha_session, *map(str, range(250)))
        await sync_to_async(report)(self.beta_session, "1")

        stream = self.follow({self.alpha.id: 0, self.beta.id: 0})
        received = await take(stream, 251)
        await stream.aclose()

        alpha = [sequence for project, sequence in received if project == str(self.alpha.id)]
        self.assertEqual(alpha, list(range(1, 251)))
        # The busy project does not make the other one wait until it is done.
        self.assertLess(received.index((str(self.beta.id), 1)), 101)

    async def test_continues_across_the_events_of_a_deleted_agent(self):
        @sync_to_async
        def leave_a_gap():
            other_agent = Agent.objects.create(
                project=self.alpha,
                repository=self.alpha_agent.repository,
                name="Other agent",
                provider="Simulator",
            )
            other_session = Session.objects.create(
                project=self.alpha,
                agent=other_agent,
                provider="Simulator",
                origin="simulated",
                status="running",
                started_at=timezone.now(),
            )
            report(self.alpha_session, "1")
            report(other_session, "2", "3")
            report(self.alpha_session, "4")
            end_session(other_session)
            delete_agent(project_id=self.alpha.id, agent_id=other_agent.id)

        await leave_a_gap()
        stream = self.follow({self.alpha.id: 0})
        received = await take(stream, 2)
        await stream.aclose()

        self.assertEqual([sequence for _, sequence in received], [1, 4])

    async def test_a_project_deleted_meanwhile_does_not_stop_the_others(self):
        await sync_to_async(report)(self.alpha_session, "1")
        stream = self.follow({self.alpha.id: 0, self.beta.id: 0})
        await take(stream, 1)

        await sync_to_async(end_session)(self.alpha_session)
        await sync_to_async(delete_project)(project_id=self.alpha.id)
        await sync_to_async(report)(self.beta_session, "1")
        received = await take(stream, 1)
        await stream.aclose()

        self.assertEqual(received, [(str(self.beta.id), 1)])

    async def test_saved_events_leave_at_once(self):
        # Without the wake-up, the stream would only look again after the poll interval.
        stream = stream_events({self.alpha.id: 0}, poll_interval=60)
        pending = asyncio.create_task(take(stream, 1))
        # Let it find nothing and wait.
        await asyncio.sleep(0.2)
        self.assertFalse(pending.done())

        @sync_to_async
        def save_and_commit():
            with self.captureOnCommitCallbacks(execute=True):
                report(self.alpha_session, "1")

        await save_and_commit()
        received = await asyncio.wait_for(pending, timeout=2)
        await stream.aclose()

        self.assertEqual(received, [(str(self.alpha.id), 1)])

    async def test_events_are_announced_only_after_their_commit(self):
        @sync_to_async
        def save():
            with self.captureOnCommitCallbacks() as callbacks:
                report(self.alpha_session, "1")
            return callbacks

        self.assertEqual(len(await save()), 1)

    async def test_keeps_the_connection_alive_while_nothing_happens(self):
        stream = stream_events({self.alpha.id: 0}, poll_interval=0, keep_alive_interval=0)
        chunk = await anext(stream)
        await stream.aclose()

        self.assertEqual(chunk, ": keep-alive\n\n")

    def test_reads_each_project_with_its_own_query(self):
        with self.assertNumQueries(2) as queries:
            read_new_events({self.alpha.id: 0, self.beta.id: 0})

        for query, project in zip(queries.captured_queries, (self.alpha, self.beta), strict=True):
            self.assertIn(project.id.hex, query["sql"])
            self.assertTrue(query["sql"].startswith("SELECT"))


class EventStreamRequestTests(TestCase):
    def setUp(self):
        self.alpha, _, _, self.alpha_session = create_domain("Alpha")
        self.beta, _, _, self.beta_session = create_domain("Beta")

    async def open(self, *cursors, **headers):
        query = "&".join(f"after={cursor}" for cursor in cursors)
        return await self.async_client.get(f"{STREAM_URL}?{query}", headers=headers)

    async def test_sends_only_the_requested_projects(self):
        await sync_to_async(report)(self.alpha_session, "1")
        await sync_to_async(report)(self.beta_session, "1", "2")

        # The unknown project can be one that was deleted from another tab.
        response = await self.open(f"{uuid.uuid4()}:7", f"{self.beta.id}:1")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "text/event-stream")
        stream = aiter(response.streaming_content)
        received = await take(stream, 1)
        await stream.aclose()

        self.assertEqual(received, [(str(self.beta.id), 2)])

    async def test_does_not_send_an_id(self):
        await sync_to_async(report)(self.alpha_session, "1")
        response = await self.open(f"{self.alpha.id}:0")
        stream = aiter(response.streaming_content)
        chunk = await anext(stream)
        await stream.aclose()

        self.assertTrue(chunk.startswith(b"event: runtime-event\ndata: "))

    async def test_rejects_invalid_cursors(self):
        project = self.alpha.id
        for cursors in (
            (),
            ("",),
            (f"{project}",),
            (f"{project}:",),
            (f"{project}:-1",),
            (f"{project}:one",),
            ("alpha:1",),
            (f"{project}:1", f"{project}:2"),
        ):
            with self.subTest(cursors=cursors):
                self.assertEqual((await self.open(*cursors)).status_code, 400)

    async def test_rejects_other_origins(self):
        response = await self.open(f"{self.alpha.id}:0", origin="https://example.com")
        self.assertEqual(response.status_code, 403)
