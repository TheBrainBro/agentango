"""BrainBro as the optional memory of the agents.

BrainBro serves its tools over MCP at `https://<host>/api/mcp`. Agentango connects one BrainBro
for every project, and each project chooses whether its agents use it and, optionally, the
collection where they read and write. The providers call BrainBro through Agentango
(`agents.mcp.brainbro_proxy`), which adds the token: they never see it. Only the tools that BrainBro
marks as read-only run without asking the user.

Agentango reaches BrainBro with a personal token, or with a sign-in with OAuth
(`services.brainbro_auth`)."""

import ipaddress
import json
import urllib.error
import urllib.request
from dataclasses import dataclass
from urllib.parse import urlsplit

from django.core.exceptions import ValidationError
from django.db import transaction

from agents.models import BrainBroAccount, BrainBroAuth, Project, ProjectMemory

SERVER_NAME = "brainbro"
# The providers read the token of their connection to Agentango from their environment, so it is
# not in their arguments.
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


class Unauthorized(BrainBroError):
    """BrainBro did not accept the token (401)."""


@dataclass(frozen=True)
class EndedSignIn:
    """A sign-in with OAuth that Agentango stopped using, for BrainBro to revoke."""

    refresh_token: str
    client_id: str
    revocation_endpoint: str


@dataclass(frozen=True)
class Memory:
    """That the agents of a project use BrainBro, and where their project keeps notes."""

    collection_id: str = ""
    collection_name: str = ""


def account():
    return BrainBroAccount.objects.first()


def save_account(*, url, token=None):
    """Connect BrainBro with a personal token, or change its address. Without a token, keep the
    personal token it has. Return the sign-in with OAuth that it replaced, if any."""
    url = clean_url(url)
    with transaction.atomic():
        current = BrainBroAccount.objects.select_for_update().first()
        kept = current.token if current and current.auth == BrainBroAuth.TOKEN else ""
        token = (token or "").strip() or kept
        if not token:
            raise ValidationError({"token": "Enter a personal token of BrainBro."})
        ended = _ended_sign_in(current)
        current = current or BrainBroAccount()
        current.url = url
        current.auth = BrainBroAuth.TOKEN
        current.token = token
        _forget_sign_in(current)
        current.full_clean()
        current.save()
    return ended


def save_signed_in_account(*, url, token, refresh_token, expires_at, client):
    """Connect BrainBro with what a sign-in with OAuth gave: `client` has the `client_id`,
    `token_endpoint` and `redirect_uri` that renew the token, and the `revocation_endpoint` that
    ends it. Return the sign-in with OAuth that it replaced, if any."""
    with transaction.atomic():
        current = BrainBroAccount.objects.select_for_update().first()
        ended = _ended_sign_in(current)
        current = current or BrainBroAccount()
        current.url = clean_url(url)
        current.auth = BrainBroAuth.OAUTH
        current.token = token
        current.refresh_token = refresh_token
        current.expires_at = expires_at
        current.client_id = client.client_id
        current.token_endpoint = client.token_endpoint
        current.redirect_uri = client.redirect_uri
        current.revocation_endpoint = client.revocation_endpoint
        current.signed_out = False
        current.full_clean()
        current.save()
    return ended


def _forget_sign_in(current):
    current.refresh_token = ""
    current.expires_at = None
    current.client_id = ""
    current.token_endpoint = ""
    current.redirect_uri = ""
    current.revocation_endpoint = ""
    current.signed_out = False


def _ended_sign_in(current):
    """The sign-in with OAuth of `current`, when BrainBro can still revoke it."""
    if (
        current is None
        or current.auth != BrainBroAuth.OAUTH
        or current.signed_out
        or not current.refresh_token
        or not current.revocation_endpoint
    ):
        return None
    return EndedSignIn(current.refresh_token, current.client_id, current.revocation_endpoint)


def delete_account():
    """Disconnect BrainBro. What each project chose stays, for when it is connected again. Return
    the sign-in with OAuth that it ended, if any."""
    with transaction.atomic():
        ended = _ended_sign_in(BrainBroAccount.objects.select_for_update().first())
        BrainBroAccount.objects.all().delete()
    return ended


def project_memory(project_id):
    """What the project chose. Without a choice, its agents use all of BrainBro."""
    return ProjectMemory.objects.for_project(project_id).first() or ProjectMemory(
        project_id=project_id
    )


def save_project_memory(*, project_id, enabled, collection_id="", collection_name=""):
    collection_id = (collection_id or "").strip()
    collection_name = (collection_name or "").strip()
    if enabled and collection_id and not collection_name:
        raise ValidationError({"collectionName": "Give the name of the collection."})
    with transaction.atomic():
        project = Project.objects.select_for_update().get(id=project_id)
        memory = ProjectMemory.objects.for_project(project.id).first() or ProjectMemory(
            project=project
        )
        memory.enabled = enabled
        memory.collection_id = collection_id if enabled else ""
        memory.collection_name = collection_name if enabled and collection_id else ""
        memory.full_clean()
        memory.save()
    return memory


