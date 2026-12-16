import json
import subprocess
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from asgiref.sync import async_to_sync
from django.test import Client, TestCase, TransactionTestCase
from django.utils import timezone
from mcp.types import CallToolRequestParams

from agents.mcp.claude_code import TOOL_NAMES, tools_server
from agents.mcp.connections import Caller, Connections, connections
from agents.mcp.tools import TOOLS, call_tool
from agents.models import (
    Agent,
    CoordinationItem,
    Event,
    Message,
    Repository,
    Session,
    TaskClaim,
)
from agents.runtime.claude_code import ClaudeCodeProvider
from agents.runtime.codex_app_server import CodexAppServerProvider
from agents.services import EventInput, append_events

from .factories import create_domain, end_session
from .test_claude_code import FakeClaudeClient

MOCK_CODEX = str(Path(__file__).with_name("mock_codex_app_server.py"))


class ToolTestCase(TestCase):
    def setUp(self):
        self.project, self.repository, self.agent, self.session = create_domain()
        self.other = Agent.objects.create(
            project=self.project,
            repository=self.repository,
            name="Frontend",
            provider="Simulator",
        )
        _, _, self.stranger, _ = create_domain("Beta")

    def call(self, name, agent=None, **arguments):
        text, failed = self.call_raw(name, agent, **arguments)
        self.assertFalse(failed, text)
        return json.loads(text)

    def reject(self, name, agent=None, **arguments):
        text, failed = self.call_raw(name, agent, **arguments)
        self.assertTrue(failed, text)
        return text

    def call_raw(self, name, agent=None, **arguments):
        agent = agent or self.agent
        return call_tool(Caller(agent.project_id, agent.id), name, arguments)


