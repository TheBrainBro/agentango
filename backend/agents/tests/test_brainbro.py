import asyncio
import json
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from asgiref.sync import async_to_sync, sync_to_async
from claude_agent_sdk import PermissionResultAllow
from django.core.exceptions import ValidationError
from django.test import Client, SimpleTestCase, TestCase, TransactionTestCase
from django.utils import timezone

from agents.models import (
    Agent,
    Approval,
    ApprovalStatus,
    BrainBroConnection,
    Event,
    Project,
    Repository,
    RuntimeStatus,
    Session,
)
from agents.runtime.claude_code import ClaudeCodeProvider
from agents.runtime.codex_app_server import CodexAppServerProvider
from agents.runtime.service import start_session
from agents.services.brainbro import (
    BrainBroError,
    Memory,
    check_connection,
    clean_url,
    memory_for,
    save_connection,
)
from agents.services.project_lifecycle import delete_project

from .factories import create_domain, end_session, replaced_provider
from .test_claude_code import FakeClaudeClient, result

TOOLS = [
    {"name": "search_items", "annotations": {"readOnlyHint": True}},
    {"name": "capture", "annotations": {"readOnlyHint": False, "destructiveHint": False}},
    {"name": "get_item", "annotations": {"readOnlyHint": True}},
]


class FakeBrainBro:
    """A local MCP server over Streamable HTTP, like the one of BrainBro.

    `status` answers every request with that HTTP status, and `events` answers with server-sent
    events instead of JSON."""

    def __init__(self, status=200, events=False, body=None):
        self.status = status
        self.events = events
        self.body = body
        self.requests = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", 0))
                message = json.loads(self.rfile.read(length) or b"{}")
                fake.requests.append((message, self.headers))
                fake.answer(self, message)

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    @property
    def url(self):
        return f"http://127.0.0.1:{self.server.server_address[1]}/api/mcp"

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.server.shutdown()
        self.server.server_close()

    def answer(self, handler, message):
        # Like Cloudflare, which blocks the default user agent of Python as a bot.
        if handler.headers.get("User-Agent", "").startswith("Python-urllib"):
            handler.send_response(403)
            handler.end_headers()
            handler.wfile.write(b"error code: 1010")
            return
        if self.status != 200:
            handler.send_response(self.status)
            handler.end_headers()
            return
        if "id" not in message:
            handler.send_response(202)
            handler.end_headers()
            return
        if self.body is not None:
            return self.send(handler, self.body.encode(), "text/html")
        if message["method"] == "initialize":
            result = {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}}
        elif message["params"].get("cursor"):
            result = {"tools": TOOLS[2:]}
        else:
            result = {"tools": TOOLS[:2], "nextCursor": "page-2"}
        answer = json.dumps({"jsonrpc": "2.0", "id": message["id"], "result": result})
        if self.events:
            self.send(handler, f"event: message\ndata: {answer}\n\n".encode(), "text/event-stream")
        else:
            self.send(handler, answer.encode(), "application/json")

    @staticmethod
    def send(handler, body, content_type):
        handler.send_response(200)
        handler.send_header("Content-Type", content_type)
        handler.send_header("Content-Length", str(len(body)))
        handler.send_header("Mcp-Session-Id", "session-1")
        handler.end_headers()
        handler.wfile.write(body)