def memory_for(project_id) -> Memory | None:
    """What the agents of the project get, or None when BrainBro is not connected, its sign-in
    ended, or the project does not use it."""
    connected = account()
    if connected is None or connected.signed_out:
        return None
    chosen = project_memory(project_id)
    if not chosen.enabled:
        return None
    return Memory(chosen.collection_id, chosen.collection_name)


def memory_instructions(memory):
    """What the agent is told about its collection, or None when it may use all of BrainBro.

    BrainBro does not limit a token per project, so this is the only thing that keeps the agent
    there. What it writes still waits for the user."""
    if memory is None or not memory.collection_id:
        return None
    return (
        f"The `{SERVER_NAME}` tools are the memory of this project, in BrainBro. Keep to the "
        f'collection "{memory.collection_name}" (collection_id {memory.collection_id}) and the '
        "collections inside it: pass that collection_id when you search, list or capture, and do "
        "not read or change notes outside it unless the user asks."
    )


def clean_url(url):
    """The address of the MCP server. Plain HTTP only on this computer, because the token travels
    with every request."""
    url = (url or "").strip()
    parts = urlsplit(url)
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        raise ValidationError(
            {"url": "Enter the address of BrainBro, such as https://host/api/mcp."}
        )
    if not is_safe(url):
        raise ValidationError({"url": "Use https, because the token travels with every request."})
    return url


def is_safe(url):
    """Whether secrets may travel to this address: https, or plain http on this computer."""
    parts = urlsplit(url)
    return parts.scheme == "https" or (parts.scheme == "http" and _is_local(parts.hostname or ""))


class _Redirects(urllib.request.HTTPRedirectHandler):
    """Follows a redirect only where secrets may go. urllib sends the headers of a request, the
    token included, to any address that a redirect names, and it would also follow one to plain
    http."""

    def __init__(self, same_origin):
        super().__init__()
        self.same_origin = same_origin

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if self.same_origin and _origin(newurl) != _origin(req.full_url):
            fp.close()
            raise BrainBroError(
                f"BrainBro redirected to another address, {urlsplit(newurl).netloc}, so it is not "
                "followed. Use the address of BrainBro itself in Settings, BrainBro memory."
            )
        if not is_safe(newurl):
            fp.close()
            raise BrainBroError(f"BrainBro redirected to an address without https: {newurl}")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_SAME_ORIGIN = urllib.request.build_opener(_Redirects(same_origin=True))
_SAFE = urllib.request.build_opener(_Redirects(same_origin=False))


def open_url(request, timeout, same_origin=True):
    """`urllib.request.urlopen` for BrainBro. With `same_origin`, for requests with the token, it
    follows redirects only within the same scheme, host and port; without it, to any https
    address. Otherwise it raises `BrainBroError`."""
    return (_SAME_ORIGIN if same_origin else _SAFE).open(request, timeout=timeout)


def _origin(url):
    parts = urlsplit(url)
    default = {"http": 80, "https": 443}.get(parts.scheme)
    return parts.scheme, (parts.hostname or "").lower(), parts.port or default


def check_connection(url, token):
    """Ask BrainBro for its tools, as an agent would. Return the names of the tools, and of those
    that only read. Raise `BrainBroError` with what went wrong.

    It can take seconds: never call it inside a database transaction."""
    session = _McpSession(url, token)
    session.open()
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


def list_collections(url, token):
    """The collections that the token reaches, each with its `id`, `name`, `kind` and `parent`, in
    the order of BrainBro. Raise `BrainBroError` with what went wrong.

    It can take seconds: never call it inside a database transaction."""
    session = _McpSession(url, token)
    session.open()
    result = session.request("tools/call", {"name": "list_collections", "arguments": {}})
    if result.get("isError"):
        raise BrainBroError(f"BrainBro could not list the collections: {_text(result)}")
    content = result.get("structuredContent")
    if not isinstance(content, dict):
        try:
            content = json.loads(_text(result))
        except ValueError as error:
            raise BrainBroError(
                "BrainBro answered the collections in a way Agentango does not understand."
            ) from error
    return [
        {
            "id": str(item["id"]),
            "name": str(item.get("name") or ""),
            "kind": str(item.get("kind") or ""),
            "parent": str(item["parent"]) if item.get("parent") else None,
        }
        for item in content.get("collections") or []
        if isinstance(item, dict) and item.get("id")
    ]


def _text(result):
    return "\n".join(
        str(block.get("text") or "")
        for block in result.get("content") or []
        if isinstance(block, dict) and block.get("type") == "text"
    )


class _McpSession:
    """The few requests of MCP over Streamable HTTP that Agentango needs."""

    def __init__(self, url, token):
        self.url = url
        self.token = token
        self.session_id = None
        self.protocol_version = None
        self.next_id = 1

    def open(self):
        self.request(
            "initialize",
            {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": "Agentango", "version": "0.1"},
            },
        )
        self.notify("notifications/initialized")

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
            with open_url(request, CHECK_TIMEOUT_SECONDS) as response:
                self.session_id = response.headers.get("Mcp-Session-Id") or self.session_id
                return response.read().decode("utf-8", "replace"), response.headers.get(
                    "Content-Type", ""
                )
        except urllib.error.HTTPError as error:
            if error.code == 401:
                raise Unauthorized(_http_error(error.code)) from error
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
