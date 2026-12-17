from pathlib import Path
from unittest.mock import patch

from asgiref.sync import async_to_sync
from django.test import SimpleTestCase

from agents.models import Agent, Repository
from agents.runtime.claude_code import ClaudeCodeProvider
from agents.runtime.commands import parse_commands

from .factories import create_domain
from .test_claude_code import FakeClaudeClient
from .test_processes import ProcessTestCase, system, until


class OneProviderSupervisor:
    def __init__(self, provider=None):
        self.provider = provider

    def get(self, _session_id):
        return self.provider


class ParseCommandsTests(SimpleTestCase):
    def test_keeps_what_the_interface_shows(self):
        items = [
            {
                "name": "code-review",
                "description": "Instructions for the model",
                "menuDescription": "Review the changes",
                "argumentHint": "[<pr#>]",
                "aliases": ["review"],
                "builtin": True,
            },
            {"name": "hello", "description": "Say hello to &lt;n&gt;", "argumentHint": ""},
        ]

        self.assertEqual(
            parse_commands(items),
            [
                {
                    "name": "code-review",
                    "description": "Review the changes",
                    "argumentHint": "[<pr#>]",
                    "aliases": ["review"],
                },
                {
                    "name": "hello",
                    "description": "Say hello to <n>",
                    "argumentHint": "",
                    "aliases": [],
                },
            ],
        )

    def test_hides_what_agentango_controls_and_what_is_internal(self):
        names = ("clear", "model", "effort", "heapdump", "__remote-workflow")

        commands = parse_commands([{"name": name} for name in names])

        self.assertEqual([command["name"] for command in commands], ["clear"])


class AgentCommandsTests(ProcessTestCase):
    def setUp(self):
        super().setUp()
        self.path = f"/api/v1/projects/{self.project.id}/agents/{self.agent.id}/commands/"
        self.clients = []

        class Client(FakeClaudeClient):
            async def __aenter__(client):
                self.clients.append(client)
                return client

            async def __aexit__(client, *_):
                await client.disconnect()

        self.use("agents.runtime.commands.ClaudeSDKClient", Client)
        self.use("agents.runtime.claude_code.ClaudeSDKClient", FakeClaudeClient)
        self.supervisor = OneProviderSupervisor()
        self.use("agents.runtime.commands.supervisor", self.supervisor)

    def use(self, target, replacement):
        patcher = patch(target, replacement)
        patcher.start()
        self.addCleanup(patcher.stop)

    def names(self):
        response = self.client.get(self.path)
        self.assertEqual(response.status_code, 200)
        return [command["name"] for command in response.json()["results"]]

    def test_asks_claude_code_in_the_folder_of_the_agent_without_sending_a_message(self):
        self.assertEqual(self.names(), ["context"])

        (client,) = self.clients
        self.assertEqual(client.options.cwd, Path(__file__).parent.resolve())
        self.assertEqual(client.prompts, [])
        self.assertTrue(client.disconnected)

    def test_an_open_conversation_gives_its_list_and_the_changes(self):
        provider = self.supervisor.provider = ClaudeCodeProvider(*self.arguments)

        async def scenario():
            await provider.start("first", "command-1")
            self.assertEqual([command["name"] for command in provider.commands], ["context"])
            found = [{"name": "context"}, {"name": "found"}]
            provider.client.messages.put_nowait(system("commands_changed", commands=found))
            await until(lambda: len(provider.commands) == 2)

        async_to_sync(scenario)()

        self.assertEqual(self.names(), ["context", "found"])
        self.assertEqual(self.clients, [])

        provider.asleep = True
        self.assertEqual(self.names(), ["context"])
        self.assertEqual(len(self.clients), 1)

    def test_says_when_they_cannot_be_read(self):
        Repository.objects.filter(id=self.agent.repository_id).update(local_path="/does/not/exist")

        response = self.client.get(self.path)

        self.assertEqual(response.status_code, 422)
        self.assertIn("does not exist", response.json()["error"]["message"])

    def test_says_that_an_agent_has_no_folder(self):
        Agent.objects.filter(id=self.agent.id).update(repository=None)

        response = self.client.get(self.path)

        self.assertEqual(response.status_code, 422)
        self.assertIn("no folder to work in", response.json()["error"]["message"])

    def test_other_providers_have_none(self):
        Agent.objects.filter(id=self.agent.id).update(provider="Codex")

        self.assertEqual(self.names(), [])
        self.assertEqual(self.clients, [])

    def test_only_finds_the_agents_of_the_project(self):
        other, *_ = create_domain("Other")

        response = self.client.get(f"/api/v1/projects/{other.id}/agents/{self.agent.id}/commands/")

        self.assertEqual(response.status_code, 404)
