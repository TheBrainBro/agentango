"""BrainBro for the providers, through Agentango.

Claude Code and Codex call this address with the token of their connection to Agentango, and each
request goes on to the MCP server of BrainBro with the token of BrainBro. So the providers never
hold that token, a token of OAuth is renewed while their conversations go on, and disconnecting
BrainBro, or turning it off for a project, stops it in the conversations that are open.

Requests and answers pass as they are, MCP sessions included. The stream that a client may open
with GET is not offered: MCP clients go on without it."""

import json
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from asgiref.sync import sync_to_async
from django.http import HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt

from agents.services.brainbro import (
    USER_AGENT,
    BrainBroError,
    Unauthorized,
    memory_for,
    open_url,
)
from agents.services.brainbro_auth import call_with_credentials, credentials

from .connections import connections

# A tool of BrainBro may import a file or a page.
FORWARD_TIMEOUT_SECONDS = 120
FORWARDED_HEADERS = ("Content-Type", "Accept", "Mcp-Session-Id", "MCP-Protocol-Version")
RETURNED_HEADERS = ("Mcp-Session-Id",)
SERVER_ERROR = -32000
NOT_USED = "This project does not use BrainBro. Turn it on in Edit project, Memory."


# A token replaces the CSRF check: browsers do not have it, and their requests are rejected.
@csrf_exempt
async def brainbro_mcp_view(request):
    if "Origin" in request.headers:
        return HttpResponse(status=403)
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    caller = connections.caller(token) if scheme.lower() == "bearer" else None
    if caller is None:
        return HttpResponse(status=401)
    if request.method not in {"POST", "DELETE"}:
        return HttpResponse(status=405, headers={"Allow": "POST, DELETE"})
    headers = {name: request.headers[name] for name in FORWARDED_HEADERS if name in request.headers}
    try:
        status, answer_headers, body = await sync_to_async(forward, thread_sensitive=False)(
            caller.project_id, request.method, request.body, headers
        )
    except BrainBroError as error:
        return _failure(request.body, str(error))
    response = HttpResponse(body, status=status, content_type=answer_headers.get("Content-Type"))
    for name in RETURNED_HEADERS:
        if answer_headers.get(name):
            response[name] = answer_headers[name]
    return response


def forward(project_id, method, body, headers):
    """Send the request to BrainBro for the project. Return the status, headers and body of the
    answer, or raise `BrainBroError` with why BrainBro cannot be used.

    It can take a while: never call it inside a database transaction."""
    # First, because it says when BrainBro is not connected or its sign-in ended.
    credentials()
    if memory_for(project_id) is None:
        raise BrainBroError(NOT_USED)
    return call_with_credentials(lambda url, token: _send(url, token, method, body, headers))


def _send(url, token, method, body, headers):
    request = urllib.request.Request(
        url,
        data=body if method == "POST" else None,
        headers={**headers, "Authorization": f"Bearer {token}", "User-Agent": USER_AGENT},
        method=method,
    )
    try:
        with open_url(request, FORWARD_TIMEOUT_SECONDS) as response:
            return response.status, response.headers, response.read()
    except urllib.error.HTTPError as error:
        if error.code == 401:
            raise Unauthorized(
                "BrainBro did not accept the token. Check it in Settings, BrainBro memory."
            ) from error
        return error.code, error.headers, error.read()
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        raise BrainBroError(f"Could not reach BrainBro at {urlsplit(url).netloc}.") from error


def _failure(body, message):
    """The reason as a JSON-RPC error, so the provider shows it. Without a request to answer, an
    HTTP error."""
    try:
        request = json.loads(body or b"null")
    except ValueError:
        request = None
    if not isinstance(request, dict) or "id" not in request:
        return HttpResponse(message, status=502, content_type="text/plain")
    error = {"code": SERVER_ERROR, "message": message}
    return JsonResponse({"jsonrpc": "2.0", "id": request["id"], "error": error})
