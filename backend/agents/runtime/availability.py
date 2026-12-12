import json
import shutil
import subprocess
from dataclasses import asdict, dataclass, field


@dataclass(frozen=True)
class ProviderAvailability:
    id: str
    name: str
    available: bool
    authenticated: bool
    version: str | None
    reason: str | None
    capabilities: dict[str, str]
    configuration: dict = field(default_factory=dict)


CLAUDE_CAPABILITIES = {
    "start": "supported",
    "resume": "supported",
    "send": "supported",
    "cancel": "supported",
    "approvals": "supported",
    "messages": "supported",
    "artifacts": "unsupported",
    "usage": "supported",
    "externalSessions": "unsupported",
}

CLAUDE_CONFIGURATION = {
    "models": [
        {"id": "", "name": "Provider default"},
        {"id": "sonnet", "name": "Sonnet"},
        {"id": "opus", "name": "Opus"},
        {"id": "haiku", "name": "Haiku"},
    ],
    "reasoningEfforts": ["", "low", "medium", "high", "max"],
    "approvalModes": ["ask", "auto_review"],
}

CODEX_CAPABILITIES = {
    "start": "supported",
    "resume": "supported",
    "send": "supported",
    "cancel": "supported",
    "approvals": "supported",
    "messages": "supported",
    "artifacts": "unsupported",
    "usage": "supported",
    "externalSessions": "unsupported",
}

CODEX_CONFIGURATION = {
    "models": [
        {"id": "", "name": "Provider default"},
        {"id": "gpt-6.3-astra", "name": "GPT-6.3-Astra"},
        {"id": "gpt-6.2-astra", "name": "GPT-6.2-Astra"},
        {"id": "gpt-6.2-sol", "name": "GPT-6.2-Sol"},
    ],
    "reasoningEfforts": ["", "low", "medium", "high", "xhigh", "max"],
    "approvalModes": ["ask", "auto_review"],
}


def claude_code_availability() -> ProviderAvailability:
    executable = shutil.which("claude")
    if not executable:
        return ProviderAvailability(
            "claude-code",
            "Claude Code",
            False,
            False,
            None,
            "Claude Code is not installed.",
            CLAUDE_CAPABILITIES,
            CLAUDE_CONFIGURATION,
        )
    try:
        version = subprocess.run(
            [executable, "--version"], capture_output=True, check=True, text=True, timeout=5
        ).stdout.strip()
        auth = subprocess.run(
            [executable, "auth", "status"], capture_output=True, text=True, timeout=5
        )
        authenticated = auth.returncode == 0
        if auth.stdout:
            payload = json.loads(auth.stdout)
            authenticated = authenticated and payload.get("authMethod") not in {None, "none"}
        return ProviderAvailability(
            "claude-code",
            "Claude Code",
            True,
            authenticated,
            version or None,
            None if authenticated else "Run `claude auth login` in your terminal.",
            CLAUDE_CAPABILITIES,
            CLAUDE_CONFIGURATION,
        )
    except (json.JSONDecodeError, OSError, subprocess.SubprocessError):
        return ProviderAvailability(
            "claude-code",
            "Claude Code",
            True,
            False,
            None,
            "Claude Code availability could not be verified.",
            CLAUDE_CAPABILITIES,
            CLAUDE_CONFIGURATION,
        )


def codex_availability() -> ProviderAvailability:
    executable = shutil.which("codex")
    if not executable:
        return ProviderAvailability(
            "codex",
            "Codex",
            False,
            False,
            None,
            "Codex is not installed.",
            CODEX_CAPABILITIES,
            CODEX_CONFIGURATION,
        )
    try:
        version = subprocess.run(
            [executable, "--version"], capture_output=True, check=True, text=True, timeout=5
        ).stdout.strip()
        auth = subprocess.run(
            [executable, "login", "status"], capture_output=True, text=True, timeout=5
        )
        authenticated = auth.returncode == 0
        return ProviderAvailability(
            "codex",
            "Codex",
            True,
            authenticated,
            version or None,
            None if authenticated else "Run `codex login` in your terminal.",
            CODEX_CAPABILITIES,
            CODEX_CONFIGURATION,
        )
    except (OSError, subprocess.SubprocessError):
        return ProviderAvailability(
            "codex",
            "Codex",
            True,
            False,
            None,
            "Codex availability could not be verified.",
            CODEX_CAPABILITIES,
            CODEX_CONFIGURATION,
        )


def provider_catalog() -> list[dict]:
    return [
        asdict(claude_code_availability()),
        asdict(codex_availability()),
    ]
