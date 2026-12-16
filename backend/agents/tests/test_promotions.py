"""Promotions: the review, the request, the approval of the user and the pull request."""

import json
import sys
import uuid
from unittest.mock import patch

from django.core.exceptions import ValidationError
from django.db import connection
from django.test import Client, TestCase, TransactionTestCase

from agents.mcp.connections import Caller
from agents.mcp.tools import TOOLS, call_tool
from agents.models import Agent, Project, Promotion, Repository
from agents.services import github
from agents.services.agent_lifecycle import delete_agent
from agents.services.environment_graphs import save_graph
from agents.services.project_lifecycle import delete_project
from agents.services.promotions import (
    agent_promotions,
    decide_promotion,
    open_promotion,
    request_promotion,
)

from .test_github import REPO, GitHubSetup, run

# Unlike the one of test_github, it tells methods apart and keeps what was sent.
FAKE_GH = """#!{python}
import json, os, sys
arguments = sys.argv[1:]
method = arguments[arguments.index("--method") + 1]
path = arguments[arguments.index("--method") + 2]
body = json.load(sys.stdin) if "--input" in arguments else None
with open(os.environ["FAKE_GH_LOG"], "a") as log:
    log.write(json.dumps({{"method": method, "path": path, "body": body}}) + "\\n")
with open(os.environ["FAKE_GH"]) as source:
    responses = json.load(source)
answer = responses.get(f"{{method}} {{path}}", responses.get(f"{{method}} {{path.split('?')[0]}}"))
if answer is None:
    sys.stderr.write("gh: Not Found (HTTP 404)\\n")
    sys.exit(1)
if "error" in answer:
    sys.stderr.write(answer["error"] + "\\n")
    sys.exit(answer.get("code", 1))
print(json.dumps(answer["json"]))
"""

SOURCE_SHA = "b" * 40


def promotion_pull(number=40, state="open", merged=False, base="main", head="staging"):
    return {
        "number": number,
        "title": f"Promote {head} to {base}",
        "state": state,
        "merged_at": "2026-12-15T00:00:00Z" if merged else None,
        "draft": False,
        "html_url": f"https://github.com/acme/shop/pull/{number}",
        "base": {"ref": base},
        "head": {"ref": head, "sha": SOURCE_SHA},
    }


class PromotionSetup(GitHubSetup):
    """A project with develop, staging and production on main. Develop to staging does not need
    approval, staging to production does."""

    def setUp(self):
        super().setUp()
        (self.folder / "bin" / "gh").write_text(FAKE_GH.format(python=sys.executable))
        self.graph = save_graph(
            self.project.id,
            {
                "name": "Delivery",
                "environments": [
                    {"key": "develop", "name": "Develop", "branch": "develop"},
                    {"key": "staging", "name": "Staging", "branch": "staging"},
                    {"key": "production", "name": "Production", "branch": "main"},
                ],
                "transitions": [
                    {"from": "develop", "to": "staging", "requiresApproval": False},
                    {"from": "staging", "to": "production", "requiresApproval": True},
                ],
            },
        )
        transitions = {item.target.key: item for item in self.graph.transitions.all()}
        self.to_staging = transitions["staging"]
        self.to_production = transitions["production"]

    def answer(self, responses):
        self.responses.write_text(
            json.dumps({f"GET {REPO}": {"json": {"default_branch": "main"}}, **responses})
        )

    def sent(self, method=None):
        if not self.log.exists():
            return []
        calls = [json.loads(line) for line in self.log.read_text().splitlines()]
        return [call for call in calls if method is None or call["method"] == method]

    def comparison(self, base, head, commits=2, files=1):
        return {
            f"GET {REPO}/compare/{base}...{head}": {
                "json": {
                    "ahead_by": commits,
                    "behind_by": 0,
                    "html_url": f"https://github.com/acme/shop/compare/{base}...{head}",
                    "commits": [
                        {
                            "sha": f"{index:040x}",
                            "html_url": f"https://github.com/acme/shop/commit/{index}",
                            "author": {"login": "ana"},
                            "commit": {"message": f"Change {index}\n\nWith a body."},
                        }
                        for index in range(commits)
                    ],
                    "files": [{"additions": 3, "deletions": 1} for _ in range(files)],
                }
            }
        }

    def head(self, branch, sha=SOURCE_SHA, runs=()):
        return {
            f"GET {REPO}/branches/{branch}": {"json": {"commit": {"sha": sha}}},
            f"GET {REPO}/commits/{sha}/check-runs": {"json": {"check_runs": list(runs)}},
            f"GET {REPO}/commits/{sha}/status": {"json": {"statuses": []}},
        }

    def pulls(self, open_pulls=(), created=None, number=None):
        responses = {f"GET {REPO}/pulls": {"json": list(open_pulls)}}
        if created is not None:
            responses[f"POST {REPO}/pulls"] = created
        if number is not None:
            responses[f"GET {REPO}/pulls/{number['number']}"] = {"json": number}
        return responses

    def request(self, transition=None, by="agent", summary=""):
        return request_promotion(
            project_id=self.project.id,
            agent_id=self.agent.id,
            transition_id=(transition or self.to_production).id,
            by=by,
            summary=summary,
        )

    def events(self, prefix="promotion."):
        return super().events(prefix)


