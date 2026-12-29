import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from django.test import SimpleTestCase

from agents.runtime.availability import ProviderAvailability
from agents.runtime.model_catalog import (
    ModelCatalog,
    load_codex_models,
    parse_claude_models,
    parse_codex_models,
)
from agents.runtime.registry import provider_catalog

from .factories import replaced_provider

OPUS = {
    "value": "opus",
    "resolvedModel": "claude-opus-5-5",
    "displayName": "Opus 5.5",
    "description": "For complex work",
    "supportedEffortLevels": ["low", "high"],
    "supportsAutoMode": True,
}
DEFAULT = {**OPUS, "value": "default", "displayName": "Default (recommended)"}
OLD_HAIKU = {
    "value": "claude-haiku-4-5",
    "resolvedModel": "claude-haiku-4-5",
    "displayName": "Haiku 4.5",
    "overflow": True,
}


class ClaudeModelTests(SimpleTestCase):
    def test_says_which_model_is_the_default(self):
        default, opus, _ = parse_claude_models([DEFAULT, OPUS, OLD_HAIKU])

        self.assertEqual((default["id"], default["name"]), ("", "Default (Opus 5.5)"))
        self.assertEqual((opus["id"], opus["name"]), ("opus", "Opus 5.5"))
        self.assertEqual([effort["id"] for effort in opus["reasoningEfforts"]], ["low", "high"])

    def test_only_offers_what_each_model_supports(self):
        haiku = parse_claude_models([OLD_HAIKU])[0]

        self.assertEqual(haiku["reasoningEfforts"], [])
        self.assertEqual(haiku["approvalModes"], ["ask"])
        self.assertTrue(haiku["older"])


class CodexModelTests(SimpleTestCase):
    def test_reads_the_models_from_the_app_server(self):
        server = Path(__file__).with_name("mock_codex_app_server.py")
        with TemporaryDirectory() as folder:
            executable = Path(folder) / "codex"
            executable.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{server}"\n')
            executable.chmod(0o755)

            models = load_codex_models(str(executable))

        self.assertEqual(
            [(model["id"], model["name"]) for model in models],
            [("", "Default (Recommended)"), ("other", "Other"), ("recommended", "Recommended")],
        )
        self.assertEqual(
            models[0]["reasoningEfforts"], [{"id": "medium", "description": "Balanced"}]
        )

    def test_the_default_is_the_one_in_the_settings_even_when_it_is_not_listed(self):
        items = [
            {"model": "new", "displayName": "New", "isDefault": True},
            {"model": "secret", "displayName": "Secret", "hidden": True},
        ]

        models = parse_codex_models(items, "retired")

        self.assertEqual([model["name"] for model in models], ["Default (retired)", "New"])


class ModelCatalogTests(SimpleTestCase):
    def test_asks_again_only_for_another_version(self):
        load = Mock(return_value=["model"])
        catalog = ModelCatalog(load, ["fallback"])

        catalog.models("/bin/claude", "1")
        self.assertEqual(catalog.models("/bin/claude", "1"), ["model"])
        load.assert_called_once()
        catalog.models("/bin/claude", "2")
        self.assertEqual(load.call_count, 2)

    def test_a_failure_gives_the_fallback_and_is_not_remembered(self):
        catalog = ModelCatalog(Mock(side_effect=[OSError("No CLI"), ["model"]]), ["fallback"])

        with self.assertLogs("agents.runtime.model_catalog", "WARNING"):
            self.assertEqual(catalog.models("/bin/claude", "1"), ["fallback"])
        self.assertEqual(catalog.models("/bin/claude", "1"), ["model"])

    @patch("agents.runtime.registry.codex_models")
    @patch("agents.runtime.registry.claude_models")
    @patch("agents.runtime.registry.find_executable", return_value="/bin/provider")
    def test_does_not_ask_a_provider_that_cannot_be_used(self, _which, claude, codex):
        def availability(name, authenticated):
            return lambda: ProviderAvailability(name, name, True, authenticated, "1", None, {})

        claude.models.return_value = ["model"]
        with (
            replaced_provider("Claude Code", availability=availability("a", True)),
            replaced_provider("Codex", availability=availability("b", False)),
        ):
            first, second = provider_catalog()

        self.assertEqual(first["configuration"], {"models": ["model"]})
        self.assertEqual(second["configuration"], {"models": []})
        codex.models.assert_not_called()
