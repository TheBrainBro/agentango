import os
import uuid
from pathlib import Path
from subprocess import CompletedProcess
from unittest.mock import patch

from django.test import SimpleTestCase

from agents.runtime.availability import codex_availability
from agents.runtime.codex_app_server import CodexAppServerProvider
from agents.runtime.codex_cli import find_codex
from agents.runtime.registry import provider_catalog

IN_PATH = "/usr/local/bin/codex"
BUNDLED = "Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"
IN_APP = f"/{BUNDLED}"
IN_HOME_APP = f"/Users/some one/{BUNDLED}"


class CodexCliTests(SimpleTestCase):
    """Only finds what each test installs, never the real Codex of this computer."""

    def setUp(self):
        self.installed = {}
        for patcher in (
            patch(
                "agents.runtime.environment.shutil.which",
                lambda command, path=None: self.installed.get(command),
            ),
            patch.dict(os.environ, HOME="/Users/some one"),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def install(self, *executables):
        self.installed = {
            "codex" if executable == IN_PATH else executable: executable
            for executable in executables
        }

    def test_prefers_the_path_and_then_the_app(self):
        for executables, expected in (
            ([IN_PATH], IN_PATH),
            ([IN_APP], IN_APP),
            ([IN_HOME_APP], IN_HOME_APP),
            ([IN_HOME_APP, IN_APP], IN_APP),
            ([IN_HOME_APP, IN_APP, IN_PATH], IN_PATH),
            ([], None),
        ):
            with self.subTest(executables=executables):
                self.install(*executables)
                self.assertEqual(find_codex(), expected)

    def test_works_without_a_home_folder(self):
        with patch.dict(os.environ), patch("pwd.getpwuid", side_effect=KeyError):
            del os.environ["HOME"]
            for executables, expected in (([IN_PATH], IN_PATH), ([IN_APP], IN_APP), ([], None)):
                with self.subTest(executables=executables):
                    self.install(*executables)
                    self.assertEqual(find_codex(), expected)

    @patch("agents.runtime.availability.subprocess.run")
    def test_says_how_to_sign_in_with_a_command_that_exists(self, run):
        for executable, command in (
            (IN_PATH, "codex login"),
            (IN_APP, f"{IN_APP} login"),
            (IN_HOME_APP, f"'{IN_HOME_APP}' login"),
        ):
            with self.subTest(executable=executable):
                self.install(executable)
                run.side_effect = [
                    CompletedProcess([], 0, stdout="codex-cli 0.177.4\n", stderr=""),
                    CompletedProcess([], 1, stdout="", stderr="Not logged in\n"),
                ]
                availability = codex_availability()

                self.assertTrue(availability.available)
                self.assertFalse(availability.authenticated)
                self.assertEqual(availability.reason, f"Run `{command}` in your terminal.")

    @patch("agents.runtime.registry.codex_models")
    @patch("agents.runtime.availability.subprocess.run")
    def test_availability_models_and_sessions_use_the_same_one(self, run, models):
        run.return_value = CompletedProcess([], 0, stdout="codex-cli 0.177.4\n", stderr="")
        models.models.return_value = ["model"]
        for executable in (IN_PATH, IN_APP):
            with self.subTest(executable=executable):
                run.reset_mock()
                self.install(executable)
                _claude, codex = provider_catalog()
                provider = CodexAppServerProvider(
                    uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), str(Path(__file__).parent)
                )

                self.assertEqual(codex["configuration"], {"models": ["model"]})
                self.assertEqual({call.args[0][0] for call in run.call_args_list}, {executable})
                models.models.assert_called_with(executable, "codex-cli 0.177.4")
                self.assertEqual(provider.executable, executable)
