import asyncio
import json
import os
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from asgiref.sync import async_to_sync, sync_to_async
from claude_agent_sdk import PermissionResultAllow
from claude_agent_sdk._internal.transport.subprocess_cli import SubprocessCLITransport
from django.core.exceptions import ValidationError
from django.test import Client, SimpleTestCase, TestCase, TransactionTestCase
from django.utils import timezone

from agents.mcp.connections import connections
from agents.models import (
    Agent,
    Approval,
    ApprovalStatus,
    BrainBroAccount,
    Event,
    Project,
    ProjectMemory,
    Repository,
    RuntimeStatus,
    Session,
)
from agents.runtime.claude_code import ClaudeCodeProvider
from agents.runtime.codex_app_server import CodexAppServerProvider
from agents.runtime.service import start_session
from agents.services.activity import INSTRUCTIONS, agent_instructions
from agents.services.brainbro import (
    BrainBroError,
    Memory,
    account,
    check_connection,
    clean_url,
    delete_account,
    list_collections,
    memory_for,
    memory_instructions,
    project_memory,
    save_account,
    save_project_memory,
)
from agents.services.project_lifecycle import delete_project

from .factories import create_domain, end_session, replaced_provider
from .test_claude_code import FakeClaudeClient, result

TOOLS = [
    {"name": "search_items", "annotations": {"readOnlyHint": True}},
    {"name": "capture", "annotations": {"readOnlyHint": False, "destructiveHint": False}},
    {"name": "get_item", "annotations": {"readOnlyHint": True}},
]

COLLECTIONS = {
    "collections": [
        {"id": "c-1", "name": "Agentango", "kind": "project", "parent": None, "item_count": 3},
        {"id": "c-2", "name": "Decisions", "kind": "resource", "parent": "c-1", "item_count": 0},
    ]
}


DEFAULT_PROMPT = {"type": "preset", "preset": "claude_code"}


def cli_command(options):
    """The arguments that the SDK gives the claude CLI for these options."""
    transport = SubprocessCLITransport(prompt="", options=options)
    transport._cli_path = "claude"
    return transport._build_command()


class FakeBrainBro:
    """A local MCP server over Streamable HTTP, like the one of BrainBro.

    `status` answers every request with that HTTP status, and `events` answers with server-sent
    events instead of JSON."""

    def __init__(self, status=200, events=False, body=None, text_only=False):
        self.text_only = text_only
        self.status = status
        self.events = events
        self.body = body
        self.requests = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                fake.handle_post(self)

            def do_DELETE(self):
                fake.handle_post(self)

            def do_GET(self):
                fake.handle_get(self)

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

    @property
    def base(self):
        return f"http://127.0.0.1:{self.server.server_address[1]}"

    def handle_post(self, handler):
        length = int(handler.headers.get("Content-Length", 0))
        message = json.loads(handler.rfile.read(length) or b"{}")
        self.requests.append((message, handler.headers))
        self.answer(handler, message)

    def handle_get(self, handler):
        handler.send_response(404)
        handler.end_headers()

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
        elif message["method"] == "tools/call":
            result = {"content": [{"type": "text", "text": json.dumps(COLLECTIONS)}]}
            if not self.text_only:
                result["structuredContent"] = COLLECTIONS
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


class CollectionTests(SimpleTestCase):
    def test_lists_the_collections_that_the_token_reaches(self):
        for text_only in (False, True):
            with self.subTest(text_only=text_only), FakeBrainBro(text_only=text_only) as brainbro:
                collections = list_collections(brainbro.url, "secret")

                self.assertEqual(
                    collections,
                    [
                        {"id": "c-1", "name": "Agentango", "kind": "project", "parent": None},
                        {"id": "c-2", "name": "Decisions", "kind": "resource", "parent": "c-1"},
                    ],
                )
                call, _headers = brainbro.requests[-1]
                self.assertEqual(call["params"], {"name": "list_collections", "arguments": {}})

    def test_says_why_the_collections_cannot_be_listed(self):
        with FakeBrainBro(status=401) as brainbro, self.assertRaises(BrainBroError):
            list_collections(brainbro.url, "secret")


