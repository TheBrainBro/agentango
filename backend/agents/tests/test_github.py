"""GitHub through a fake `gh` command, and the changes of an agent in temporary Git repositories."""

import json
import os
import sys
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.core.exceptions import ValidationError
from django.db import connection
from django.test import Client, TestCase, TransactionTestCase

from agents.mcp.connections import Caller
from agents.mcp.tools import call_tool
from agents.models import Agent, Event, Project, PullRequestStatus, Repository, TaskClaim
from agents.services import github
from agents.services.agent_lifecycle import delete_agent
from agents.services.changes import agent_changes, agent_file_diff
from agents.services.github import GitHubRepository, find_repository, parse_remote
from agents.services.github_sync import agent_github, reserve_issue

from .test_workspace import GIT_SETTINGS, commit, git, write

FAKE_GH = """#!{python}
import json, os, sys
path = sys.argv[-1]
with open(os.environ["FAKE_GH_LOG"], "a") as log:
    log.write(path + "\\n")
with open(os.environ["FAKE_GH"]) as source:
    responses = json.load(source)
answer = responses.get(path, responses.get(path.split("?")[0]))
if answer is None:
    sys.stderr.write("gh: Not Found (HTTP 404)\\n")
    sys.exit(1)
if "error" in answer:
    sys.stderr.write(answer["error"] + "\\n")
    sys.exit(answer.get("code", 1))
print(json.dumps(answer["json"]))
"""

REPO = "repos/acme/shop"


def pull(number=12, state="open", merged=False, sha="a" * 40, draft=False):
    return {
        "number": number,
        "title": "Add the cart",
        "state": state,
        "merged_at": "2026-12-01T00:00:00Z" if merged else None,
        "draft": draft,
        "html_url": f"https://github.com/acme/shop/pull/{number}",
        "base": {"ref": "main"},
        "head": {"ref": "feat/cart", "sha": sha},
    }


def run(name, status="completed", conclusion="success"):
    return {
        "name": name,
        "status": status,
        "conclusion": conclusion,
        "html_url": f"https://ci/{name}",
    }


class GitHubSetup:
    """A codebase whose remote is acme/shop on GitHub, and a `gh` that answers what each test
    says."""

    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name).resolve()
        bin_folder = self.folder / "bin"
        bin_folder.mkdir()
        gh = bin_folder / "gh"
        gh.write_text(FAKE_GH.format(python=sys.executable))
        gh.chmod(0o755)
        self.responses = self.folder / "responses.json"
        self.log = self.folder / "gh.log"
        self.answer({})
        self.enterContext(
            patch.dict(
                os.environ,
                {
                    **GIT_SETTINGS,
                    "PATH": f"{bin_folder}{os.pathsep}{os.environ['PATH']}",
                    "FAKE_GH": str(self.responses),
                    "FAKE_GH_LOG": str(self.log),
                },
            )
        )
        github._details.clear()
        self.addCleanup(github._details.clear)
        self.code = self.folder / "shop"
        self.code.mkdir()
        git(self.code, "init", "--quiet", "--initial-branch=main")
        commit(self.code, README="Shop\n")
        git(self.code, "remote", "add", "origin", "git@github.com:acme/shop.git")
        self.project = Project.objects.create(name="Shop", slug="shop")
        self.repository = Repository.objects.create(
            project=self.project, name="shop", local_path=str(self.code)
        )
        self.agent = Agent.objects.create(
            project=self.project, repository=self.repository, name="Dev", provider="Codex"
        )

    def answer(self, responses):
        self.responses.write_text(
            json.dumps({REPO: {"json": {"default_branch": "main"}}, **responses})
        )

    def asked(self):
        return self.log.read_text().splitlines() if self.log.exists() else []

    def issue(self, number=7, state="open", **fields):
        return {
            f"{REPO}/issues/{number}": {
                "json": {
                    "number": number,
                    "title": "Checkout fails",
                    "state": state,
                    "html_url": f"https://github.com/acme/shop/issues/{number}",
                    **fields,
                }
            }
        }

    def pull_request(self, pulls, runs=(), statuses=(), sha="a" * 40):
        return {
            f"{REPO}/pulls": {"json": pulls},
            f"{REPO}/commits/{sha}/check-runs": {"json": {"check_runs": list(runs)}},
            f"{REPO}/commits/{sha}/status": {"json": {"statuses": list(statuses)}},
        }

    def reserve(self, issue=7, agent=None):
        return reserve_issue(
            project_id=self.project.id, agent_id=(agent or self.agent).id, issue=issue
        )

    def events(self, prefix="github."):
        return list(
            Event.objects.filter(type__startswith=prefix)
            .order_by("project_sequence")
            .values_list("type", "payload")
        )