class PromotionTestCase(PromotionSetup, TestCase):
    pass


class ReviewTests(PromotionTestCase):
    def test_shows_what_each_promotion_would_move_its_checks_and_its_pull_request(self):
        self.answer(
            {
                **self.comparison("staging", "develop", commits=3, files=2),
                **self.comparison("main", "staging", commits=0, files=0),
                **self.head("develop", runs=[run("tests", conclusion="failure")]),
                **self.pulls([promotion_pull(base="staging", head="develop")]),
            }
        )
        review = agent_promotions(project_id=self.project.id, agent_id=self.agent.id)
        self.assertIsNone(review["problem"])
        self.assertEqual(review["repository"]["fullName"], "acme/shop")
        first, second = review["transitions"]
        self.assertEqual(
            (first["source"]["branch"], first["target"]["branch"]), ("develop", "staging")
        )
        self.assertFalse(first["requiresApproval"])
        self.assertEqual(
            {
                key: first["comparison"][key]
                for key in ("aheadBy", "files", "additions", "deletions")
            },
            {"aheadBy": 3, "files": 2, "additions": 6, "deletions": 2},
        )
        self.assertEqual(first["comparison"]["commits"][0]["title"], "Change 0")
        self.assertEqual(first["comparison"]["commits"][0]["author"], "ana")
        self.assertEqual(first["checks"]["state"], "failing")
        self.assertEqual(first["pullRequest"]["number"], 40)
        # Nothing to move: GitHub is not asked for its checks or its pull request.
        self.assertTrue(second["requiresApproval"])
        self.assertEqual(second["comparison"]["aheadBy"], 0)
        self.assertIsNone(second["checks"])
        self.assertNotIn(f"{REPO}/branches/staging", [call["path"] for call in self.sent()])
        self.assertEqual(self.sent("POST"), [])

    def test_a_missing_branch_is_a_problem_of_its_promotion_only(self):
        self.answer({**self.comparison("main", "staging", commits=0)})
        first, second = agent_promotions(project_id=self.project.id, agent_id=self.agent.id)[
            "transitions"
        ]
        self.assertEqual(
            first["problem"],
            {"code": "not_found", "message": "acme/shop has no branch staging or develop."},
        )
        self.assertIsNone(second["problem"])

    def test_says_why_there_is_nothing_to_review(self):
        other = Project.objects.create(name="Other", slug="other")
        agent = Agent.objects.create(project=other, name="Dev", provider="Codex")
        review = agent_promotions(project_id=other.id, agent_id=agent.id)
        self.assertEqual(review["problem"]["code"], "no_environments")

        self.repository.local_path = ""
        self.repository.save()
        review = agent_promotions(project_id=self.project.id, agent_id=self.agent.id)
        self.assertEqual(review["problem"]["code"], "no_remote")

        self.repository.local_path = str(self.code)
        self.repository.save()
        self.answer({f"GET {REPO}": {"error": "gh: To get started, run: gh auth login", "code": 4}})
        review = agent_promotions(project_id=self.project.id, agent_id=self.agent.id)
        self.assertEqual(review["problem"]["code"], "signed_out")

    def test_a_promotion_to_the_default_branch_always_needs_approval(self):
        self.answer(
            {
                f"GET {REPO}": {"json": {"default_branch": "staging"}},
                **self.comparison("staging", "develop", commits=0),
                **self.comparison("main", "staging", commits=0),
            }
        )
        review = agent_promotions(project_id=self.project.id, agent_id=self.agent.id)
        self.assertTrue(review["transitions"][0]["requiresApproval"])

    def test_records_the_merge_and_the_close_of_its_pull_requests(self):
        self.answer(self.pulls(created={"json": promotion_pull()}))
        promotion, _, _ = self.request()
        decide_promotion(project_id=self.project.id, promotion_id=promotion.id, approve=True)
        self.answer(
            {
                **self.comparison("staging", "develop", commits=0),
                **self.comparison("main", "staging", commits=0),
                **self.pulls(number=promotion_pull(state="closed", merged=True)),
            }
        )
        review = agent_promotions(project_id=self.project.id, agent_id=self.agent.id)
        self.assertEqual(review["transitions"][1]["promotion"].status, "merged")
        promotion.refresh_from_db()
        self.assertEqual(promotion.status, "merged")
        self.assertEqual(self.events()[-1][1]["by"], "system")

        # It ended, so it is not followed any more.
        before = len(self.sent())
        agent_promotions(project_id=self.project.id, agent_id=self.agent.id)
        paths = [call["path"] for call in self.sent()[before:]]
        self.assertNotIn(f"{REPO}/pulls/40", paths)