class CheckConnectionTests(SimpleTestCase):
    def test_lists_every_page_of_tools_and_the_ones_that_only_read(self):
        with FakeBrainBro() as brainbro:
            found = check_connection(brainbro.url, "secret")

        self.assertEqual(found["tools"], ["capture", "get_item", "search_items"])
        self.assertEqual(found["readOnlyTools"], ["get_item", "search_items"])
        methods = [message.get("method") for message, _headers in brainbro.requests]
        self.assertEqual(
            methods, ["initialize", "notifications/initialized", "tools/list", "tools/list"]
        )
        for _message, headers in brainbro.requests:
            self.assertEqual(headers["Authorization"], "Bearer secret")
        _message, last = brainbro.requests[-1]
        self.assertEqual(last["Mcp-Session-Id"], "session-1")
        self.assertEqual(last["MCP-Protocol-Version"], "2025-06-18")

    def test_reads_answers_sent_as_events(self):
        with FakeBrainBro(events=True) as brainbro:
            found = check_connection(brainbro.url, "secret")

        self.assertEqual(found["readOnlyTools"], ["get_item", "search_items"])

    def test_says_why_brainbro_cannot_be_used(self):
        cases = [
            (FakeBrainBro(status=401), "did not accept the token"),
            (FakeBrainBro(status=403), "refused the request (403)"),
            (FakeBrainBro(status=404), "did not answer as an MCP server"),
            (FakeBrainBro(body="<html>Hello</html>"), "did not answer as an MCP server"),
            (FakeBrainBro(status=500), "answered with an error (500)"),
        ]
        for brainbro, message in cases:
            with self.subTest(message), brainbro, self.assertRaisesMessage(BrainBroError, message):
                check_connection(brainbro.url, "secret")

    def test_says_when_brainbro_cannot_be_reached(self):
        brainbro = FakeBrainBro()
        url = brainbro.url
        brainbro.server.server_close()

        with self.assertRaisesMessage(BrainBroError, "Could not reach BrainBro at 127.0.0.1"):
            check_connection(url, "secret")

    def test_plain_http_only_on_this_computer(self):
        self.assertEqual(
            clean_url(" http://localhost:8000/api/mcp "), "http://localhost:8000/api/mcp"
        )
        self.assertEqual(clean_url("http://127.0.0.1/api/mcp"), "http://127.0.0.1/api/mcp")
        self.assertEqual(clean_url("https://brainbro.app/api/mcp"), "https://brainbro.app/api/mcp")
        for url in ("http://brainbro.app/api/mcp", "ftp://brainbro.app", "brainbro.app", ""):
            with self.subTest(url), self.assertRaises(ValidationError):
                clean_url(url)


class ConnectionTests(TestCase):
    def setUp(self):
        self.project, *_ = create_domain()

    def test_keeps_the_token_when_only_the_address_changes(self):
        save_connection(project_id=self.project.id, url="https://a.example/api/mcp", token="one")
        save_connection(project_id=self.project.id, url="https://b.example/api/mcp")

        self.assertEqual(memory_for(self.project.id), Memory("https://b.example/api/mcp", "one"))

    def test_a_new_connection_needs_a_token(self):
        with self.assertRaisesMessage(ValidationError, "personal token"):
            save_connection(project_id=self.project.id, url="https://a.example/api/mcp")

        self.assertIsNone(memory_for(self.project.id))

    def test_belongs_to_one_project(self):
        other, *_ = create_domain("Other")
        save_connection(project_id=self.project.id, url="https://a.example/api/mcp", token="one")

        self.assertIsNone(memory_for(other.id))

    def test_deleting_the_project_deletes_its_connection(self):
        project, _repository, _agent, session = create_domain("Gone")
        end_session(session)
        save_connection(project_id=project.id, url="https://a.example/api/mcp", token="one")

        delete_project(project_id=project.id)

        self.assertFalse(BrainBroConnection.objects.exists())


