import json
import subprocess
from dataclasses import dataclass

from .codex_cli import NOT_INSTALLED, find_codex, login_command
from .environment import find_executable


@dataclass(frozen=True)
class ProviderAvailability:
    id: str
    name: str
    available: bool
    authenticated: bool
    version: str | None
    reason: str | None
    capabilities: dict[str, str]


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


def claude_code_availability() -> ProviderAvailability:
    executable = find_executable("claude")
    if not executable:
        return ProviderAvailability(
            "claude-code",
            "Claude Code",
            False,
            False,
            None,
            "Claude Code is not installed.",
            CLAUDE_CAPABILITIES,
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
        )


def codex_availability() -> ProviderAvailability:
    executable = find_codex()
    if not executable:
        return ProviderAvailability(
            "codex",
            "Codex",
            False,
            False,
            None,
            NOT_INSTALLED,
            CODEX_CAPABILITIES,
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
            None if authenticated else f"Run `{login_command(executable)}` in your terminal.",
            CODEX_CAPABILITIES,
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
        )
