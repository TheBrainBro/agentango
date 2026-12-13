"""How a provider's tool calls are described in events, the same way for every provider."""

# The timeline only needs enough of a command to recognize it. An approval always shows all of it.
MAX_ACTIVITY_DETAIL = 2000


def tool_call(kind, *, name="", detail="", description=""):
    """`kind` is one of command, read, edit, search, web, agent, reasoning or tool."""
    return {
        "kind": kind,
        "name": str(name or ""),
        "detail": str(detail or ""),
        "description": str(description or ""),
    }


def for_activity(tool):
    return {**tool, "detail": tool["detail"][:MAX_ACTIVITY_DETAIL]}
