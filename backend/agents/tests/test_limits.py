import asyncio
import uuid
from pathlib import Path
from unittest.mock import patch

from asgiref.sync import async_to_sync, sync_to_async
from django.core.exceptions import ValidationError
from django.db import connection
from django.test import TestCase, TransactionTestCase

from agents.models import Agent, Event, Repository, RuntimeSettings, RuntimeStatus, Session
from agents.runtime.claude_code import ClaudeCodeProvider
from agents.runtime.preferences import Preferences
from agents.runtime.recovery import recover_interrupted_sessions
from agents.runtime.service import (
    cancel_session,
    change_working_limit,
    close_idle_sessions,
    send_instruction,
    stop_session,
)
from agents.runtime.slots import slots
from agents.services.agent_lifecycle import archive_agent, delete_agent
from agents.services.project_lifecycle import delete_project

from .factories import create_domain
from .test_claude_code import FakeClaudeClient, result
from .test_processes import TASK_ENDED, system, until


class LoopSupervisor:
    """Runs the commands of the service in the loop of the test."""

    def __init__(self, providers):
        self.providers = {provider.session_id: provider for provider in providers}
        self.loop = asyncio.get_running_loop()

    def get(self, session_id):
        provider = self.providers.get(session_id)
        return None if provider is None or provider.finished else provider

    def submit(self, _provider, coroutine):
        return asyncio.run_coroutine_threadsafe(coroutine, self.loop)

    def call_soon(self, function):
        self.loop.call_soon_threadsafe(function)