class GitHubTestCase(GitHubSetup, TestCase):
    pass


class RemoteTests(GitHubTestCase):
    def test_reads_the_usual_forms_of_a_github_remote(self):
        expected = GitHubRepository("acme", "shop")
        for url in (
            "https://github.com/acme/shop.git",
            "https://github.com/acme/shop",
            "https://token@github.com/acme/shop.git",
            "git@github.com:acme/shop.git",
            "ssh://git@github.com/acme/shop.git",
            "git@github.com:acme/shop/",
        ):
            self.assertEqual(parse_remote(url), expected, url)
        self.assertEqual(parse_remote("git@github.com:acme/shop.js.git").name, "shop.js")

    def test_ignores_other_hosts_and_names_that_would_change_the_request(self):
        for url in (
            "https://gitlab.com/acme/shop.git",
            "https://github.com.evil.dev/acme/shop.git",
            "https://github.com/acme/shop/issues",
            "https://github.com/acme/../shop",
            "https://github.com/acme/sh?op",
            "/srv/git/shop.git",
        ):
            self.assertIsNone(parse_remote(url), url)

    def test_prefers_origin_and_then_any_remote_on_github(self):
        self.assertEqual(find_repository(self.repository).full_name, "acme/shop")
        git(self.code, "remote", "set-url", "origin", "https://gitlab.com/acme/shop.git")
        git(self.code, "remote", "add", "org", "https://github.com/acme-org/shop.git")
        self.assertEqual(find_repository(self.repository).full_name, "acme-org/shop")

    def test_a_folder_without_remotes_or_git_is_not_on_github(self):
        git(self.code, "remote", "remove", "origin")
        self.assertIsNone(find_repository(self.repository))
        self.assertIsNone(find_repository(Repository(local_path=str(self.folder / "missing"))))
        self.assertIsNone(find_repository(None))


class ClaimTests(GitHubTestCase):
    def test_a_claim_keeps_what_github_says_of_the_issue(self):
        self.answer(self.issue())
        claim, warning = self.reserve()
        self.assertIsNone(warning)
        self.assertEqual(claim.title, "Checkout fails")
        self.assertEqual(claim.url, "https://github.com/acme/shop/issues/7")
        payload = Event.objects.get(type="task.claimed").payload
        self.assertEqual((payload["title"], payload["by"]), ("Checkout fails", "agent"))

    def test_an_issue_that_github_does_not_have_is_not_claimed(self):
        with self.assertRaisesMessage(ValidationError, "acme/shop has no issue #7."):
            self.reserve()
        self.assertFalse(TaskClaim.objects.exists())

    def test_a_pull_request_is_not_an_issue(self):
        self.answer(self.issue(pull_request={"url": "https://api.github.com/x"}))
        with self.assertRaisesMessage(ValidationError, "is a pull request, not an issue"):
            self.reserve()
        self.assertFalse(TaskClaim.objects.exists())

    def test_a_closed_issue_is_claimed_with_a_warning(self):
        self.answer(self.issue(state="closed"))
        claim, warning = self.reserve()
        self.assertEqual(warning, "#7 is closed on GitHub.")
        self.assertIsNone(claim.released_at)

    def test_without_github_the_claim_is_made_with_a_warning(self):
        cases = {
            "signed out": (
                {
                    REPO: {
                        "error": "To get started with GitHub CLI, please run:  gh auth login",
                        "code": 4,
                    }
                },
                "gh auth login",
            ),
            "no connection": (
                {REPO: {"error": "error connecting to api.github.com"}},
                "cannot be reached",
            ),
        }
        for issue, (responses, text) in enumerate(cases.values(), start=1):
            self.responses.write_text(json.dumps(responses))
            github._details.clear()
            claim, warning = self.reserve(issue)
            self.assertIn(text, warning)
            self.assertEqual(claim.title, "")

    def test_a_repository_that_github_hides_from_the_user_does_not_reject_the_claim(self):
        self.responses.write_text("{}")
        claim, warning = self.reserve()
        self.assertIn("GitHub does not show acme/shop to your account", warning)
        self.assertEqual(claim.issue, 7)

    def test_without_the_github_cli_the_claim_is_made_with_a_warning(self):
        with patch("agents.services.github.find_executable", return_value=None):
            claim, warning = self.reserve()
        self.assertIn("Install the GitHub CLI", warning)
        self.assertEqual(claim.issue, 7)

    def test_a_codebase_that_is_not_on_github_is_not_checked(self):
        git(self.code, "remote", "remove", "origin")
        claim, warning = self.reserve()
        self.assertIsNone(warning)
        self.assertEqual(self.asked(), [])
        self.assertEqual(claim.issue, 7)

    def test_the_agent_tool_says_the_title_and_the_warning(self):
        self.answer(self.issue(state="closed"))
        text, failed = call_tool(
            Caller(self.project.id, self.agent.id), "claim_issue", {"issue": 7}
        )
        self.assertFalse(failed, text)
        self.assertEqual(
            json.loads(text),
            {
                "issue": 7,
                "claimed": True,
                "title": "Checkout fails",
                "warning": "#7 is closed on GitHub.",
            },
        )
        text, failed = call_tool(
            Caller(self.project.id, self.agent.id), "claim_issue", {"issue": 8}
        )
        self.assertTrue(failed)
        self.assertEqual(text, "acme/shop has no issue #8.")


