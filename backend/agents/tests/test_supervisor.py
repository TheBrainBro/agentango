import asyncio
from types import SimpleNamespace

from asgiref.sync import ThreadSensitiveContext, sync_to_async
from django.test import SimpleTestCase

from agents.runtime.supervisor import RuntimeSupervisor


class RuntimeSupervisorTests(SimpleTestCase):
    def test_closing_releases_the_loop_and_its_thread(self):
        supervisor = RuntimeSupervisor()
        provider = SimpleNamespace(session_id="1", finished=False)

        async def answer():
            return "done"

        self.assertEqual(supervisor.submit(provider, answer()).result(timeout=2), "done")
        supervisor.close()
        self.assertTrue(supervisor._loop.is_closed())
        self.assertFalse(supervisor._thread.is_alive())

    def test_a_provider_starts_before_any_other_command_can_use_it(self):
        supervisor = RuntimeSupervisor()
        self.addCleanup(supervisor.close)
        provider = SimpleNamespace(session_id="1", finished=False)
        submitted = []

        def submit(_provider, command):
            # Another request would wait here until the start is in the queue.
            self.assertTrue(supervisor._lock._is_owned())
            submitted.append(command)

        supervisor.submit = submit
        for created in (True, False):
            result = supervisor.connect("1", lambda: provider, lambda _provider: "start")
            self.assertEqual(result, (provider, created))
        self.assertEqual(submitted, ["start"])

    def test_a_request_can_wait_for_a_provider_that_writes_to_the_database(self):
        supervisor = RuntimeSupervisor()
        self.addCleanup(supervisor.close)
        provider = SimpleNamespace(session_id="1", finished=False)

        async def close():
            return await sync_to_async(lambda: "closed")()

        def view():
            return supervisor.submit(provider, close()).result(timeout=2)

        async def serve_request():
            # Django serves each request inside one of these contexts.
            async with ThreadSensitiveContext():
                return await sync_to_async(view)()

        # Not an async test: Django would run the view in a thread of its own.
        self.assertEqual(asyncio.run(serve_request()), "closed")