class MemoryTests(TestCase):
    def setUp(self):
        self.project, *_ = create_domain()

    def test_without_brainbro_no_project_has_memory(self):
        self.assertIsNone(memory_for(self.project.id))

    def test_every_project_uses_all_of_brainbro_until_it_chooses(self):
        save_account(url="https://a.example/api/mcp", token="one")
        other, *_ = create_domain("Other")

        for project in (self.project, other):
            self.assertEqual(memory_for(project.id), Memory())

    def test_keeps_the_token_when_only_the_address_changes(self):
        save_account(url="https://a.example/api/mcp", token="one")
        save_account(url="https://b.example/api/mcp")

        self.assertEqual(account().url, "https://b.example/api/mcp")
        self.assertEqual(account().token, "one")
        self.assertEqual(BrainBroAccount.objects.count(), 1)

    def test_the_first_connection_needs_a_token(self):
        with self.assertRaisesMessage(ValidationError, "personal token"):
            save_account(url="https://a.example/api/mcp")

    def test_each_project_chooses_its_collection_or_none(self):
        save_account(url="https://a.example/api/mcp", token="one")
        other, *_ = create_domain("Other")
        off, *_ = create_domain("Off")

        save_project_memory(
            project_id=self.project.id,
            enabled=True,
            collection_id="c-1",
            collection_name="Agentango",
        )
        save_project_memory(project_id=off.id, enabled=False, collection_id="c-1")

        self.assertEqual(memory_for(self.project.id), Memory("c-1", "Agentango"))
        self.assertEqual(memory_for(other.id), Memory())
        self.assertIsNone(memory_for(off.id))
        # A project that is off forgets its collection.
        self.assertEqual(project_memory(off.id).collection_id, "")

    def test_a_collection_needs_its_name(self):
        with self.assertRaisesMessage(ValidationError, "name of the collection"):
            save_project_memory(project_id=self.project.id, enabled=True, collection_id="c-1")

    def test_disconnecting_keeps_what_each_project_chose(self):
        save_account(url="https://a.example/api/mcp", token="one")
        save_project_memory(
            project_id=self.project.id, enabled=True, collection_id="c-1", collection_name="A"
        )

        delete_account()

        self.assertIsNone(memory_for(self.project.id))
        self.assertEqual(project_memory(self.project.id).collection_id, "c-1")

    def test_instructions_only_with_a_collection(self):
        self.assertIsNone(memory_instructions(None))
        self.assertIsNone(memory_instructions(Memory()))

        text = memory_instructions(Memory("c-1", "Agentango"))

        self.assertIn('"Agentango" (collection_id c-1)', text)

    def test_deleting_the_project_deletes_its_choice(self):
        project, _repository, _agent, session = create_domain("Gone")
        end_session(session)
        save_project_memory(project_id=project.id, enabled=False)

        delete_project(project_id=project.id)

        self.assertFalse(ProjectMemory.objects.exists())