class RequestTests(PromotionTestCase):
    def test_a_promotion_that_needs_approval_waits_for_the_user(self):
        promotion, created, problem = self.request(summary="  Ready for production.  ")
        self.assertTrue(created)
        self.assertIsNone(problem)
        self.assertEqual(promotion.status, "awaiting_approval")
        self.assertEqual(
            (promotion.source_branch, promotion.target_branch, promotion.summary),
            ("staging", "main", "Ready for production."),
        )
        [(kind, payload)] = self.events()
        self.assertEqual(kind, "promotion.requested")
        self.assertEqual(
            {
                key: payload[key]
                for key in ("requiresApproval", "requestedBy", "status", "targetName")
            },
            {
                "requiresApproval": True,
                "requestedBy": "agent",
                "status": "awaiting_approval",
                "targetName": "Production",
            },
        )
        self.assertEqual(self.sent(), [])

    def test_asking_again_returns_the_one_that_is_active(self):
        promotion, _, _ = self.request()
        again, created, _ = self.request(by="user")
        self.assertEqual((again.id, created), (promotion.id, False))
        self.assertEqual(len(self.events()), 1)

    def test_the_user_approves_and_agentango_opens_the_pull_request(self):
        promotion, _, _ = self.request(summary="Ready.")
        self.answer(self.pulls(created={"json": promotion_pull()}))
        promotion, problem = decide_promotion(
            project_id=self.project.id, promotion_id=promotion.id, approve=True
        )
        self.assertIsNone(problem)
        self.assertEqual(promotion.status, "opened")
        self.assertEqual(
            (promotion.pull_request_number, promotion.pull_request_url),
            (40, "https://github.com/acme/shop/pull/40"),
        )
        [post] = self.sent("POST")
        self.assertEqual(post["path"], f"{REPO}/pulls")
        self.assertEqual(
            {key: post["body"][key] for key in ("base", "head", "title")},
            {"base": "main", "head": "staging", "title": "Promote staging to main"},
        )
        self.assertIn(
            "Requested in Agentango by Dev, and approved by the user.", post["body"]["body"]
        )
        self.assertIn("Ready.", post["body"]["body"])
        changes = [(payload["status"], payload["by"]) for _, payload in self.events()[1:]]
        self.assertEqual(changes, [("approved", "user"), ("opened", "system")])

    def test_an_open_pull_request_between_the_branches_is_taken_instead_of_a_new_one(self):
        promotion, _, _ = self.request()
        self.answer(self.pulls([promotion_pull(number=41)]))
        promotion, _ = decide_promotion(
            project_id=self.project.id, promotion_id=promotion.id, approve=True
        )
        self.assertEqual(promotion.pull_request_number, 41)
        self.assertEqual(self.sent("POST"), [])

    def test_a_rejected_promotion_does_not_open_anything_and_can_be_asked_again(self):
        promotion, _, _ = self.request()
        promotion, problem = decide_promotion(
            project_id=self.project.id, promotion_id=promotion.id, approve=False, note="Not today."
        )
        self.assertEqual(
            (promotion.status, promotion.note, problem), ("rejected", "Not today.", None)
        )
        with self.assertRaisesMessage(ValidationError, "not waiting for your approval"):
            decide_promotion(project_id=self.project.id, promotion_id=promotion.id, approve=True)
        self.assertEqual(self.sent(), [])
        again, created, _ = self.request()
        self.assertTrue(created)
        self.assertNotEqual(again.id, promotion.id)

    def test_a_promotion_without_approval_opens_its_pull_request_at_once(self):
        self.answer(self.pulls(created={"json": promotion_pull(base="staging", head="develop")}))
        promotion, created, problem = self.request(self.to_staging)
        self.assertTrue(created)
        self.assertIsNone(problem)
        self.assertEqual(promotion.status, "opened")
        self.assertNotIn("approved by the user", self.sent("POST")[0]["body"]["body"])
        with self.assertRaisesMessage(ValidationError, "not waiting for your approval"):
            decide_promotion(project_id=self.project.id, promotion_id=promotion.id, approve=True)

    def test_the_default_branch_of_the_codebase_needs_approval_whatever_the_graph_says(self):
        Repository.objects.filter(id=self.repository.id).update(default_branch="staging")
        promotion, _, _ = self.request(self.to_staging)
        self.assertEqual(promotion.status, "awaiting_approval")
        self.assertEqual(self.sent(), [])

    def test_when_github_cannot_open_it_the_promotion_stays_approved_to_try_again(self):
        promotion, _, _ = self.request()
        self.answer(
            self.pulls(
                created={
                    "error": "gh: Validation Failed (HTTP 422)\nNo commits between main and staging"
                }
            )
        )
        promotion, problem = decide_promotion(
            project_id=self.project.id, promotion_id=promotion.id, approve=True
        )
        self.assertEqual(promotion.status, "approved")
        self.assertEqual(
            problem["message"],
            "main already has everything that staging has, so there is nothing to promote.",
        )
        self.answer(self.pulls(created={"json": promotion_pull()}))
        promotion, problem = open_promotion(project_id=self.project.id, promotion_id=promotion.id)
        self.assertEqual((promotion.status, problem), ("opened", None))
        with self.assertRaisesMessage(ValidationError, "Only an approved promotion"):
            open_promotion(project_id=self.project.id, promotion_id=promotion.id)

    def test_only_transitions_of_the_active_environments_of_the_project(self):
        other = Project.objects.create(name="Other", slug="other")
        foreign = save_graph(
            other.id,
            {
                "environments": [
                    {"key": "develop", "name": "Develop", "branch": "develop"},
                    {"key": "production", "name": "Production", "branch": "main"},
                ],
                "transitions": [{"from": "develop", "to": "production"}],
            },
        ).transitions.get()
        with self.assertRaisesMessage(ValidationError, "not in the environments of the project"):
            self.request(foreign)
        # A new version of the graph leaves the old transitions behind.
        save_graph(
            self.project.id,
            {
                "environments": [{"key": "production", "name": "Production", "branch": "main"}],
                "transitions": [],
            },
        )
        with self.assertRaisesMessage(ValidationError, "not in the environments of the project"):
            self.request()
        self.assertEqual(Promotion.objects.count(), 0)