class PullRequestTests(GitHubTestCase):
    def setUp(self):
        super().setUp()
        git(self.code, "switch", "--quiet", "--create", "feat/cart")

    def look(self):
        return agent_github(project_id=self.project.id, agent_id=self.agent.id)

    def test_shows_the_pull_request_of_the_branch_and_its_checks(self):
        self.answer(
            self.pull_request(
                [pull(number=9, state="closed"), pull()],
                runs=[
                    run("tests", conclusion="failure"),
                    run("lint"),
                    run("deploy", status="queued"),
                ],
                statuses=[{"context": "review", "state": "success", "target_url": ""}],
            )
        )
        result = self.look()
        self.assertIsNone(result["problem"])
        self.assertEqual(result["branch"], "feat/cart")
        self.assertEqual(result["repository"]["defaultBranch"], "main")
        self.assertEqual(
            (result["pullRequest"]["number"], result["pullRequest"]["state"]), (12, "open")
        )
        self.assertEqual(result["checks"]["state"], "failing")
        self.assertEqual(
            [(check["name"], check["state"]) for check in result["checks"]["runs"]],
            [
                ("tests", "failing"),
                ("deploy", "pending"),
                ("lint", "passing"),
                ("review", "passing"),
            ],
        )
        self.assertIn(f"{REPO}/pulls?head=acme%3Afeat%2Fcart&state=all", " ".join(self.asked()))

    def test_records_a_change_only_once(self):
        self.answer(self.pull_request([pull()], runs=[run("tests", status="in_progress")]))
        self.look()
        self.look()
        self.assertEqual(
            [(kind, payload["state"]) for kind, payload in self.events()],
            [("github.pull_request.changed", "open"), ("github.checks.changed", "pending")],
        )
        self.answer(self.pull_request([pull()], runs=[run("tests", conclusion="timed_out")]))
        self.look()
        kind, payload = self.events()[-1]
        self.assertEqual(
            (kind, payload["previousState"], payload["state"]),
            ("github.checks.changed", "pending", "failing"),
        )
        self.assertEqual(payload["failing"], ["tests"])
        status = PullRequestStatus.objects.get(agent=self.agent)
        self.assertEqual(
            (status.number, status.state, status.checks_state), (12, "open", "failing")
        )

    def test_a_merge_and_a_new_commit_are_recorded(self):
        self.answer(self.pull_request([pull()], runs=[run("tests")]))
        self.look()
        sha = "b" * 40
        self.answer(
            self.pull_request(
                [pull(state="closed", merged=True, sha=sha)], runs=[run("tests")], sha=sha
            )
        )
        self.look()
        changes = [
            (kind, payload["previousState"], payload["state"])
            for kind, payload in self.events()[2:]
        ]
        self.assertEqual(
            changes,
            [
                ("github.pull_request.changed", "open", "merged"),
                ("github.checks.changed", "passing", "passing"),
            ],
        )
        self.assertEqual(PullRequestStatus.objects.get().head_sha, sha)

    def test_a_new_commit_without_checks_does_not_keep_the_old_ones(self):
        self.answer(self.pull_request([pull()], runs=[run("tests")]))
        self.look()
        sha = "c" * 40
        self.answer(self.pull_request([pull(sha=sha)], sha=sha))
        self.look()
        kind, payload = self.events()[-1]
        self.assertEqual(
            (kind, payload["headSha"], payload["previousState"], payload["state"]),
            ("github.checks.changed", sha, "passing", "none"),
        )
        status = PullRequestStatus.objects.get()
        self.assertEqual((status.head_sha, status.checks_state), (sha, "none"))
        self.look()
        self.assertEqual(len(self.events()), 3)

    def test_a_branch_without_a_pull_request_records_nothing(self):
        self.answer(self.pull_request([]))
        result = self.look()
        self.assertIsNone(result["pullRequest"])
        self.assertIsNone(result["problem"])
        self.assertEqual(self.events(), [])

    def test_says_why_github_cannot_answer(self):
        self.responses.write_text(json.dumps({REPO: {"error": "HTTP 401: Bad credentials"}}))
        result = self.look()
        self.assertEqual(result["problem"]["code"], "signed_out")
        self.assertIsNone(result["pullRequest"])
        git(self.code, "remote", "remove", "origin")
        self.assertEqual(self.look()["problem"]["code"], "no_remote")
        self.assertEqual(self.events(), [])

    def test_remembers_the_remote_and_default_branch_but_not_over_the_user(self):
        self.answer(self.pull_request([]))
        self.look()
        self.repository.refresh_from_db()
        self.assertEqual(
            (self.repository.remote_url, self.repository.default_branch),
            ("https://github.com/acme/shop", "main"),
        )
        Repository.objects.filter(id=self.repository.id).update(default_branch="develop")
        self.look()
        self.repository.refresh_from_db()
        self.assertEqual(self.repository.default_branch, "develop")

    def test_deleting_the_agent_deletes_its_pull_request(self):
        self.answer(self.pull_request([pull()]))
        self.look()
        delete_agent(project_id=self.project.id, agent_id=self.agent.id)
        self.assertFalse(PullRequestStatus.objects.exists())