class BrainBroApiTests(TestCase):
    origin = "http://127.0.0.1:5173"

    def setUp(self):
        self.client = Client(enforce_csrf_checks=True)
        self.project, *_ = create_domain()
        self.path = f"/api/v1/projects/{self.project.id}/brainbro/"
        response = self.client.get("/api/v1/csrf/", HTTP_ORIGIN=self.origin)
        self.csrf = response.json()["csrfToken"]

    def send(self, method, path, data=None):
        return getattr(self.client, method)(
            path,
            data=json.dumps(data) if data is not None else "",
            content_type="application/json",
            HTTP_ORIGIN=self.origin,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_a_project_without_brainbro(self):
        response = self.client.get(self.path, HTTP_ORIGIN=self.origin)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(), {"connected": False, "url": "", "hasToken": False, "updatedAt": None}
        )

    def test_never_returns_the_token(self):
        data = {"url": "https://brainbro.app/api/mcp", "token": "brainbro_secret"}

        saved = self.send("put", self.path, data)
        read = self.client.get(self.path, HTTP_ORIGIN=self.origin)

        for response in (saved, read):
            self.assertEqual(response.status_code, 200)
            self.assertNotIn("brainbro_secret", response.content.decode())
            self.assertTrue(response.json()["connected"])
            self.assertTrue(response.json()["hasToken"])
            self.assertEqual(response.json()["url"], data["url"])

    def test_refuses_an_address_that_would_send_the_token_in_the_clear(self):
        data = {"url": "http://brainbro.app/api/mcp", "token": "secret"}

        response = self.send("put", self.path, data)

        self.assertEqual(response.status_code, 422)
        self.assertIn("https", response.json()["error"]["message"])
        self.assertFalse(BrainBroConnection.objects.exists())

    def test_disconnects(self):
        self.send("put", self.path, {"url": "https://brainbro.app/api/mcp", "token": "secret"})

        response = self.send("delete", self.path)

        self.assertEqual(response.status_code, 204)
        self.assertIsNone(memory_for(self.project.id))

    def test_another_project_does_not_see_it(self):
        other, *_ = create_domain("Other")
        self.send("put", self.path, {"url": "https://brainbro.app/api/mcp", "token": "secret"})

        response = self.client.get(
            f"/api/v1/projects/{other.id}/brainbro/", HTTP_ORIGIN=self.origin
        )

        self.assertFalse(response.json()["connected"])

    def test_checks_the_saved_connection_or_the_one_given(self):
        with FakeBrainBro() as brainbro:
            self.send("put", self.path, {"url": brainbro.url, "token": "saved"})
            saved = self.send("post", f"{self.path}check/", {})
            given = self.send("post", f"{self.path}check/", {"token": "given"})

        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.json()["readOnlyTools"], ["get_item", "search_items"])
        self.assertEqual(given.status_code, 200)
        tokens = {headers["Authorization"] for _message, headers in brainbro.requests}
        self.assertEqual(tokens, {"Bearer saved", "Bearer given"})

    def test_a_failed_check_says_why(self):
        with FakeBrainBro(status=401) as brainbro:
            response = self.send("post", f"{self.path}check/", {"url": brainbro.url, "token": "x"})

        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.json()["error"]["code"], "brainbro_unavailable")
        self.assertIn("did not accept the token", response.json()["error"]["message"])

    def test_a_check_needs_a_token(self):
        response = self.send("post", f"{self.path}check/", {"url": "https://brainbro.app/api/mcp"})

        self.assertEqual(response.status_code, 422)


MEMORY = Memory("https://brainbro.example/api/mcp", "brainbro_secret")


