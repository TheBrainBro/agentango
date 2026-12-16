import json
from pathlib import Path
from tempfile import TemporaryDirectory

from django.core.exceptions import ValidationError
from django.test import Client, TestCase

from agents.models import Environment, EnvironmentGraph, EnvironmentTransition, Repository
from agents.services.environment_graphs import (
    active_graph,
    branch_flow,
    clean_draft,
    graph_draft,
    graph_yaml,
    parse_yaml,
    save_graph,
    suggestions,
)

from .factories import create_domain

PROTECTED = ["main", "master"]


def draft(*branches, approvals=None):
    environments = [
        {"key": branch, "name": branch.title(), "branch": branch} for branch in branches
    ]
    approvals = approvals or [True] * (len(branches) - 1)
    return {
        "name": "Delivery",
        "environments": environments,
        "transitions": [
            {"from": source, "to": target, "requiresApproval": approval}
            for source, target, approval in zip(branches, branches[1:], approvals, strict=False)
        ],
    }


class CleanDraftTests(TestCase):
    def errors(self, raw, protected=PROTECTED):
        with self.assertRaises(ValidationError) as caught:
            clean_draft(raw, protected)
        return caught.exception.message_dict

    def test_accepts_staged_and_trunk_flows(self):
        staged = clean_draft(draft("develop", "staging", "preproduction", "main"), PROTECTED)
        trunk = clean_draft(draft("main"), PROTECTED)

        self.assertEqual(len(staged["transitions"]), 3)
        self.assertEqual(trunk["transitions"], [])

    def test_derives_the_key_from_the_name_and_defaults_the_approval(self):
        cleaned = clean_draft(
            {
                "environments": [
                    {"name": "QA env", "branch": "qa"},
                    {"name": "Live", "branch": "release/live"},
                ],
                "transitions": [{"from": "qa-env", "to": "live"}],
            },
            PROTECTED,
        )

        self.assertEqual(cleaned["name"], "Delivery")
        self.assertEqual([item["key"] for item in cleaned["environments"]], ["qa-env", "live"])
        self.assertTrue(cleaned["transitions"][0]["requiresApproval"])

    def test_rejects_missing_and_invalid_environments(self):
        self.assertIn("environments", self.errors({"environments": []}))
        errors = self.errors(
            {
                "environments": [
                    {"key": "develop", "name": "Develop", "branch": "develop"},
                    {"key": "develop", "name": "Again", "branch": "develop"},
                    {"key": "bad key", "name": "Bad", "branch": "has space"},
                    {"name": "Empty", "branch": ""},
                ]
            }
        )

        self.assertIn("environments.1.key", errors)
        self.assertIn("environments.1.branch", errors)
        self.assertIn("environments.2.key", errors)
        self.assertIn("environments.2.branch", errors)
        self.assertIn("environments.3.branch", errors)

    def test_rejects_invalid_transitions(self):
        environments = draft("develop", "main")["environments"]
        errors = self.errors(
            {
                "environments": environments,
                "transitions": [
                    {"from": "develop", "to": "nowhere"},
                    {"from": "develop", "to": "develop"},
                    {"from": "develop", "to": "main"},
                    {"from": "develop", "to": "main"},
                    {"from": "main", "to": "develop", "requiresApproval": "no"},
                ],
            }
        )

        self.assertEqual(
            sorted(errors),
            ["transitions.0", "transitions.1", "transitions.3", "transitions.4.requiresApproval"],
        )

    def test_rejects_a_circle(self):
        raw = draft("develop", "staging", "main")
        raw["transitions"].append({"from": "main", "to": "develop"})

        errors = self.errors(raw)

        self.assertIn("Develop -> Staging -> Main -> Develop", errors["transitions"][0])

    def test_protected_branches_always_need_approval(self):
        errors = self.errors(draft("develop", "main", approvals=[False]))
        self.assertIn("transitions.0.requiresApproval", errors)

        cleaned = clean_draft(draft("develop", "staging", approvals=[False]), PROTECTED)
        self.assertFalse(cleaned["transitions"][0]["requiresApproval"])

        errors = self.errors(draft("develop", "trunk", approvals=[False]), [*PROTECTED, "trunk"])
        self.assertIn("transitions.0.requiresApproval", errors)


