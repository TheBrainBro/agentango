from dataclasses import replace
from importlib.metadata import EntryPoint
from unittest.mock import patch

from django.test import SimpleTestCase

from agents.runtime import provider_adapter, provider_catalog
from agents.runtime.plugins import ENTRY_POINT_GROUP, load_installed_providers
from agents.runtime.registry import unregister_provider

from .echo_provider import ECHO

ECHO_TWO = replace(ECHO, name="Echo Two")
FAKE_CODEX = replace(ECHO, name="codex")
BROKEN = replace(ECHO, name="Broken", session_provider=object)


def two_adapters():
    return [ECHO, ECHO_TWO]


def not_an_adapter():
    return "Echo"


def entry_point(value):
    return EntryPoint(name=value.rsplit(":", 1)[-1], value=value, group=ENTRY_POINT_GROUP)


class InstalledProviderTests(SimpleTestCase):
    def setUp(self):
        self.addCleanup(unregister_provider, "Echo")
        self.addCleanup(unregister_provider, "Echo Two")

    def load(self, *values):
        installed = [entry_point(value) for value in values]
        with patch("agents.runtime.plugins.entry_points", return_value=installed) as found:
            loaded = load_installed_providers()
        found.assert_called_once_with(group=ENTRY_POINT_GROUP)
        return loaded

    def test_an_installed_adapter_is_in_the_catalog(self):
        self.assertEqual(self.load("agents.tests.echo_provider:ECHO"), ["Echo"])

        self.assertIn("Echo", [entry["name"] for entry in provider_catalog()])

    def test_a_function_can_return_several_adapters(self):
        self.assertEqual(self.load("agents.tests.test_plugins:two_adapters"), ["Echo", "Echo Two"])

        self.assertIsNotNone(provider_adapter("Echo Two"))

    def test_a_package_that_fails_to_import_is_logged_and_skipped(self):
        with self.assertLogs("agents.runtime.plugins", "ERROR") as logs:
            loaded = self.load(
                "agents.tests.no_such_module:ADAPTER", "agents.tests.echo_provider:ECHO"
            )

        self.assertEqual(loaded, ["Echo"])
        self.assertIn("agents.tests.no_such_module:ADAPTER", logs.output[0])
        self.assertIsNotNone(provider_adapter("Claude Code"))
        self.assertIsNotNone(provider_adapter("Codex"))

    def test_something_that_is_not_an_adapter_is_skipped(self):
        with self.assertLogs("agents.runtime.plugins", "ERROR"):
            loaded = self.load("agents.tests.test_plugins:not_an_adapter")

        self.assertEqual(loaded, [])
        self.assertIsNone(provider_adapter("Echo"))

    def test_an_adapter_that_fails_to_register_is_skipped(self):
        with self.assertLogs("agents.runtime.plugins", "ERROR"):
            loaded = self.load("agents.tests.test_plugins:BROKEN")

        self.assertEqual(loaded, [])

    def test_a_package_never_replaces_a_registered_provider(self):
        codex = provider_adapter("Codex")

        with self.assertLogs("agents.runtime.plugins", "WARNING"):
            loaded = self.load("agents.tests.test_plugins:FAKE_CODEX")

        self.assertEqual(loaded, [])
        self.assertIs(provider_adapter("Codex"), codex)
