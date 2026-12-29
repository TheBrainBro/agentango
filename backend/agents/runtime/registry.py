"""The providers that can run agents, and what Agentango asks each one before it does.

An adapter registers itself with `register_provider`. See docs/adapters.md."""

import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass

from .availability import ProviderAvailability, claude_code_availability, codex_availability
from .base import SessionProvider
from .claude_code import ClaudeCodeProvider
from .codex_app_server import CodexAppServerProvider
from .codex_cli import find_codex
from .environment import find_executable
from .model_catalog import claude_models, codex_models


def no_models(_availability: ProviderAvailability) -> list[dict]:
    return []


@dataclass(frozen=True)
class ProviderAdapter:
    """One provider. `name` is what an agent stores as its provider, such as "Claude Code"."""

    name: str
    # Runs one conversation. Agentango creates one for each session.
    session_provider: type[SessionProvider]
    # Whether it is installed and signed in. It can take a few seconds, and it never raises.
    availability: Callable[[], ProviderAvailability]
    # The models the user can choose, asked only when the provider can be used.
    models: Callable[[ProviderAvailability], list[dict]] = no_models

    @property
    def key(self):
        return self.name.lower()


_providers: dict[str, ProviderAdapter] = {}
_lock = threading.Lock()


def register_provider(adapter: ProviderAdapter):
    """Add a provider, or replace the one with the same name."""
    if not adapter.name.strip():
        raise ValueError("A provider needs a name.")
    if not issubclass(adapter.session_provider, SessionProvider):
        raise TypeError("A provider runs its sessions with a subclass of SessionProvider.")
    with _lock:
        _providers[adapter.key] = adapter


def unregister_provider(name: str):
    with _lock:
        _providers.pop(name.lower(), None)


def provider_adapter(name: str) -> ProviderAdapter | None:
    with _lock:
        return _providers.get(name.lower())


def provider_adapters() -> list[ProviderAdapter]:
    """In the order in which they were registered."""
    with _lock:
        return list(_providers.values())


def provider_catalog() -> list[dict]:
    """Every provider with its models. Asking the providers takes a moment, so ask them at once."""
    adapters = provider_adapters()
    if not adapters:
        return []
    with ThreadPoolExecutor(max_workers=len(adapters)) as pool:
        return list(pool.map(_catalog_entry, adapters))


def _catalog_entry(adapter):
    availability = adapter.availability()
    usable = availability.available and availability.authenticated
    models = adapter.models(availability) if usable else []
    return {**asdict(availability), "configuration": {"models": models}}


def _claude_code_models(availability):
    executable = find_executable("claude")
    return claude_models.models(executable, availability.version) if executable else []


def _codex_models(availability):
    executable = find_codex()
    return codex_models.models(executable, availability.version) if executable else []


register_provider(
    ProviderAdapter(
        "Claude Code", ClaudeCodeProvider, claude_code_availability, _claude_code_models
    )
)
register_provider(
    ProviderAdapter("Codex", CodexAppServerProvider, codex_availability, _codex_models)
)