class SaveGraphTests(TestCase):
    def test_each_save_is_a_new_active_version(self):
        project, _, _, _ = create_domain()
        first = save_graph(project.id, draft("develop", "main"))
        second = save_graph(project.id, draft("develop", "staging", "main"))

        self.assertEqual((first.version, second.version), (1, 2))
        first.refresh_from_db()
        self.assertFalse(first.is_active)
        self.assertEqual(active_graph(project.id), second)
        # The old version keeps its environments, for the promotions that used it.
        self.assertEqual(Environment.objects.filter(graph=first).count(), 2)
        self.assertEqual(
            [item.branch for item in second.environments.all()], ["develop", "staging", "main"]
        )
        self.assertEqual(EnvironmentTransition.objects.filter(graph=second).count(), 2)

    def test_an_invalid_draft_keeps_the_active_graph(self):
        project, _, _, _ = create_domain()
        graph = save_graph(project.id, draft("develop", "main"))

        with self.assertRaises(ValidationError):
            save_graph(project.id, {"environments": []})

        self.assertEqual(active_graph(project.id), graph)
        self.assertEqual(EnvironmentGraph.objects.count(), 1)

    def test_versions_are_per_project(self):
        first, _, _, _ = create_domain("First")
        second, _, _, _ = create_domain("Second")
        save_graph(first.id, draft("develop", "main"))
        graph = save_graph(second.id, draft("main"))

        self.assertEqual(graph.version, 1)
        self.assertEqual(active_graph(first.id).project_id, first.id)

    def test_the_default_branch_of_a_codebase_needs_approval(self):
        project, repository, _, _ = create_domain()
        Repository.objects.filter(id=repository.id).update(default_branch="trunk")

        with self.assertRaises(ValidationError):
            save_graph(project.id, draft("develop", "trunk", approvals=[False]))

    def test_yaml_round_trip(self):
        project, _, _, _ = create_domain()
        graph = save_graph(project.id, draft("develop", "staging", "main", approvals=[False, True]))

        text = graph_yaml(graph)

        self.assertTrue(text.startswith("version: 1\n"))
        self.assertEqual(parse_yaml(text, project.id), graph_draft(graph))


class ParseYamlTests(TestCase):
    def setUp(self):
        self.project, _, _, _ = create_domain()

    def test_reports_invalid_yaml_with_its_line(self):
        with self.assertRaises(ValidationError) as caught:
            parse_yaml("environments:\n  - key: [develop\n", self.project.id)
        self.assertIn("near line", caught.exception.message_dict["yaml"][0])

    def test_rejects_other_shapes_and_versions(self):
        for text in ("- develop\n", "just text", "version: 2\nenvironments: []\n"):
            with self.subTest(text=text), self.assertRaises(ValidationError):
                parse_yaml(text, self.project.id)

    def test_does_not_build_python_objects(self):
        with self.assertRaises(ValidationError):
            parse_yaml("!!python/object/apply:os.system ['true']\n", self.project.id)


class BranchFlowTests(TestCase):
    def test_reads_the_dotclaude_line(self):
        self.assertEqual(
            branch_flow(
                "# Workflow\n\n- **Branch flow:** `develop` -> `main`. Hotfixes may go to `main`.\n"
            ),
            ["develop", "main"],
        )
        self.assertEqual(
            branch_flow("Branch flow: develop → staging → release/1.0 → main"),
            ["develop", "staging", "release/1.0", "main"],
        )

    def test_stops_at_a_note_after_the_flow(self):
        self.assertEqual(
            branch_flow(
                "- **Branch flow:** `develop` -> `main` (git flow: `feature/<issue>-<slug>` into "
                "`develop`, `release/x.y.z` and `hotfix/*` into `main`). Releases are published."
            ),
            ["develop", "main"],
        )
        self.assertEqual(
            branch_flow("Branch flow: develop -> main; hotfixes go to main"), ["develop", "main"]
        )

    def test_ignores_what_is_not_a_flow(self):
        self.assertIsNone(branch_flow("We like a clean branch flow."))
        self.assertIsNone(branch_flow("Branch flow: develop, then main"))
        self.assertIsNone(branch_flow("Branch flow: `develop` -> the main branch"))
        self.assertIsNone(branch_flow("Branch flow: main -> main"))