class WorkingLimitTests(TransactionTestCase):
    def setUp(self):
        self.scopes = [self.create_agent(name) for name in ("One", "Two", "Three")]
        client = patch("agents.runtime.claude_code.ClaudeSDKClient", FakeClaudeClient)
        client.start()
        self.addCleanup(client.stop)
        self.use_limit(1)

    def create_agent(self, name):
        """Each agent in its own project, because the limit is for all of them."""
        project, repository, agent, session = create_domain(name)
        Agent.objects.filter(id=agent.id).update(provider="Claude Code")
        Repository.objects.filter(id=repository.id).update(local_path=str(Path(__file__).parent))
        Session.objects.filter(id=session.id).update(
            provider="Claude Code", origin="live", status=RuntimeStatus.STARTING
        )
        return {"project_id": project.id, "agent_id": agent.id, "session_id": session.id}

    def use_limit(self, limit):
        patcher = patch.object(slots, "limit", limit)
        patcher.start()
        self.addCleanup(patcher.stop)

    def run_scenario(self, scenario):
        async def run():
            providers = [
                ClaudeCodeProvider(
                    scope["session_id"],
                    scope["project_id"],
                    scope["agent_id"],
                    Path(__file__).parent,
                )
                for scope in self.scopes
            ]
            with patch("agents.runtime.service.supervisor", LoopSupervisor(providers)):
                async with asyncio.timeout(10):
                    await scenario(*providers)

        async_to_sync(run)()
        # Nothing keeps a slot, or the next agents would wait for ever.
        self.assertEqual((slots._working, slots._waiting), ([], []))

    def status(self, index):
        return Session.objects.get(id=self.scopes[index]["session_id"]).status

    async def wait_for(self, index, status):
        async with asyncio.timeout(5):
            while await sync_to_async(self.status)(index) != status:
                await asyncio.sleep(0.01)

    def values(self, index, event_type, field):
        events = Event.objects.filter(
            session_id=self.scopes[index]["session_id"], type=event_type
        ).order_by("session_sequence")
        return [event.payload[field] for event in events]

    def statuses(self, index):
        return self.values(index, "session.status_changed", "status")

    async def works(self, provider, index, instruction="wait"):
        task = asyncio.create_task(provider.start(instruction, f"start-{index}"))
        await until(lambda: provider.turn_running)
        return task

    async def waits(self, provider, index, instruction="go"):
        task = asyncio.create_task(provider.start(instruction, f"start-{index}"))
        await self.wait_for(index, RuntimeStatus.QUEUED)
        return task

    async def service(self, function, index, **arguments):
        return await sync_to_async(function)(**self.scopes[index], **arguments)

    def test_an_agent_over_the_limit_waits_and_begins_by_itself(self):
        async def scenario(one, two, _three):
            first = await self.works(one, 0)
            second = await self.waits(two, 1)
            self.assertIsNone(two.client)
            # The user already sees the message.
            messages = await sync_to_async(self.values)(1, "message.created", "content")
            self.assertEqual(messages, ["go"])
            await one.stop()
            await asyncio.gather(first, second)

        self.run_scenario(scenario)

        self.assertEqual(self.statuses(1), ["queued", "starting", "running", "waiting_for_input"])
        self.assertEqual(self.values(1, "message.created", "content"), ["go", "Done: go"])

    def test_several_work_at_once_up_to_the_limit(self):
        self.use_limit(2)

        async def scenario(one, two, three):
            tasks = [await self.works(one, 0), await self.works(two, 1)]
            tasks.append(await self.waits(three, 2))
            await two.stop()
            await tasks[2]
            self.assertTrue(one.turn_running)
            await one.stop()
            await asyncio.gather(*tasks)

        self.run_scenario(scenario)

        self.assertNotIn("queued", self.statuses(0) + self.statuses(1))

    def test_messages_begin_in_the_order_in_which_they_arrived(self):
        async def scenario(one, two, three):
            tasks = [await self.works(one, 0), await self.waits(two, 1)]
            # The agent that works does not go before the one that was already waiting.
            tasks.append(asyncio.create_task(one.send("again", "again", Preferences())))
            await asyncio.sleep(0.05)
            tasks.append(await self.waits(three, 2))
            await one.stop()
            await asyncio.gather(*tasks)

        self.run_scenario(scenario)

        replies = Event.objects.filter(payload__role="assistant").order_by("recorded_at")
        self.assertEqual(
            [event.session_id for event in replies],
            [self.scopes[index]["session_id"] for index in (1, 0, 2)],
        )
        self.assertEqual(
            self.statuses(0),
            ["running", "waiting_for_input", "queued", "running", "waiting_for_input"],
        )

    def test_an_agent_that_waits_for_the_user_does_not_use_a_slot(self):
        async def receive_response(client):
            if client.prompts[-1] == "ask":
                await one_provider[0]._can_use_tool("Bash", {"command": "ls"}, None)
            elif client.prompts[-1] == "wait":
                await client.interrupted.wait()
                yield result(is_error=True)
                return
            yield result()

        one_provider = []

        async def scenario(one, two, three):
            one_provider.append(one)
            first = asyncio.create_task(one.start("ask", "start-0"))
            await self.wait_for(0, RuntimeStatus.WAITING_FOR_APPROVAL)
            second = await self.works(two, 1)
            # It continues at once, even over the limit, and nobody else begins until it fits.
            third = await self.waits(three, 2)
            [approval] = one.pending_answers
            await one.resolve_approval(approval, "approved")
            await first
            self.assertTrue(two.turn_running)
            self.assertEqual(await sync_to_async(self.status)(2), RuntimeStatus.QUEUED)
            await two.stop()
            await asyncio.gather(second, third)

        with patch.object(FakeClaudeClient, "receive_response", receive_response):
            self.run_scenario(scenario)

    def test_a_failure_frees_the_slot(self):
        async def scenario(one, two, _three):
            first = await self.works(one, 0)
            second = await self.waits(two, 1)
            one.client.interrupted.set()
            await asyncio.gather(first, second)

        self.run_scenario(scenario)

        self.assertEqual(self.status(0), RuntimeStatus.DISCONNECTED)
        self.assertEqual(self.status(1), RuntimeStatus.WAITING_FOR_INPUT)

    def test_stopping_a_new_agent_in_the_queue_closes_it_before_it_begins(self):
        async def scenario(one, two, _three):
            first = await self.works(one, 0)
            second = await self.waits(two, 1)
            await self.service(stop_session, 1)
            await second
            await self.wait_for(1, RuntimeStatus.CANCELLED)
            self.assertIsNone(two.client)
            await one.stop()
            await first

        self.run_scenario(scenario)

    def test_stopping_in_the_queue_keeps_the_conversation(self):
        async def scenario(one, two, _three):
            await two.start("go", "start-1")
            first = await self.works(one, 0)
            queued = asyncio.create_task(two.send("later", "later", Preferences()))
            await self.wait_for(1, RuntimeStatus.QUEUED)
            await self.service(stop_session, 1)
            await queued
            await self.wait_for(1, RuntimeStatus.WAITING_FOR_INPUT)
            await one.stop()
            await first
            await two.send("now", "now", Preferences())

        self.run_scenario(scenario)

        self.assertEqual(
            self.values(1, "message.created", "content"),
            ["go", "Done: go", "later", "now", "Done: now"],
        )
        [stopped] = self.values(1, "activity.reported", "summary")
        self.assertIn("did not receive the queued message", stopped)

    def test_cancelling_in_the_queue_ends_the_session(self):
        async def scenario(one, two, _three):
            first = await self.works(one, 0)
            second = await self.waits(two, 1)
            await self.service(cancel_session, 1, command_id=uuid.uuid4())
            await second
            await self.wait_for(1, RuntimeStatus.CANCELLED)
            await one.stop()
            await first

        self.run_scenario(scenario)

    def test_another_message_waits_behind_the_one_in_the_queue(self):
        async def scenario(one, two, _three):
            first = await self.works(one, 0)
            second = await self.waits(two, 1)
            await self.service(send_instruction, 1, instruction="and this", command_id=uuid.uuid4())
            await one.stop()
            await asyncio.gather(first, second)
            await until(lambda: two.client.prompts == ["go", "and this"])
            await until(lambda: not two.turn_active)

        self.run_scenario(scenario)

        self.assertEqual(self.statuses(1).count("queued"), 1)

    def remove_while_queued(self, remove):
        """Queue the agents of two projects, remove one and let the other continue."""

        async def scenario(one, two, three):
            tasks = [
                await self.works(one, 0),
                await self.waits(two, 1),
                await self.waits(three, 2),
            ]
            # In another thread, because it waits for the provider, which uses this one.
            await sync_to_async(self.in_thread(remove), thread_sensitive=False)()
            self.assertEqual(await sync_to_async(self.status)(2), RuntimeStatus.QUEUED)
            self.assertTrue(one.turn_running)
            await one.stop()
            await asyncio.gather(*tasks)

        self.run_scenario(scenario)
        self.assertEqual(self.status(2), RuntimeStatus.WAITING_FOR_INPUT)

    def in_thread(self, function):
        def run():
            try:
                function()
            finally:
                connection.close()

        return run

    def remove_agent_while_queued(self, action):
        scope = {key: self.scopes[1][key] for key in ("project_id", "agent_id")}

        def remove():
            close_idle_sessions(**scope)
            action(**scope)

        self.remove_while_queued(remove)

    def test_an_agent_in_the_queue_can_be_archived(self):
        self.remove_agent_while_queued(archive_agent)

        self.assertEqual(Agent.objects.get(id=self.scopes[1]["agent_id"]).status, "archived")

    def test_an_agent_in_the_queue_can_be_deleted(self):
        self.remove_agent_while_queued(delete_agent)

        self.assertFalse(Agent.objects.filter(id=self.scopes[1]["agent_id"]).exists())

    def test_deleting_a_project_only_takes_its_own_agents_out_of_the_queue(self):
        def remove():
            close_idle_sessions(project_id=self.scopes[1]["project_id"])
            delete_project(project_id=self.scopes[1]["project_id"])

        self.remove_while_queued(remove)

    def test_a_turn_that_claude_code_begins_counts_but_does_not_wait(self):
        async def scenario(one, two, three):
            await one.start("go", "start-0")
            second = await self.works(two, 1)
            one.client.messages.put_nowait(system("init"))
            await until(lambda: one.turn_running)
            third = await self.waits(three, 2)
            await two.stop()
            await second
            await asyncio.sleep(0.05)
            self.assertFalse(three.turn_active)
            one.client.messages.put_nowait(result(origin=TASK_ENDED))
            await third

        self.run_scenario(scenario)

    def test_a_higher_limit_lets_the_next_one_begin(self):
        async def scenario(one, two, _three):
            first = await self.works(one, 0)
            second = await self.waits(two, 1)
            await sync_to_async(change_working_limit)(2)
            await second
            self.assertTrue(one.turn_running)
            await one.stop()
            await first

        self.run_scenario(scenario)

    def test_a_restart_says_that_the_queued_message_did_not_start(self):
        sessions = [Session.objects.filter(id=scope["session_id"]) for scope in self.scopes]
        sessions[0].update(status=RuntimeStatus.QUEUED, provider_session_id="claude-session")
        sessions[1].update(status=RuntimeStatus.QUEUED)
        sessions[2].update(status=RuntimeStatus.WAITING_FOR_INPUT, provider_session_id="other")

        recover_interrupted_sessions()

        self.assertEqual(self.status(0), RuntimeStatus.DISCONNECTED)
        [summary] = self.values(0, "activity.reported", "summary")
        self.assertIn("before the queued message could start. Send it again.", summary)
        # Without a conversation there is nothing to continue.
        self.assertEqual(self.status(1), RuntimeStatus.FAILED)
        [message] = self.values(1, "session.failed", "message")
        self.assertIn("Send your message again.", message)
        self.assertEqual(self.status(2), RuntimeStatus.WAITING_FOR_INPUT)


class RuntimeSettingsTests(TestCase):
    url = "/api/v1/settings/"

    def setUp(self):
        patcher = patch.object(slots, "limit", None)
        patcher.start()
        self.addCleanup(patcher.stop)

    def change(self, value):
        return self.client.patch(
            self.url, {"maxWorkingAgents": value}, content_type="application/json"
        )

    def test_the_limit_is_saved_and_used(self):
        self.assertEqual(self.client.get(self.url).json(), {"maxWorkingAgents": 5})

        self.assertEqual(self.change(8).json(), {"maxWorkingAgents": 8})

        self.assertEqual(self.client.get(self.url).json(), {"maxWorkingAgents": 8})
        self.assertEqual(slots.limit, 8)
        self.change(3)
        self.assertEqual(RuntimeSettings.objects.get().max_working_agents, 3)

    def test_rejects_a_limit_out_of_range(self):
        for value in (0, 21, "many", None):
            with self.subTest(value=value):
                self.assertEqual(self.change(value).status_code, 400)
        with self.assertRaises(ValidationError):
            change_working_limit(0)
        self.assertFalse(RuntimeSettings.objects.exists())
