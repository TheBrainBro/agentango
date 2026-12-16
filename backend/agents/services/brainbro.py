"""BrainBro as the optional memory of a project.

BrainBro serves its tools over MCP at `https://<host>/api/mcp`, and a personal token can be limited
to some collections. Agentango only gives that server to the agents of the project, and the
providers call it themselves. Only the tools that BrainBro marks as read-only run without asking
the user."""

import ipaddress
import json
import urllib.error
import urllib.request
from dataclasses import dataclass
from urllib.parse import urlsplit

from django.core.exceptions import ValidationError
from django.db import transaction

from agents.models import BrainBroConnection, Project

SERVER_NAME = "brainbro"
# The providers read the token from their environment, so it is not in their arguments.
TOKEN_VARIABLE = "AGENTANGO_BRAINBRO_TOKEN"
PROTOCOL_VERSION = "2025-06-18"
# Proxies such as Cloudflare block the default one of Python as a bot.
USER_AGENT = "Agentango/0.1"
CHECK_TIMEOUT_SECONDS = 10
# Enough for every page of tools of a real server.
MAX_TOOL_PAGES = 20
NOT_MCP = "This address did not answer as an MCP server. It usually ends in /api/mcp."


class BrainBroError(Exception):
    """Why BrainBro cannot be used, in words for the user."""


@dataclass(frozen=True)
class Memory:
    """What the provider of an agent needs to reach the BrainBro of its project."""

    url: str
    token: str


def memory_for(project_id) -> Memory | None:
    connection = BrainBroConnection.objects.for_project(project_id).first()
    return Memory(connection.url, connection.token) if connection else None


def save_connection(*, project_id, url, token=None):
    """Connect a project to BrainBro, or change its address.

    Without a token, keep the one it has."""
    url = clean_url(url)
    with transaction.atomic():
        project = Project.objects.select_for_update().get(id=project_id)
        connection = BrainBroConnection.objects.for_project(project.id).first()
        token = (token or "").strip() or (connection.token if connection else "")
        if not token:
            raise ValidationError({"token": "Enter a personal token of BrainBro."})
        if connection is None:
            connection = BrainBroConnection(project=project)
        connection.url = url
        connection.token = token
        connection.full_clean()
        connection.save()
    return connection


def delete_connection(*, project_id):
    BrainBroConnection.objects.for_project(project_id).delete()


def clean_url(url):
    """The address of the MCP server. Plain HTTP only on this computer, because the token travels
    with every request."""
    url = (url or "").strip()
    parts = urlsplit(url)
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        raise ValidationError(
            {"url": "Enter the address of BrainBro, such as https://host/api/mcp."}
        )
    if parts.scheme == "http" and not _is_local(parts.hostname):
        raise ValidationError({"url": "Use https, because the token travels with every request."})
    return url


def check_connection(url, token):
    """Ask BrainBro for its tools, as an agent would. Return the names of the tools, and of those
    that only read. Raise `BrainBroError` with what went wrong.

    It can take seconds: never call it inside a database transaction."""
    session = _McpSession(url, token)
    session.request(
        "initialize",
        {
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": {"name": "Agentango", "version": "0.1"},
        },
    )
    session.notify("notifications/initialized")
    tools = []
    cursor = None
    for _page in range(MAX_TOOL_PAGES):
        result = session.request("tools/list", {"cursor": cursor} if cursor else {})
        tools.extend(item for item in result.get("tools") or [] if isinstance(item, dict))
        cursor = result.get("nextCursor")
        if not cursor:
            break
    names = sorted(str(item.get("name")) for item in tools if item.get("name"))
    read_only = sorted(
        str(item["name"])
        for item in tools
        if item.get("name") and (item.get("annotations") or {}).get("readOnlyHint") is True
    )
    return {"tools": names, "readOnlyTools": read_only}


class _McpSession:
    """The few requests of MCP over Streamable HTTP that the check needs."""

    def __init__(self, url, token):
        self.url = url
        self.token = token
        self.session_id = None
        self.protocol_version = None
        self.next_id = 1

    def request(self, method, params):
        request_id = self.next_id
        self.next_id += 1
        message = {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params}
        response, content_type = self._post(message)
        answer = _answer(response, content_type, request_id)
        if "error" in answer:
            error = answer["error"] if isinstance(answer["error"], dict) else {}
            raise BrainBroError(
                f"BrainBro refused {method}: {error.get('message') or 'unknown error'}."
            )
        result = answer.get("result")
        if not isinstance(result, dict):
            raise BrainBroError(NOT_MCP)
        if method == "initialize":
            self.protocol_version = result.get("protocolVersion")
        return result

    def notify(self, method):
        self._post({"jsonrpc": "2.0", "method": method})

    def _post(self, message):
        headers = {
            "Authorization": f"Bearer {self.token}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "User-Agent": USER_AGENT,
        }
        if self.session_id:
            headers["Mcp-Session-Id"] = self.session_id
        if self.protocol_version:
            headers["MCP-Protocol-Version"] = self.protocol_version
        request = urllib.request.Request(
            self.url, data=json.dumps(message).encode(), headers=headers, method="POST"
        )
        try:
            with urllib.request.urlopen(request, timeout=CHECK_TIMEOUT_SECONDS) as response:
                self.session_id = response.headers.get("Mcp-Session-Id") or self.session_id
                return response.read().decode("utf-8", "replace"), response.headers.get(
                    "Content-Type", ""
                )
        except urllib.error.HTTPError as error:
            raise BrainBroError(_http_error(error.code)) from error
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            host = urlsplit(self.url).netloc
            raise BrainBroError(f"Could not reach BrainBro at {host}.") from error


def _http_error(status):
    if status == 401:
        return (
            "BrainBro did not accept the token. Create a personal token in BrainBro, "
            "under Settings, AI assistants."
        )
    if status == 403:
        # BrainBro answers 401 for a token it does not know, so this is often a proxy.
        return (
            "BrainBro or a proxy in front of it, such as Cloudflare, refused the request (403). "
            "Check that the token can use MCP and that the proxy allows /api/mcp."
        )
    if status in {404, 405}:
        return NOT_MCP
    return f"BrainBro answered with an error ({status}). Try again later."


def _answer(body, content_type, request_id):
    """The JSON-RPC answer to a request, from JSON or from a stream of server-sent events."""
    if "text/event-stream" in content_type:
        candidates = [
            line[len("data:") :].strip() for line in body.splitlines() if line.startswith("data:")
        ]
    else:
        candidates = [body]
    for candidate in candidates:
        try:
            message = json.loads(candidate)
        except ValueError:
            continue
        if isinstance(message, dict) and message.get("id") == request_id:
            return message
    raise BrainBroError(NOT_MCP)


def _is_local(host):
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False