class DeletionTests(PromotionTestCase):
    def test_deleting_the_agent_deletes_its_promotions(self):
        self.request()
        delete_agent(project_id=self.project.id, agent_id=self.agent.id)
        self.assertEqual(Promotion.objects.count(), 0)

    def test_deleting_the_project_deletes_its_promotions(self):
        self.request()
        delete_project(project_id=self.project.id)
        self.assertEqual(Promotion.objects.count(), 0)


class AgentToolTests(PromotionTestCase):
    def call(self, arguments):
        text, failed = call_tool(
            Caller(self.project.id, self.agent.id), "request_promotion", arguments
        )
        return (json.loads(text) if not failed else text), failed

    def test_an_agent_asks_for_a_promotion_by_its_keys_or_branches(self):
        result, failed = self.call({"source": "staging", "target": "main", "summary": "Ready."})
        self.assertFalse(failed, result)
        self.assertEqual(
            {key: result[key] for key in ("from", "to", "status", "new")},
            {"from": "staging", "to": "main", "status": "awaiting_approval", "new": True},
        )
        result, _ = self.call({"source": "staging", "target": "production"})
        self.assertFalse(result["new"])

    def test_says_which_promotions_exist(self):
        text, failed = self.call({"source": "develop", "target": "main"})
        self.assertTrue(failed)
        self.assertEqual(
            text,
            "There is no promotion from develop to main. "
            "These exist: develop -> staging, staging -> production.",
        )

    def test_says_when_the_pull_request_could_not_be_opened(self):
        self.answer(self.pulls(created={"error": "gh: Forbidden (HTTP 403)"}))
        result, failed = self.call({"source": "develop", "target": "staging"})
        self.assertFalse(failed)
        self.assertEqual(result["status"], "approved")
        self.assertTrue(result["warning"].startswith("The pull request is not open yet."))

    def test_agents_have_no_tool_to_approve(self):
        self.assertFalse([name for name in TOOLS if "approve" in name or "merge" in name])


