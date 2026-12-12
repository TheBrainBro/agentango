import json
import shutil
import subprocess
from dataclasses import asdict, dataclass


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


def provider_catalog() -> list[dict]:
    return [
        asdict(claude_code_availability()),
        asdict(
            ProviderAvailability(
                "codex",
                "Codex",
                False,
                False,
                None,
                "Codex integration is planned in issue #18.",
                {
                    "start": "unsupported",
                    "resume": "unsupported",
                    "send": "unsupported",
                    "cancel": "unsupported",
                    "approvals": "unsupported",
                    "messages": "unsupported",
                    "artifacts": "unsupported",
                    "usage": "unsupported",
                    "externalSessions": "unsupported",
                },
            )
        ),
    ]