class OutsideTransactionTests(GitHubSetup, TransactionTestCase):
    def test_github_is_never_asked_inside_a_transaction(self):
        git(self.code, "switch", "--quiet", "--create", "feat/cart")
        self.answer({**self.pull_request([pull()], runs=[run("tests")]), **self.issue()})
        original = github.run_gh
        atomic = []

        def spy(*arguments, **fields):
            atomic.append(connection.in_atomic_block)
            return original(*arguments, **fields)

        with patch("agents.services.github.run_gh", side_effect=spy):
            agent_github(project_id=self.project.id, agent_id=self.agent.id)
            self.reserve()
        self.assertEqual(len(atomic), 5)
        self.assertFalse(any(atomic))


class ChangesTests(GitHubTestCase):
    def setUp(self):
        super().setUp()
        commit(self.code, **{"app/cart.py": "total = 0\n", "old.txt": "old\n"})
        git(self.code, "switch", "--quiet", "--create", "feat/cart")
        git(self.code, "rm", "--quiet", "old.txt")
        commit(self.code, **{"app/cart.py": "total = 1\n"})
        write(
            self.code, {"app/cart.py": "total = 2\n", "app/new.py": "a\nb\n", "logo.png": "\0PNG"}
        )
        Repository.objects.filter(id=self.repository.id).update(default_branch="main")
        self.agent.refresh_from_db()

    def test_lists_what_the_agent_committed_and_did_not_commit(self):
        changes = agent_changes(self.agent)
        self.assertIsNone(changes["problem"])
        self.assertEqual(changes["base"]["name"], "main")
        self.assertEqual(
            [
                (file["path"], file["status"], file["additions"], file["deletions"], file["binary"])
                for file in changes["files"]
            ],
            [
                ("app/cart.py", "modified", 1, 1, False),
                ("app/new.py", "added", 2, 0, False),
                ("logo.png", "added", 0, 0, True),
                ("old.txt", "deleted", 0, 1, False),
            ],
        )

    def test_shows_the_diff_of_a_changed_file_only(self):
        diff = agent_file_diff(self.agent, "app/cart.py")
        self.assertIn("-total = 0\n+total = 2", diff["patch"])
        self.assertIn("+a\n+b", agent_file_diff(self.agent, "app/new.py")["patch"])
        for path in ("README", "../secrets.txt", "/etc/hosts"):
            with self.assertRaisesMessage(ValidationError, "The agent did not change this file."):
                agent_file_diff(self.agent, path)

    def test_a_worktree_starts_from_its_base_branch_or_commit(self):
        base = git(self.code, "rev-parse", "main")
        Agent.objects.filter(id=self.agent.id).update(base_commit=base)
        self.agent.refresh_from_db()
        Repository.objects.filter(id=self.repository.id).update(default_branch="")
        self.assertEqual(agent_changes(self.agent)["base"], {"name": base[:12], "commit": base})

    def test_says_when_it_does_not_know_where_the_work_began(self):
        Repository.objects.filter(id=self.repository.id).update(default_branch="")
        self.agent.refresh_from_db()
        changes = agent_changes(self.agent)
        self.assertEqual(changes["files"], [])
        self.assertIn("does not know which branch", changes["problem"])

    def test_the_default_branch_of_a_remote_is_enough(self):
        Repository.objects.filter(id=self.repository.id).update(default_branch="")
        self.agent.refresh_from_db()
        git(self.code, "update-ref", "refs/remotes/origin/main", "main")
        git(self.code, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main")
        self.assertEqual(agent_changes(self.agent)["base"]["name"], "origin/main")


class ApiTests(GitHubTestCase):
    origin = "http://127.0.0.1:5173"

    def setUp(self):
        super().setUp()
        self.client = Client(enforce_csrf_checks=True)
        self.csrf = self.client.get("/api/v1/csrf/", HTTP_ORIGIN=self.origin).json()["csrfToken"]
        self.base = f"/api/v1/projects/{self.project.id}/agents/{self.agent.id}"

    def post(self, path, data):
        return self.client.post(
            path,
            data=json.dumps(data),
            content_type="application/json",
            HTTP_ORIGIN=self.origin,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_the_user_claims_an_issue_for_an_agent(self):
        self.answer(self.issue(state="closed"))
        response = self.post(f"{self.base}/claims/", {"issue": 7})
        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertEqual(body["warning"], "#7 is closed on GitHub.")
        self.assertEqual((body["claim"]["issue"], body["claim"]["title"]), (7, "Checkout fails"))
        self.assertEqual(Event.objects.get(type="task.claimed").payload["by"], "user")

        response = self.post(f"{self.base}/claims/", {"issue": 8})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["error"]["message"], "acme/shop has no issue #8.")
        self.assertEqual(self.post(f"{self.base}/claims/", {"issue": 0}).status_code, 400)

    def test_another_project_cannot_reach_the_agent(self):
        other = Project.objects.create(name="Other", slug="other")
        base = f"/api/v1/projects/{other.id}/agents/{self.agent.id}"
        self.assertEqual(self.post(f"{base}/claims/", {"issue": 7}).status_code, 404)
        self.assertEqual(self.post(f"{base}/github/refresh/", {}).status_code, 404)
        self.assertEqual(self.client.get(f"{base}/changes/").status_code, 404)
        self.assertEqual(self.client.get(f"{base}/changes/file/?path=README").status_code, 404)
        missing = f"/api/v1/projects/{self.project.id}/agents/{uuid.uuid4()}"
        self.assertEqual(self.client.get(f"{missing}/changes/").status_code, 404)

    def test_the_pull_request_and_the_changes_of_an_agent(self):
        git(self.code, "switch", "--quiet", "--create", "feat/cart")
        commit(self.code, README="Shop!\n")
        Repository.objects.filter(id=self.repository.id).update(default_branch="main")
        self.answer(self.pull_request([pull()], runs=[run("tests")]))
        body = self.post(f"{self.base}/github/refresh/", {}).json()
        self.assertEqual((body["pullRequest"]["number"], body["checks"]["state"]), (12, "passing"))

        changes = self.client.get(f"{self.base}/changes/").json()
        self.assertEqual([file["path"] for file in changes["files"]], ["README"])
        diff = self.client.get(f"{self.base}/changes/file/?path=README").json()
        self.assertIn("+Shop!", diff["patch"])
        self.assertEqual(self.client.get(f"{self.base}/changes/file/?path=other").status_code, 422)
        self.assertEqual(self.client.get(f"{self.base}/changes/file/").status_code, 422)

    def test_refreshing_needs_the_csrf_token(self):
        response = self.client.post(f"{self.base}/github/refresh/", HTTP_ORIGIN=self.origin)
        self.assertEqual(response.status_code, 403)

    def test_the_account_of_the_github_cli(self):
        self.answer(
            {"user": {"json": {"login": "octocat", "html_url": "https://github.com/octocat"}}}
        )
        response = self.client.get("/api/v1/settings/github/", HTTP_ORIGIN=self.origin)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {"login": "octocat", "url": "https://github.com/octocat", "problem": None},
        )

        self.answer(
            {"user": {"error": "To get started with GitHub CLI, run: gh auth login", "code": 4}}
        )
        body = self.client.get("/api/v1/settings/github/", HTTP_ORIGIN=self.origin).json()
        self.assertEqual((body["login"], body["problem"]["code"]), (None, "signed_out"))

        with patch("agents.services.github.find_executable", return_value=None):
            body = self.client.get("/api/v1/settings/github/", HTTP_ORIGIN=self.origin).json()
        self.assertEqual(body["problem"]["code"], "gh_missing")