class ClaudeCodeMemoryTests(TransactionTestCase):
    def setUp(self):
        project = Project.objects.create(name="Memory", slug="memory")
        repository = Repository.objects.create(
            project=project, name="agentango", local_path=str(Path(__file__).parents[3])
        )
        agent = Agent.objects.create(
            project=project, repository=repository, name="Agent", provider="Claude Code"
        )
        self.session = Session.objects.create(
            project=project,
            agent=agent,
            provider="Claude Code",
            status=RuntimeStatus.STARTING,
            started_at=timezone.now(),
        )
        FakeClaudeClient.planned_results = []
        client = patch("agents.runtime.claude_code.ClaudeSDKClient", FakeClaudeClient)
        client.start()
        self.addCleanup(client.stop)
        self.scope = (self.session.id, project.id, agent.id, repository.local_path)

    def test_gives_the_agent_brainbro_without_the_token_in_its_arguments(self):
        provider = ClaudeCodeProvider(*self.scope, memory=MEMORY)

        async_to_sync(provider.start)("hello", "command-1")

        options = provider.client.options
        server = options.mcp_servers["brainbro"]
        self.assertEqual(server["url"], MEMORY.url)
        self.assertEqual(server["headers"], {"Authorization": "Bearer ${AGENTANGO_BRAINBRO_TOKEN}"})
        self.assertEqual(options.env, {"AGENTANGO_BRAINBRO_TOKEN": "brainbro_secret"})
        self.assertIn("agentango", options.mcp_servers)

    def test_without_brainbro_nothing_changes(self):
        provider = ClaudeCodeProvider(*self.scope)

        async_to_sync(provider.start)("hello", "command-1")

        self.assertNotIn("brainbro", provider.client.options.mcp_servers)
        self.assertEqual(provider.client.options.env, {})

    def ask(self, provider, *tools, status=None):
        """Use each tool during a turn, approving the ones that ask."""
        answers = []

        async def receive_response(_client):
            for tool in tools:
                answers.append(await provider._can_use_tool(tool, {}, None))
            yield result()

        async def approve_all(task):
            while not task.done():
                pending = await sync_to_async(list)(
                    Approval.objects.filter(session=self.session, status=ApprovalStatus.PENDING)
                )
                for approval in pending:
                    await provider.resolve_approval(approval.id, "approved")
                await asyncio.sleep(0.01)

        async def scenario():
            task = asyncio.create_task(provider.start("hello", "command-1"))
            await approve_all(task)
            await task

        mcp_status = AsyncMock(side_effect=status) if isinstance(status, Exception) else None
        if mcp_status is None:
            mcp_status = AsyncMock(return_value=status)
        with (
            patch.object(FakeClaudeClient, "receive_response", receive_response),
            patch.object(FakeClaudeClient, "get_mcp_status", mcp_status, create=True),
        ):
            async_to_sync(scenario)()
        return answers, mcp_status

    def test_only_the_tools_that_brainbro_marks_as_read_only_run_without_asking(self):
        provider = ClaudeCodeProvider(*self.scope, memory=MEMORY)
        status = {
            "mcpServers": [
                {
                    "name": "brainbro",
                    "tools": [
                        {"name": "search_items", "annotations": {"readOnly": True}},
                        {"name": "capture", "annotations": {}},
                    ],
                }
            ]
        }

        answers, mcp_status = self.ask(
            provider,
            "mcp__brainbro__search_items",
            "mcp__brainbro__capture",
            "mcp__brainbro__search_items",
            status=status,
        )

        self.assertTrue(all(isinstance(answer, PermissionResultAllow) for answer in answers))
        approvals = Approval.objects.filter(session=self.session)
        self.assertEqual(approvals.count(), 1)
        requested = Event.objects.get(id=approvals.get().requested_event_id)
        self.assertEqual(requested.payload["title"], "Allow mcp__brainbro__capture?")
        # Claude Code is asked once for the tools.
        mcp_status.assert_awaited_once()

    def test_asks_for_every_tool_when_the_tools_of_brainbro_are_unknown(self):
        provider = ClaudeCodeProvider(*self.scope, memory=MEMORY)

        with self.assertLogs("agents.runtime.claude_code", "WARNING"):
            self.ask(provider, "mcp__brainbro__search_items", status=ConnectionError("gone"))

        self.assertEqual(Approval.objects.filter(session=self.session).count(), 1)

    def test_a_server_with_the_same_tools_but_another_name_still_asks(self):
        provider = ClaudeCodeProvider(*self.scope, memory=MEMORY)
        status = {
            "mcpServers": [
                {"name": "other", "tools": [{"name": "search", "annotations": {"readOnly": True}}]}
            ]
        }

        self.ask(provider, "mcp__other__search", status=status)

        self.assertEqual(Approval.objects.filter(session=self.session).count(), 1)