class SuggestionsTests(TestCase):
    def test_templates_and_what_the_codebase_describes(self):
        project, repository, _, _ = create_domain()
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / ".claude").mkdir()
            (root / ".claude" / "workflow.md").write_text(
                "- **Branch flow:** `develop` -> `staging` -> `main`.\n"
            )
            (root / ".agentango").mkdir()
            (root / ".agentango" / "environments.yml").write_text("environments: [\n")
            Repository.objects.filter(id=repository.id).update(local_path=folder)

            results = {item["source"]: item for item in suggestions(project.id)}
            templates = [
                item["id"] for item in suggestions(project.id) if item["source"] == "template"
            ]

        self.assertEqual(templates, ["develop-main", "staged", "trunk"])
        dotclaude = results["dotclaude"]["graph"]
        self.assertEqual(
            [item["branch"] for item in dotclaude["environments"]], ["develop", "staging", "main"]
        )
        self.assertEqual(dotclaude["environments"][-1]["name"], "Production")
        self.assertIsNone(results["repository"]["graph"])
        self.assertIn("not valid", results["repository"]["problem"])

    def test_says_whether_the_file_matches_the_saved_graph(self):
        project, repository, _, _ = create_domain()
        with TemporaryDirectory() as folder:
            (Path(folder) / ".agentango").mkdir()
            graph = save_graph(project.id, draft("develop", "staging", "main"))
            # The file lists the transitions in another order: it is the same graph.
            document = {"version": 1, **graph_draft(graph)}
            document["transitions"].reverse()
            (Path(folder) / ".agentango" / "environments.yml").write_text(json.dumps(document))
            Repository.objects.filter(id=repository.id).update(local_path=folder)

            def found():
                return next(
                    item for item in suggestions(project.id) if item["source"] == "repository"
                )

            self.assertTrue(found()["matchesSaved"])
            save_graph(project.id, draft("develop", "main"))
            self.assertFalse(found()["matchesSaved"])

    def test_a_folder_without_files_only_has_templates(self):
        project, _, _, _ = create_domain()
        sources = {item["source"] for item in suggestions(project.id)}
        self.assertEqual(sources, {"template"})


class EnvironmentGraphApiTests(TestCase):
    origin = "http://127.0.0.1:5173"

    def setUp(self):
        self.client = Client(enforce_csrf_checks=True)
        self.project, _, _, _ = create_domain()
        self.base = f"/api/v1/projects/{self.project.id}/environment-graphs"
        response = self.client.get("/api/v1/csrf/", HTTP_ORIGIN=self.origin)
        self.csrf = response.json()["csrfToken"]

    def send(self, method, path, data):
        return getattr(self.client, method)(
            path,
            data=json.dumps(data),
            content_type="application/json",
            HTTP_ORIGIN=self.origin,
            HTTP_X_CSRFTOKEN=self.csrf,
        )

    def test_save_and_read_the_active_graph(self):
        empty = self.client.get(f"{self.base}/active/").json()
        self.assertIsNone(empty["graph"])
        self.assertIn("main", empty["protectedBranches"])
        self.assertEqual(self.client.get(f"{self.base}/active/yaml/").status_code, 404)

        response = self.send("put", f"{self.base}/active/", draft("develop", "main"))

        self.assertEqual(response.status_code, 200)
        graph = response.json()["graph"]
        self.assertEqual(graph["version"], 1)
        self.assertEqual([item["branch"] for item in graph["environments"]], ["develop", "main"])
        self.assertTrue(graph["transitions"][0]["requiresApproval"])
        self.assertEqual(self.client.get(f"{self.base}/active/").json()["graph"]["id"], graph["id"])
        exported = self.client.get(f"{self.base}/active/yaml/").json()["yaml"]
        self.assertIn("branch: develop", exported)

    def test_an_invalid_graph_is_a_validation_error(self):
        response = self.send(
            "put", f"{self.base}/active/", draft("develop", "main", approvals=[False])
        )

        self.assertEqual(response.status_code, 422)
        self.assertIn("transitions.0.requiresApproval", response.json()["error"]["fields"])

    def test_import_reads_without_saving(self):
        text = (
            "environments:\n"
            "  - {name: Develop, branch: develop}\n"
            "  - {name: Live, branch: main}\n"
            "transitions:\n"
            "  - {from: develop, to: live}\n"
        )

        response = self.send("post", f"{self.base}/import/", {"yaml": text})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["graph"]["transitions"][0]["to"], "live")
        self.assertFalse(EnvironmentGraph.objects.exists())
        self.assertEqual(self.send("post", f"{self.base}/import/", {"yaml": "["}).status_code, 422)

    def test_suggestions(self):
        results = self.client.get(f"{self.base}/suggestions/").json()["results"]
        self.assertEqual(results[0]["id"], "develop-main")

    def test_other_projects_cannot_see_or_change_the_graph(self):
        other, _, _, _ = create_domain("Other")
        save_graph(other.id, draft("develop", "main"))

        self.assertIsNone(self.client.get(f"{self.base}/active/").json()["graph"])
        self.send("put", f"{self.base}/active/", draft("main"))
        self.assertEqual(active_graph(other.id).environments.count(), 2)
        missing = "/api/v1/projects/00000000-0000-0000-0000-000000000000/environment-graphs"
        self.assertEqual(self.client.get(f"{missing}/active/").status_code, 404)

    def test_writing_needs_the_local_origin(self):
        response = self.client.put(
            f"{self.base}/active/", data=json.dumps(draft("main")), content_type="application/json"
        )
        self.assertEqual(response.status_code, 403)
        self.assertFalse(EnvironmentGraph.objects.exists())