class ToolTests(ToolTestCase):
    def test_lists_the_agents_of_the_project_with_a_short_summary(self):
        append_events(
            project_id=self.project.id,
            agent_id=self.agent.id,
            session_id=self.session.id,
            events=[
                EventInput(
                    type="message.created",
                    occurred_at=timezone.now(),
                    payload={"role": role, "content": content, "commandId": "1"},
                )
                for role, content in (("user", "Build it " * 100), ("assistant", "Private"))
            ],
        )
        self.call("claim_issue", issue=7)

        agents = {item["name"]: item for item in self.call("list_agents", self.other)["agents"]}

        self.assertEqual(set(agents), {"Alpha agent", "Frontend"})
        busy = agents["Alpha agent"]
        self.assertEqual((busy["state"], busy["issues"], busy["you"]), ("working", [7], False))
        self.assertEqual(len(busy["task"]), 200)
        self.assertNotIn("Private", json.dumps(agents))
        self.assertEqual((agents["Frontend"]["state"], agents["Frontend"]["you"]), ("idle", True))

    def test_does_not_tell_the_task_of_a_conversation_that_ended(self):
        Message.objects.all().delete()
        end_session(self.session)
        agents = self.call("list_agents")["agents"]
        self.assertEqual({(item["state"], item["task"]) for item in agents}, {("idle", None)})

    def test_a_handoff_waits_for_the_user_with_its_artifacts(self):
        artifact = self.call("publish_artifact", kind="commit", title="Orders", reference="abc")
        sent = self.call(
            "request_handoff",
            agent_id=str(self.other.id),
            summary="Build the page.",
            artifact_ids=[artifact["artifact_id"]],
        )

        self.assertEqual(sent["status"], "requested")
        received = self.call("get_handoff", self.other, id=sent["id"])
        self.assertEqual(
            (received["from"], received["content"]), ("Alpha agent", "Build the page.")
        )
        self.assertEqual(
            received["artifacts"], [{"kind": "commit", "title": "Orders", "reference": "abc"}]
        )
        # Not even its recipient can skip the user.
        self.reject("respond_handoff", self.other, id=sent["id"], response="accepted")

    def test_answers_a_handoff_that_was_delivered(self):
        sent = self.call("request_handoff", agent_id=str(self.other.id), summary="Continue.")
        CoordinationItem.objects.update(status="delivered")

        self.reject("respond_handoff", id=sent["id"], response="accepted")
        self.call("respond_handoff", self.other, id=sent["id"], response="accepted")
        self.reject("respond_handoff", self.other, id=sent["id"], response="completed")
        done = self.call(
            "respond_handoff", self.other, id=sent["id"], response="completed", note="Merged."
        )
        self.assertEqual(done["status"], "completed")
        self.assertEqual(self.call("get_handoff", id=sent["id"])["note"], "Merged.")

    def test_messages_blockers_and_reviews(self):
        message = self.call("send_message", agent_id=str(self.other.id), message="Port 3000.")
        blocker = self.call("report_blocker", description="I need a token.")
        review = self.call("request_review", summary="Ready.")

        self.assertEqual(message["status"], "pending")
        self.assertEqual({blocker["status"], review["status"]}, {"requested"})
        for_user = CoordinationItem.objects.filter(recipient=None)
        self.assertEqual(set(for_user.values_list("kind", flat=True)), {"blocker", "review"})

    def test_claims_are_exclusive(self):
        self.call("claim_issue", issue=7)
        self.assertIn("Alpha agent already works", self.reject("claim_issue", self.other, issue=7))
        self.reject("release_issue", self.other, issue=7)
        self.call("release_issue", issue=7)
        self.call("claim_issue", self.other, issue=7)

    def test_never_reaches_another_project(self):
        sent = self.call("send_message", agent_id=str(self.other.id), message="Hi")
        artifact = self.call("publish_artifact", kind="file", title="Plan", reference="plan.md")
        outside = str(self.stranger.id)

        self.reject("send_message", agent_id=outside, message="Hi")
        self.reject("request_handoff", agent_id=outside, summary="Hi")
        self.reject("get_handoff", self.stranger, id=sent["id"])
        self.reject(
            "request_review",
            self.stranger,
            summary="Hi",
            artifact_ids=[artifact["artifact_id"]],
        )
        names = [item["name"] for item in self.call("list_agents", self.stranger)["agents"]]
        self.assertEqual(names, ["Beta agent"])
        self.assertEqual(CoordinationItem.objects.count(), 1)

    def test_a_third_agent_cannot_read_a_handoff(self):
        third = Agent.objects.create(project=self.project, name="Third", provider="Simulator")
        sent = self.call("send_message", agent_id=str(self.other.id), message="Hi")
        self.reject("get_handoff", third, id=sent["id"])

    def test_rejects_wrong_arguments(self):
        cases = [
            ("unknown", {}),
            ("claim_issue", {}),
            ("claim_issue", {"issue": "7"}),
            ("claim_issue", {"issue": 0}),
            ("list_agents", {"project_id": str(self.stranger.project_id)}),
            ("get_handoff", {"id": "not-an-id"}),
            ("get_handoff", {"id": str(uuid.uuid4())}),
            ("send_message", {"agent_id": str(self.other.id), "message": " "}),
            ("publish_artifact", {"kind": "secret", "title": "A", "reference": "B"}),
        ]
        for name, arguments in cases:
            with self.subTest(name=name, arguments=arguments):
                self.reject(name, **arguments)

    def test_an_unexpected_failure_does_not_show_its_details(self):
        with (
            patch("agents.mcp.tools.reserve_issue", side_effect=RuntimeError("/secret/path")),
            self.assertLogs("agents.mcp.tools", "ERROR"),
        ):
            self.assertNotIn("secret", self.reject("claim_issue", issue=7))


