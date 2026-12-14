"""The tools over HTTP, for the providers that run in a process of their own.

It is the part of MCP (Streamable HTTP, without sessions) that a client needs to call tools."""

import json

from django.http import HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt

from .connections import SERVER_NAME, connections
from .tools import TOOLS, call_tool

PROTOCOL_VERSION = "2025-06-18"

PARSE_ERROR = -32700
INVALID_REQUEST = -32600
METHOD_NOT_FOUND = -32601


# A token replaces the CSRF check: browsers do not have it, and their requests are rejected.
@csrf_exempt
def mcp_view(request):
    if "Origin" in request.headers:
        return HttpResponse(status=403)
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    caller = connections.caller(token) if scheme.lower() == "bearer" else None
    if caller is None:
        return HttpResponse(status=401)
    if request.method != "POST":
        # There is nothing to stream and no session to end.
        return HttpResponse(status=405, headers={"Allow": "POST"})
    try:
        message = json.loads(request.body)
    except ValueError:
        return _error(None, PARSE_ERROR, "Invalid JSON.")
    if not isinstance(message, dict) or not isinstance(message.get("method"), str):
        return _error(None, INVALID_REQUEST, "Invalid request.")
    if "id" not in message:
        return HttpResponse(status=202)
    params = message.get("params", {})
    if not isinstance(params, dict):
        return _error(message["id"], INVALID_REQUEST, "Invalid request.")
    result = _answer(caller, message["method"], params)
    if result is None:
        return _error(message["id"], METHOD_NOT_FOUND, "Method not found.")
    return JsonResponse({"jsonrpc": "2.0", "id": message["id"], "result": result})


def _answer(caller, method, params):
    if method == "initialize":
        return {
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {"tools": {}},
            "serverInfo": {"name": SERVER_NAME, "version": "1"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        tools = TOOLS.values()
        return {
            "tools": [
                {"name": tool.name, "description": tool.description, "inputSchema": tool.schema}
                for tool in tools
            ]
        }
    if method == "tools/call":
        text, failed = call_tool(caller, params.get("name"), params.get("arguments") or {})
        return {"content": [{"type": "text", "text": text}], "isError": failed}
    return None


def _error(request_id, code, message):
    return JsonResponse(
        {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}}
    )
