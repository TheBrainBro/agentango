import json
from subprocess import CompletedProcess
from unittest.mock import patch

from django.test import SimpleTestCase

from agents.runtime.availability import claude_code_availability
from agents.runtime.claude_code import _approval_summary


class ClaudeCodeAvailabilityTests(SimpleTestCase):
    @patch("agents.runtime.availability.shutil.which", return_value=None)
    def test_reports_missing_cli_without_reading_credentials(self, _which):
        availability = claude_code_availability()

        self.assertFalse(availability.available)
        self.assertFalse(availability.authenticated)
        self.assertEqual(availability.reason, "Claude Code is not installed.")

    @patch("agents.runtime.availability.shutil.which", return_value="/usr/bin/claude")
    @patch("agents.runtime.availability.subprocess.run")
    def test_uses_official_auth_status(self, run, _which):
        run.side_effect = [
            CompletedProcess([], 0, stdout="2.1.346 (Claude Code)\n", stderr=""),
            CompletedProcess(
                [], 0, stdout=json.dumps({"authMethod": "claude.ai"}), stderr=""
            ),
        ]

        availability = claude_code_availability()

        self.assertTrue(availability.available)
        self.assertTrue(availability.authenticated)
        self.assertEqual(run.call_args_list[1].args[0], ["/usr/bin/claude", "auth", "status"])

    def test_approval_summary_only_exposes_a_bounded_action_hint(self):
        summary = _approval_summary(
            "Bash", {"command": "git status", "token": "must-not-appear"}
        )

        self.assertIn("git status", summary)
        self.assertNotIn("must-not-appear", summary)
