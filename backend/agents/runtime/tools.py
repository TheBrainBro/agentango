"""How a provider's tool calls and their results are described in events, the same way for every
provider."""

# The timeline only needs enough of a command to recognize it. An approval always shows all of it.
MAX_ACTIVITY_DETAIL = 2000
# What a command prints has no limit, and the interface loads many results at once.
MAX_OUTPUT = 4000
# Their result is the content of files, which are still in the folder of the agent.
FILE_KINDS = {"read", "edit"}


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


def tool_result(kind, status, output=""):
    """`status` is one of completed, failed or rejected."""
    if kind in FILE_KINDS and status == "completed":
        output = ""
    return {"status": status, **cut_output(output)}


def cut_output(text):
    """Keep the beginning and the end, where a command says what it does and how it ended."""
    text = str(text or "").replace("\x00", "").strip()
    if len(text) <= MAX_OUTPUT:
        return {"output": text, "truncated": False}
    half = MAX_OUTPUT // 2
    return {"output": f"{text[:half]}\n…\n{text[-half:]}", "truncated": True}


def content_text(content):
    """The text of a result in the format of MCP, which Claude Code also uses."""
    if not isinstance(content, list):
        return str(content or "")
    return "\n".join(
        str(block.get("text") or "")
        if block.get("type") == "text"
        else f"[{block.get('type') or 'content'}]"
        for block in content
        if isinstance(block, dict)
    )