class CodexMemoryTests(TransactionTestCase):
    def setUp(self):
        self.project, self.repository, self.agent, self.session = create_domain()
        Session.objects.filter(id=self.session.id).update(provider="Codex", origin="live")
        self.executable = str(Path(__file__).with_name("mock_codex_app_server.py"))

    def provider(self, memory=MEMORY):
        return CodexAppServerProvider(
            self.session.id,
            self.project.id,
            self.agent.id,
            str(Path(__file__).parent),
            memory=memory,
            executable=self.executable,
        )

    def reply(self):
        return Event.objects.get(
            session=self.session, type="message.created", payload__role="assistant"
        ).payload["content"]

    def test_gives_the_agent_brainbro_with_its_token_in_the_environment(self):
        async_to_sync(self.provider().start)("say the memory", "command-1")

        config, token = json.loads(self.reply())
        server = config["mcp_servers"]["brainbro"]
        self.assertEqual(server["url"], MEMORY.url)
        self.assertEqual(server["bearer_token_env_var"], "AGENTANGO_BRAINBRO_TOKEN")
        # Codex asks before the tools that BrainBro does not mark as read-only.
        self.assertEqual(server["default_tools_approval_mode"], "writes")
        self.assertEqual(token, MEMORY.token)
        self.assertNotIn(MEMORY.token, json.dumps(config))

    def test_without_brainbro_nothing_changes(self):
        async_to_sync(self.provider(memory=None).start)("say the memory", "command-1")

        config, token = json.loads(self.reply())
        self.assertNotIn("brainbro", (config or {}).get("mcp_servers", {}))
        self.assertIsNone(token)

    def answer_tool_approval(self, resolution):
        async def scenario():
            provider = self.provider()
            task = asyncio.create_task(provider.start("request tool approval", "command-1"))
            for _ in range(200):
                approval = await Approval.objects.filter(session=self.session).afirst()
                if approval:
                    break
                await asyncio.sleep(0.01)
            self.assertIsNotNone(approval)
            requested = await Event.objects.aget(id=approval.requested_event_id)
            await provider.resolve_approval(approval.id, resolution)
            await task
            return requested.payload

        return async_to_sync(scenario)()

    def test_a_tool_that_writes_waits_for_the_user(self):
        payload = self.answer_tool_approval("approved")

        self.assertEqual(payload["title"], "Allow Codex to use capture of brainbro?")
        self.assertEqual(payload["tool"]["name"], "capture")
        self.assertEqual(payload["tool"]["detail"], '{"title": "Decision"}')
        answer = {"action": "accept", "content": {}}
        self.assertEqual(self.reply(), f"Tool approval: {json.dumps(answer)}")

    def test_a_rejected_tool_is_declined(self):
        self.answer_tool_approval("rejected")

        self.assertEqual(self.reply(), f"Tool approval: {json.dumps({'action': 'decline'})}")

    def test_other_questions_of_an_mcp_server_are_still_refused(self):
        async_to_sync(self.provider().start)("request another elicitation", "command-1")

        message = json.loads(self.reply().removeprefix("Elicitation: "))
        self.assertEqual(message["error"]["code"], -32601)
        self.assertFalse(Approval.objects.filter(session=self.session).exists())


class StartSessionMemoryTests(TestCase):
    @patch("agents.runtime.service.supervisor")
    def test_the_provider_gets_the_brainbro_of_its_own_project(self, supervisor):
        project, repository, agent, session = create_domain()
        end_session(session)
        other, *_ = create_domain("Other")
        save_connection(project_id=other.id, url="https://other.example/api/mcp", token="other")
        save_connection(project_id=project.id, url="https://a.example/api/mcp", token="one")
        Agent.objects.filter(id=agent.id).update(provider="Codex")
        Repository.objects.filter(id=repository.id).update(local_path=str(Path(__file__).parent))
        supervisor.connect.side_effect = lambda _id, create, _start: (create(), True)
        session_provider = MagicMock()
        ready = MagicMock(return_value=MagicMock(available=True, authenticated=True))

        with replaced_provider("Codex", availability=ready, session_provider=session_provider):
            start_session(
                project_id=project.id, agent_id=agent.id, instruction="Go", command_id=uuid.uuid4()
            )

        memory = session_provider.call_args.kwargs["memory"]
        self.assertEqual(memory, Memory("https://a.example/api/mcp", "one"))
