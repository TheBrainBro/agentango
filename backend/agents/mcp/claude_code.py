"""The tools inside the backend, for the SDK of Claude Code. They need no token or address."""

from asgiref.sync import sync_to_async
from claude_agent_sdk import create_sdk_mcp_server, tool
from django.db import connection

from .connections import SERVER_NAME
from .tools import TOOLS, call_tool

TOOL_PREFIX = f"mcp__{SERVER_NAME}__"
TOOL_NAMES = [f"{TOOL_PREFIX}{name}" for name in TOOLS]


def tools_server(caller):
    return create_sdk_mcp_server(
        SERVER_NAME, tools=[_sdk_tool(caller, item) for item in TOOLS.values()]
    )


def _sdk_tool(caller, item):
    @tool(item.name, item.description, item.schema)
    async def run(arguments):
        # In a thread of its own, because Git can take a while and the others share one.
        call = sync_to_async(_call, thread_sensitive=False)
        text, failed = await call(caller, item.name, arguments)
        return {"content": [{"type": "text", "text": text}], "is_error": failed}

    return run


def _call(caller, name, arguments):
    try:
        return call_tool(caller, name, arguments)
    finally:
        connection.close()
