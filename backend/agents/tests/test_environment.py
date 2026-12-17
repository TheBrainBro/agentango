import json
import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.test import SimpleTestCase

from agents.runtime.environment import release_environment

BACKEND = Path(__file__).parents[2]
# Starts the backend application, and then a process like the ones of the agents.
START_AGENT = """
import subprocess, sys
import config.asgi
print_environment = "import json, os; print(json.dumps(dict(os.environ)))"
subprocess.run([sys.executable, "-c", print_environment], check=True)
"""


class AgentEnvironmentTests(SimpleTestCase):
    def agent_environment(self, **variables):
        result = subprocess.run(
            [sys.executable, "-c", START_AGENT],
            cwd=BACKEND,
            env={"HOME": os.environ.get("HOME", "/"), **variables},
            capture_output=True,
            check=True,
            text=True,
            timeout=60,
        )
        return json.loads(result.stdout)

    def test_an_agent_does_not_work_in_the_virtual_environment_of_agentango(self):
        environment = self.agent_environment(
            VIRTUAL_ENV="/code/agentango/.venv",
            VIRTUAL_ENV_PROMPT="agentango",
            PATH="/code/agentango/.venv/bin:/opt/tools/bin:/usr/bin",
        )

        self.assertNotIn("VIRTUAL_ENV", environment)
        self.assertNotIn("VIRTUAL_ENV_PROMPT", environment)
        self.assertEqual(environment["PATH"], "/opt/tools/bin:/usr/bin")

    def test_the_environment_that_runs_the_backend_leaves_the_path_without_being_active(self):
        with TemporaryDirectory() as folder:
            prefix = Path(folder, "checkout", ".venv")
            (prefix / "bin").mkdir(parents=True)
            # The same checkout, opened through a symbolic link.
            link = Path(folder, "link")
            link.symlink_to(prefix.parent)
            path = f"{prefix}/bin/:{link}/.venv/bin:.venv/bin:/usr/bin"
            with (
                patch.object(sys, "prefix", str(prefix)),
                patch.object(sys, "base_prefix", "/usr"),
                patch.dict(os.environ, {"PATH": path}, clear=True),
            ):
                release_environment()

                self.assertEqual(os.environ["PATH"], ".venv/bin:/usr/bin")

    def test_an_agent_does_not_receive_the_settings_or_the_make_options_of_agentango(self):
        environment = self.agent_environment(
            PATH="/usr/bin",
            AGENTANGO_ALLOWED_ORIGINS="http://localhost:5173",
            DJANGO_DEBUG="true",
            DJANGO_SECRET_KEY="agentango",
            MAKEFLAGS=" -j2 --jobserver-fds=3,4",
            MAKELEVEL="2",
            API_URL="kept",
        )

        self.assertNotIn("AGENTANGO_ALLOWED_ORIGINS", environment)
        self.assertNotIn("DJANGO_DEBUG", environment)
        self.assertNotIn("DJANGO_SECRET_KEY", environment)
        self.assertNotIn("DJANGO_SETTINGS_MODULE", environment)
        self.assertNotIn("MAKEFLAGS", environment)
        self.assertNotIn("MAKELEVEL", environment)
        self.assertEqual(environment["API_URL"], "kept")

    def test_an_agent_of_the_installed_app_does_not_receive_its_data_folder_or_port(self):
        """Otherwise `make dev`, run by an agent in a worktree of Agentango, would use the real
        data of the user."""
        with TemporaryDirectory() as data:
            environment = self.agent_environment(
                PATH="/usr/bin", AGENTANGO_DATA_DIR=data, AGENTANGO_PORT="8765"
            )

        self.assertNotIn("AGENTANGO_DATA_DIR", environment)
        self.assertNotIn("AGENTANGO_PORT", environment)