class BrainBroApiTests(TestCase):
    origin = "http://127.0.0.1:5173"
    path = "/api/v1/settings/brainbro/"

    def setUp(self):
        self.client = Client(enforce_csrf_checks=True)
        self.project, *_ = create_domain()
        self.memory_path = f"/api/v1/projects/{self.project.id}/memory/"
        response = self.client.get("/api/v1/csrf/", HTTP_ORIGIN=self.origin)
        self.csrf = response.json()["csrfToken"]

    def get(self, path):
        return self.client.get(path, HTTP_ORIGIN=self.origin)

    def send(self, method, path, data=None):
        return getattr(self.client, method)(
            path,
            data=json.dumps(data) if data is not None else "",
            content_type="application/json",
            HTTP_ORIGIN=self.origin,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def connect(self, url="https://brainbro.app/api/mcp", token="brainbro_secret"):
        return self.send("put", self.path, {"url": url, "token": token})

    def test_without_brainbro(self):
        self.assertEqual(
            self.get(self.path).json(),
            {
                "connected": False,
                "url": "",
                "auth": None,
                "hasToken": False,
                "signedOut": False,
                "updatedAt": None,
            },
        )
        self.assertEqual(
            self.get(self.memory_path).json(),
            {"enabled": True, "collectionId": None, "collectionName": None, "connected": False},
        )

    def test_never_returns_the_token(self):
        saved = self.connect()
        read = self.get(self.path)

        for response in (saved, read):
            self.assertEqual(response.status_code, 200)
            self.assertNotIn("brainbro_secret", response.content.decode())
            self.assertTrue(response.json()["connected"])
            self.assertTrue(response.json()["hasToken"])
            self.assertEqual(response.json()["auth"], "token")
        self.assertNotIn("brainbro_secret", self.get(self.memory_path).content.decode())

    def test_refuses_an_address_that_would_send_the_token_in_the_clear(self):
        response = self.connect(url="http://brainbro.app/api/mcp")

        self.assertEqual(response.status_code, 422)
        self.assertIn("https", response.json()["error"]["message"])
        self.assertFalse(BrainBroAccount.objects.exists())

    def test_disconnects(self):
        self.connect()

        response = self.send("delete", self.path)

        self.assertEqual(response.status_code, 200)
        # A personal token has no sign-in for BrainBro to end.
        self.assertEqual(response.json(), {"revoked": False})
        self.assertFalse(self.get(self.path).json()["connected"])

    def test_a_project_chooses_a_collection(self):
        self.connect()
        other, *_ = create_domain("Other")
        choice = {"enabled": True, "collectionId": "c-1", "collectionName": "Agentango"}

        response = self.send("put", self.memory_path, choice)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {**choice, "connected": True})
        other_memory = self.get(f"/api/v1/projects/{other.id}/memory/").json()
        self.assertIsNone(other_memory["collectionId"])

    def test_a_project_turns_it_off(self):
        response = self.send("put", self.memory_path, {"enabled": False})

        self.assertEqual(response.json()["enabled"], False)

    def test_lists_the_collections_of_the_saved_brainbro(self):
        with FakeBrainBro() as brainbro:
            self.connect(url=brainbro.url)
            response = self.get(f"{self.path}collections/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            [item["name"] for item in response.json()["results"]], ["Agentango", "Decisions"]
        )

    def test_collections_need_brainbro(self):
        response = self.get(f"{self.path}collections/")

        self.assertEqual(response.status_code, 422)
        self.assertIn("Connect BrainBro in Settings", response.json()["error"]["message"])

    def test_collections_say_why_brainbro_cannot_be_used(self):
        with FakeBrainBro(status=401) as brainbro:
            self.connect(url=brainbro.url)
            response = self.get(f"{self.path}collections/")

        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.json()["error"]["code"], "brainbro_unavailable")

    def test_checks_the_saved_connection_or_the_one_given(self):
        with FakeBrainBro() as brainbro:
            self.connect(url=brainbro.url, token="saved")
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
        self.assertIn("did not accept the token", response.json()["error"]["message"])

    def test_a_check_needs_a_token(self):
        response = self.send("post", f"{self.path}check/", {"url": "https://brainbro.app/api/mcp"})

        self.assertEqual(response.status_code, 422)


MEMORY = Memory()
IN_COLLECTION = Memory("c-1", "Agentango")
PROXY_URL = "http://127.0.0.1:8123/api/v1/brainbro/mcp/"


