"""Provider adapters shipped as Python packages. See docs/adapters.md."""

import logging
from importlib.metadata import entry_points

from .registry import ProviderAdapter, provider_adapter, register_provider

logger = logging.getLogger(__name__)

ENTRY_POINT_GROUP = "agentango.providers"


def load_installed_providers() -> list[str]:
    """Register the adapters of the installed packages, and return their names.

    An entry point names a `ProviderAdapter`, or a function without arguments that returns one or a
    list of them. One that fails is logged and skipped. One never replaces a provider that is
    already registered, so a package cannot take the place of Claude Code or Codex."""
    loaded = []
    for entry_point in entry_points(group=ENTRY_POINT_GROUP):
        try:
            adapters = _adapters(entry_point.load())
        except Exception:
            logger.exception("The provider package %r could not be loaded.", entry_point.value)
            continue
        for adapter in adapters:
            if provider_adapter(adapter.name) is not None:
                logger.warning(
                    "The provider package %r was skipped: a provider named %r already exists.",
                    entry_point.value,
                    adapter.name,
                )
                continue
            try:
                register_provider(adapter)
            except Exception:
                logger.exception(
                    "The provider package %r could not register %r.",
                    entry_point.value,
                    adapter.name,
                )
                continue
            loaded.append(adapter.name)
    return loaded


def _adapters(target) -> list[ProviderAdapter]:
    if callable(target) and not isinstance(target, ProviderAdapter):
        target = target()
    adapters = list(target) if isinstance(target, list | tuple) else [target]
    for adapter in adapters:
        if not isinstance(adapter, ProviderAdapter):
            raise TypeError(f"Expected a ProviderAdapter, got {type(adapter).__name__}.")
    return adapters
