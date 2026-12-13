"""The models of each installed provider, from the provider itself.

Both lists come from starting the provider without sending any message, so they cost no usage."""

import asyncio
import json
import logging
import subprocess
import tempfile
import threading
import time

from claude_agent_sdk import ClaudeAgentOptions, ClaudeSDKClient

logger = logging.getLogger(__name__)

CATALOG_TIMEOUT_SECONDS = 15
# The list depends on the account too, and that changes without a new version.
CATALOG_TTL_SECONDS = 60 * 60

APPROVAL_MODES = ["ask", "auto_review"]


def model(id, name, *, description="", efforts=(), approval_modes=APPROVAL_MODES, older=False):
    return {
        "id": id,
        "name": name,
        "description": description,
        "reasoningEfforts": list(efforts),
        "approvalModes": list(approval_modes),
        "older": older,
    }


def effort(id, description=""):
    return {"id": id, "description": description}


# When a provider does not give its list. These aliases always exist in Claude Code.
CLAUDE_FALLBACK = [
    model("", "Default", efforts=map(effort, ("low", "medium", "high"))),
    model("opus", "Opus (latest)", efforts=map(effort, ("low", "medium", "high"))),
    model("sonnet", "Sonnet (latest)", efforts=map(effort, ("low", "medium", "high"))),
    model("haiku", "Haiku (latest)", approval_modes=["ask"]),
]
CODEX_FALLBACK = [model("", "Default", efforts=map(effort, ("low", "medium", "high")))]


class ModelCatalog:
    """Remembers a list while the provider has the same version."""

    def __init__(self, load, fallback):
        self._load = load
        self._fallback = fallback
        self._lock = threading.Lock()
        self._cached = None

    def models(self, executable, version):
        with self._lock:
            now = time.monotonic()
            if self._cached:
                key, expires_at, models = self._cached
                if key == (executable, version) and now < expires_at:
                    return models
            try:
                models = self._load(executable)
            except Exception:
                logger.warning("Could not read the models of %s", executable, exc_info=True)
                return self._fallback
            self._cached = ((executable, version), now + CATALOG_TTL_SECONDS, models)
            return models


def load_claude_models(_executable):
    # Sessions run the CLI that comes with the SDK, so its models are the ones that count.
    return parse_claude_models(asyncio.run(_claude_server_info())["models"])


async def _claude_server_info():
    # Outside any project, and only with the settings of the user, which can choose the default.
    options = ClaudeAgentOptions(cwd=tempfile.gettempdir(), setting_sources=["user"])
    async with asyncio.timeout(CATALOG_TIMEOUT_SECONDS):
        async with ClaudeSDKClient(options=options) as client:
            return await client.get_server_info()


def parse_claude_models(items):
    models = []
    for item in items:
        is_default = item["value"] == "default"
        name = item["displayName"]
        if is_default:
            # Its own name only says that it is the default, not which model it is now.
            same = (
                other["displayName"]
                for other in items
                if other is not item and other["resolvedModel"] == item["resolvedModel"]
            )
            name = f"Default ({next(same, item['resolvedModel'])})"
        models.append(
            model(
                "" if is_default else item["value"],
                name,
                description="" if is_default else item.get("description", ""),
                efforts=map(effort, item.get("supportedEffortLevels", [])),
                approval_modes=APPROVAL_MODES if item.get("supportsAutoMode") else ["ask"],
                older=item.get("overflow", False),
            )
        )
    return models


def load_codex_models(executable):
    process = subprocess.Popen(
        [executable, "app-server", "--stdio"],
        cwd=tempfile.gettempdir(),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
    )
    # Reading has no timeout of its own, and it ends when the process does.
    timer = threading.Timer(CATALOG_TIMEOUT_SECONDS, process.kill)
    timer.start()
    try:
        client = {"name": "Agentango", "title": "Agentango", "version": "0.1"}
        _codex_request(process, 1, "initialize", {"clientInfo": client, "capabilities": None})
        _codex_write(process, {"method": "initialized"})
        items = _codex_request(process, 2, "model/list", {})["data"]
        cwd = tempfile.gettempdir()
        config = _codex_request(process, 3, "config/read", {"cwd": cwd, "includeLayers": False})
        return parse_codex_models(items, config["config"].get("model"))
    finally:
        timer.cancel()
        process.kill()
        process.communicate()


def _codex_write(process, message):
    process.stdin.write(json.dumps(message) + "\n")
    process.stdin.flush()


def _codex_request(process, request_id, method, params):
    _codex_write(process, {"id": request_id, "method": method, "params": params})
    for line in process.stdout:
        message = json.loads(line)
        if message.get("id") == request_id and "method" not in message:
            if "error" in message:
                raise RuntimeError(f"Codex rejected {method}: {message['error']}")
            return message["result"]
    raise RuntimeError(f"Codex closed before answering {method}.")


def parse_codex_models(items, configured=None):
    """`configured` is the model that the user chose in the settings of Codex."""
    models = [
        model(
            item["model"],
            item["displayName"],
            description=item.get("description") or "",
            efforts=[
                effort(option["reasoningEffort"], option.get("description") or "")
                for option in item.get("supportedReasoningEfforts", [])
            ],
        )
        for item in items
        if not item.get("hidden")
    ]
    recommended = next((item["model"] for item in items if item.get("isDefault")), None)
    current = next((item for item in models if item["id"] == (configured or recommended)), None)
    if current:
        default = {**current, "id": "", "name": f"Default ({current['name']})", "description": ""}
    else:
        # A model that Codex no longer lists. Its efforts are unknown, so only offer the common.
        name = f"Default ({configured})" if configured else "Default"
        default = {**CODEX_FALLBACK[0], "name": name}
    return [default, *models]


claude_models = ModelCatalog(load_claude_models, CLAUDE_FALLBACK)
codex_models = ModelCatalog(load_codex_models, CODEX_FALLBACK)