def known_port(test):
    """The port of the backend, which uvicorn gives with the first request."""
    port = patch.object(connections, "_port", 8123)
    port.start()
    test.addCleanup(port.stop)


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
        known_port(self)
        self.scope = (self.session.id, project.id, agent.id, repository.local_path)

    def test_gives_the_agent_brainbro_through_agentango_without_its_token(self):
        save_account(url="https://brainbro.example/api/mcp", token="brainbro_secret")
        provider = ClaudeCodeProvider(*self.scope, memory=MEMORY)

        async_to_sync(provider.start)("hello", "command-1")

        options = provider.client.options
        server = options.mcp_servers["brainbro"]
        self.assertEqual(server["url"], PROXY_URL)
        self.assertEqual(server["headers"], {"Authorization": "Bearer ${AGENTANGO_BRAINBRO_TOKEN}"})
        token = options.env["AGENTANGO_BRAINBRO_TOKEN"]
        self.assertNotIn("brainbro_secret", json.dumps(options.env))
        self.assertEqual(connections.caller(token).project_id, self.session.project_id)
        self.assertIn("agentango", options.mcp_servers)
        # All of BrainBro: only how to work with the other agents is added to the prompt.
        self.assertEqual(options.system_prompt, {**DEFAULT_PROMPT, "append": INSTRUCTIONS})

        async_to_sync(provider._close)()

        # The connection ends with the conversation.
        self.assertIsNone(connections.caller(token))

    def test_tells_the_agent_the_collection_of_its_project(self):
        provider = ClaudeCodeProvider(*self.scope, memory=IN_COLLECTION)

        async_to_sync(provider.start)("hello", "command-1")

        self.assertEqual(
            provider.client.options.system_prompt,
            {**DEFAULT_PROMPT, "append": agent_instructions(IN_COLLECTION)},
        )
        command = cli_command(provider.client.options)
        self.assertNotIn("--system-prompt", " ".join(command))
        self.assertIn(memory_instructions(IN_COLLECTION), " ".join(command))

    def test_without_brainbro_nothing_changes(self):
        provider = ClaudeCodeProvider(*self.scope)

        async_to_sync(provider.start)("hello", "command-1")

        self.assertNotIn("brainbro", provider.client.options.mcp_servers)
        self.assertEqual(provider.client.options.env, {})
        self.assertEqual(
            provider.client.options.system_prompt, {**DEFAULT_PROMPT, "append": INSTRUCTIONS}
        )

    def test_keeps_the_default_prompt_of_claude_code(self):
        provider = ClaudeCodeProvider(*self.scope)

        async_to_sync(provider.start)("hello", "command-1")

        # An empty --system-prompt would replace the instructions of Claude Code.
        command = " ".join(cli_command(provider.client.options))
        self.assertNotIn("--system-prompt", command)
        self.assertIn("--append-system-prompt", command)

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
        known_port(self)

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

    def test_gives_the_agent_brainbro_through_agentango_without_its_token(self):
        save_account(url="https://brainbro.example/api/mcp", token="brainbro_secret")

        async_to_sync(self.provider().start)("say the memory", "command-1")

        config, token, instructions = json.loads(self.reply())
        server = config["mcp_servers"]["brainbro"]
        self.assertEqual(server["url"], PROXY_URL)
        # The same connection to Agentango as its tools.
        self.assertEqual(server["bearer_token_env_var"], "AGENTANGO_MCP_TOKEN")
        # Codex asks before the tools that BrainBro does not mark as read-only.
        self.assertEqual(server["default_tools_approval_mode"], "writes")
        self.assertIsNone(token)
        self.assertNotIn("brainbro_secret", json.dumps(config))
        self.assertEqual(instructions, INSTRUCTIONS)

    def test_tells_the_agent_the_collection_of_its_project(self):
        async_to_sync(self.provider(IN_COLLECTION).start)("say the memory", "command-1")

        _config, _token, instructions = json.loads(self.reply())
        self.assertEqual(instructions, agent_instructions(IN_COLLECTION))

    def test_without_brainbro_nothing_changes(self):
        async_to_sync(self.provider(memory=None).start)("say the memory", "command-1")

        config, token, instructions = json.loads(self.reply())
        self.assertNotIn("brainbro", (config or {}).get("mcp_servers", {}))
        self.assertIsNone(token)
        self.assertEqual(instructions, INSTRUCTIONS)

    def test_keeps_the_developer_instructions_of_the_user_first(self):
        with patch.dict(os.environ, {"MOCK_CODEX_DEVELOPER_INSTRUCTIONS": "Answer in Spanish."}):
            async_to_sync(self.provider(IN_COLLECTION).start)("say the memory", "command-1")

        _config, _token, instructions = json.loads(self.reply())
        self.assertEqual(instructions, f"Answer in Spanish.\n\n{agent_instructions(IN_COLLECTION)}")

    def test_without_its_configuration_it_does_not_replace_the_one_of_the_user(self):
        with (
            patch.dict(os.environ, {"MOCK_CODEX_CONFIG_FAILS": "1"}),
            self.assertLogs("agents.runtime.codex_app_server", "WARNING"),
        ):
            async_to_sync(self.provider(memory=None).start)("say the memory", "command-1")

        _config, _token, instructions = json.loads(self.reply())
        self.assertIsNone(instructions)

    def test_without_its_configuration_the_collection_still_goes(self):
        with (
            patch.dict(os.environ, {"MOCK_CODEX_CONFIG_FAILS": "1"}),
            self.assertLogs("agents.runtime.codex_app_server", "WARNING"),
        ):
            async_to_sync(self.provider(IN_COLLECTION).start)("say the memory", "command-1")

        _config, _token, instructions = json.loads(self.reply())
        self.assertEqual(instructions, agent_instructions(IN_COLLECTION))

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
        save_account(url="https://a.example/api/mcp", token="one")
        save_project_memory(project_id=other.id, enabled=False)
        save_project_memory(
            project_id=project.id, enabled=True, collection_id="c-1", collection_name="Agentango"
        )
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
        self.assertEqual(memory, Memory("c-1", "Agentango"))