class UncommittedChangesTests(ToolTestCase):
    def test_warns_about_what_the_other_agent_cannot_see(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        git = ["git", "-C", folder.name, "-c", "user.name=T", "-c", "user.email=t@example.com"]
        subprocess.run([*git, "init", "-qb", "feat/orders"], check=True)
        subprocess.run([*git, "commit", "-qm", "First", "--allow-empty"], check=True)
        Path(folder.name, "draft.txt").write_text("draft")
        Repository.objects.filter(id=self.repository.id).update(local_path=folder.name)

        sent = self.call("request_handoff", agent_id=str(self.other.id), summary="Continue.")

        self.assertIn("1 files with uncommitted changes", sent["warning"])
        item = CoordinationItem.objects.get()
        self.assertEqual(item.uncommitted_changes, 1)
        self.assertEqual(
            item.artifacts, [{"kind": "branch", "title": "Branch", "reference": "feat/orders"}]
        )


class HttpTests(ToolTestCase):
    def setUp(self):
        super().setUp()
        self.client = Client(enforce_csrf_checks=True)
        self.token = connections.open(Caller(self.project.id, self.agent.id))
        self.addCleanup(connections.close, self.token)

    def post(self, message, token=None, **headers):
        body = message if isinstance(message, str) else json.dumps(message)
        return self.client.post(
            "/api/v1/mcp/",
            body,
            content_type="application/json",
            headers={"Authorization": f"Bearer {token or self.token}", **headers},
        )

    def request(self, method, **params):
        message = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        return self.post(message).json()

    def test_a_client_connects_and_calls_a_tool(self):
        started = self.request("initialize", protocolVersion="2025-06-18")["result"]
        self.assertEqual(started["serverInfo"]["name"], "agentango")
        notification = self.post({"jsonrpc": "2.0", "method": "notifications/initialized"})
        self.assertEqual((notification.status_code, notification.content), (202, b""))
        listed = self.request("tools/list")["result"]["tools"]
        self.assertEqual([tool["name"] for tool in listed], list(TOOLS))

        result = self.request("tools/call", name="claim_issue", arguments={"issue": 7})["result"]

        self.assertFalse(result["isError"])
        self.assertEqual(TaskClaim.objects.get().agent, self.agent)
        failed = self.request("tools/call", name="claim_issue", arguments={"issue": 0})["result"]
        self.assertTrue(failed["isError"])

    def test_needs_the_token_of_an_open_connection(self):
        message = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
        self.assertEqual(self.post(message, token="wrong").status_code, 401)
        self.assertEqual(self.client.post("/api/v1/mcp/").status_code, 401)
        connections.close(self.token)
        self.assertEqual(self.post(message).status_code, 401)

    def test_rejects_browsers_also_the_interface(self):
        message = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
        for origin in ("https://example.com", "http://127.0.0.1:5173"):
            with self.subTest(origin=origin):
                self.assertEqual(self.post(message, Origin=origin).status_code, 403)

    def test_rejects_what_is_not_the_protocol(self):
        get = self.client.get("/api/v1/mcp/", headers={"Authorization": f"Bearer {self.token}"})
        self.assertEqual(get.status_code, 405)
        cases = [
            ("{", -32700),
            ("[]", -32600),
            ({"id": 1, "method": "tools/call", "params": []}, -32600),
            ({"id": 1, "method": "resources/list"}, -32601),
        ]
        for message, code in cases:
            with self.subTest(message=message):
                error = self.post(message).json().get("error", {})
                self.assertEqual(error.get("code"), code)


class ProviderToolsTests(TransactionTestCase):
    def setUp(self):
        self.project, _, self.agent, self.session = create_domain()
        Session.objects.update(status="starting", origin="live")
        self.scope = (self.session.id, self.project.id, self.agent.id, str(Path(__file__).parent))

    def test_claude_code_calls_them_without_asking(self):
        clients = []

        def client(options):
            clients.append(FakeClaudeClient(options))
            return clients[-1]

        with patch("agents.runtime.claude_code.ClaudeSDKClient", client):
            async_to_sync(ClaudeCodeProvider(*self.scope).start)("hello", "command-1")

        options = clients[0].options
        self.assertEqual(options.allowed_tools, TOOL_NAMES)
        self.assertEqual(options.mcp_servers["agentango"]["name"], "agentango")

    def test_the_server_of_claude_code_knows_the_agent(self):
        server = tools_server(Caller(self.project.id, self.agent.id))["instance"]

        async def call(name, arguments):
            handler = server.get_request_handler("tools/call")
            return await handler.handler(
                None, CallToolRequestParams(name=name, arguments=arguments)
            )

        async_to_sync(call)("claim_issue", {"issue": 7})

        self.assertEqual(TaskClaim.objects.get().agent, self.agent)

    def test_codex_gets_an_address_and_a_token_only_while_it_is_open(self):
        tools = Connections()
        tools.remember_port({"server": ("127.0.0.1", 8123)})
        provider = CodexAppServerProvider(*self.scope, executable=MOCK_CODEX)

        async def scenario():
            await provider.start("say the tools", "command-1")
            self.assertEqual(
                tools.caller(provider.tools_token), Caller(self.project.id, self.agent.id)
            )
            await provider.cancel()

        with patch("agents.runtime.codex_app_server.connections", tools):
            async_to_sync(scenario)()

        replies = Event.objects.filter(type="message.created", payload__role="assistant")
        config, token = json.loads(replies.get().payload["content"])
        server = config["mcp_servers"]["agentango"]
        self.assertEqual(server["url"], "http://127.0.0.1:8123/api/v1/mcp/")
        self.assertNotIn(token, json.dumps(config))
        self.assertEqual(token, provider.tools_token)
        self.assertIsNone(tools.caller(token))