class ApiTests(PromotionTestCase):
    origin = "http://127.0.0.1:5173"

    def setUp(self):
        super().setUp()
        self.client = Client(enforce_csrf_checks=True)
        self.csrf = self.client.get("/api/v1/csrf/", HTTP_ORIGIN=self.origin).json()["csrfToken"]
        self.base = f"/api/v1/projects/{self.project.id}"

    def post(self, path, data=None):
        return self.client.post(
            f"{self.base}/{path}",
            data=json.dumps(data or {}),
            content_type="application/json",
            HTTP_ORIGIN=self.origin,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_the_user_asks_approves_and_sees_it_in_the_bootstrap(self):
        response = self.post(
            f"agents/{self.agent.id}/promotions/",
            {"transitionId": str(self.to_production.id), "summary": "Ready."},
        )
        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertEqual(body["promotion"]["status"], "awaiting_approval")
        self.assertEqual(body["promotion"]["requestedBy"], "user")
        self.assertIsNone(body["problem"])
        promotion_id = body["promotion"]["id"]

        again = self.post(
            f"agents/{self.agent.id}/promotions/", {"transitionId": str(self.to_production.id)}
        )
        self.assertEqual((again.status_code, again.json()["created"]), (200, False))

        bootstrap = self.client.get(f"{self.base}/bootstrap/").json()
        self.assertEqual([item["id"] for item in bootstrap["promotions"]], [promotion_id])

        self.answer(self.pulls(created={"json": promotion_pull()}))
        body = self.post(f"promotions/{promotion_id}/approve/").json()
        self.assertEqual(body["promotion"]["status"], "opened")
        self.assertEqual(body["promotion"]["pullRequest"]["number"], 40)
        response = self.post(f"promotions/{promotion_id}/reject/")
        self.assertEqual(response.status_code, 422)

    def test_the_review_of_an_agent(self):
        self.answer(
            {
                **self.comparison("staging", "develop", commits=0),
                **self.comparison("main", "staging", commits=0),
            }
        )
        self.request()
        body = self.post(f"agents/{self.agent.id}/promotions/refresh/").json()
        self.assertEqual(body["transitions"][1]["promotion"]["status"], "awaiting_approval")
        self.assertIsNone(body["transitions"][0]["promotion"])

    def test_another_project_cannot_reach_its_agents_or_promotions(self):
        promotion, _, _ = self.request()
        other = Project.objects.create(name="Other", slug="other")
        self.base = f"/api/v1/projects/{other.id}"
        transition = {"transitionId": str(self.to_production.id)}
        self.assertEqual(
            self.post(f"agents/{self.agent.id}/promotions/", transition).status_code, 404
        )
        self.assertEqual(self.post(f"agents/{self.agent.id}/promotions/refresh/").status_code, 404)
        self.assertEqual(self.post(f"promotions/{promotion.id}/approve/").status_code, 404)
        self.assertEqual(self.post(f"promotions/{promotion.id}/reject/").status_code, 404)
        self.assertEqual(self.post(f"promotions/{promotion.id}/open/").status_code, 404)
        self.assertEqual(self.post(f"promotions/{uuid.uuid4()}/approve/").status_code, 404)

    def test_the_transition_of_another_project_is_rejected(self):
        response = self.post(
            f"agents/{self.agent.id}/promotions/", {"transitionId": str(uuid.uuid4())}
        )
        self.assertEqual(response.status_code, 422)

    def test_approving_needs_the_csrf_token(self):
        promotion, _, _ = self.request()
        response = self.client.post(
            f"{self.base}/promotions/{promotion.id}/approve/", HTTP_ORIGIN=self.origin
        )
        self.assertEqual(response.status_code, 403)


class OutsideTransactionTests(PromotionSetup, TransactionTestCase):
    def test_github_is_never_asked_inside_a_transaction(self):
        self.answer(
            {
                **self.comparison("staging", "develop"),
                **self.comparison("main", "staging"),
                **self.head("develop"),
                **self.head("staging"),
                **self.pulls(created={"json": promotion_pull()}),
            }
        )
        original = github._call_gh
        atomic = []

        def spy(*arguments, **fields):
            atomic.append(connection.in_atomic_block)
            return original(*arguments, **fields)

        with patch("agents.services.github._call_gh", side_effect=spy):
            promotion, _, _ = self.request()
            decide_promotion(project_id=self.project.id, promotion_id=promotion.id, approve=True)
            agent_promotions(project_id=self.project.id, agent_id=self.agent.id)
        self.assertGreater(len(atomic), 5)
        self.assertFalse(any(atomic))
