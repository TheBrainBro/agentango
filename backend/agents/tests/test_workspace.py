"""Agents with their own branch and worktree, in real Git repositories that are temporary."""

import os
import subprocess
import threading
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch

from django.core.exceptions import ValidationError
from django.db import connection
from django.test import TransactionTestCase, override_settings
from django.utils import timezone

from agents.models import Agent, Project, Repository, RuntimeStatus, Session
from agents.runtime.service import send_instruction, start_session
from agents.services import workspace
from agents.services.git import GitError, run_git
from agents.services.workspace import open_workspace, workspace_status

from .factories import use_database_file

# The settings of whoever runs the tests must not change the results.
GIT_SETTINGS = {
    "GIT_CONFIG_GLOBAL": "/dev/null",
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_AUTHOR_NAME": "Test",
    "GIT_AUTHOR_EMAIL": "test@example.com",
    "GIT_COMMITTER_NAME": "Test",
    "GIT_COMMITTER_EMAIL": "test@example.com",
}


def git(folder, *arguments):
    result = subprocess.run(
        ["git", *arguments], cwd=folder, capture_output=True, check=True, text=True
    )
    return result.stdout.strip()


def write(folder, files):
    for name, content in files.items():
        path = Path(folder, name)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)


def commit(folder, **files):
    write(folder, {name.replace("__", "/"): content for name, content in files.items()})
    git(folder, "add", ".")
    git(folder, "commit", "--quiet", "--message", "Change")
    return git(folder, "rev-parse", "HEAD")


class WorkspaceTestCase(TransactionTestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name).resolve()
        self.worktrees = self.folder / "worktrees"
        self.enterContext(patch.dict(os.environ, GIT_SETTINGS))
        self.enterContext(override_settings(AGENTANGO_WORKTREES_DIR=str(self.worktrees)))
        self.code = self.create_repository("shop")
        self.project, self.agent = self.create_agent("Shop", self.code)

    def create_repository(self, name):
        path = self.folder / name
        path.mkdir()
        git(path, "init", "--quiet", "--initial-branch=main")
        commit(path, README="Shop")
        return path

    def create_agent(self, project_name, path, name="Dev", project=None, **fields):
        if project is None:
            project = Project.objects.create(name=project_name, slug=project_name.lower())
            Repository.objects.create(project=project, name="code", local_path=str(path))
        agent = Agent.objects.create(
            project=project,
            repository=project.repositories.get(),
            name=name,
            provider="Codex",
            **{"workspace_mode": "worktree", **fields},
        )
        return project, agent

    def open(self, agent=None):
        """As a new request does, without what another one already loaded."""
        return open_workspace(Agent.objects.get(id=(agent or self.agent).id))

    def assert_rejected(self, text, agent=None):
        with self.assertRaises(ValidationError) as caught:
            self.open(agent)
        self.assertIn(text, " ".join(caught.exception.messages))

    def assert_nothing_created(self, repository=None):
        repository = repository or self.code
        self.assertEqual(git(repository, "branch", "--list", "agentango*"), "")
        self.assertEqual(len(git(repository, "worktree", "list").splitlines()), 1)
        self.assertEqual([path for path in self.worktrees.glob("*/*")], [])
        self.agent.refresh_from_db()
        self.assertEqual((self.agent.workspace_path, self.agent.branch), ("", ""))


class CreateWorktreeTests(WorkspaceTestCase):
    def test_creates_a_branch_and_a_folder_for_the_agent(self):
        path = self.open()

        self.agent.refresh_from_db()
        self.assertEqual(self.agent.workspace_path, str(path))
        self.assertEqual(self.agent.branch, "agentango/dev")
        self.assertEqual(self.agent.base_commit, git(self.code, "rev-parse", "HEAD"))
        self.assertTrue(path.is_relative_to(self.worktrees))
        self.assertEqual((path / "README").read_text(), "Shop")
        self.assertEqual(git(path, "branch", "--show-current"), "agentango/dev")
        self.assertEqual(git(self.code, "branch", "--show-current"), "main")
        # The next time it is the same one.
        self.assertEqual(self.open(), path)

    def test_an_agent_of_the_project_folder_keeps_working_there(self):
        _, agent = self.create_agent(
            "Shop", self.code, "Old", self.project, workspace_mode="folder"
        )

        self.assertEqual(self.open(agent), self.code)
        self.assert_nothing_created()

    def test_begins_from_the_chosen_branch(self):
        git(self.code, "switch", "--quiet", "--create", "feature")
        tip = commit(self.code, feature="1")
        git(self.code, "switch", "--quiet", "main")
        git(self.code, "update-ref", "refs/remotes/org/develop", tip)
        for number, base in enumerate(("feature", "org/develop")):
            with self.subTest(base=base):
                _, agent = self.create_agent(
                    "Shop", self.code, f"Agent {number}", self.project, base_branch=base
                )
                path = self.open(agent)
                self.assertEqual(git(path, "rev-parse", "HEAD"), tip)
                # Otherwise a push could go to the branch where it began.
                with self.assertRaises(subprocess.CalledProcessError):
                    git(path, "rev-parse", "--abbrev-ref", "@{upstream}")

    def test_does_not_bring_or_change_the_uncommitted_work_of_the_user(self):
        write(self.code, {"README": "Draft", "new": "1"})

        path = self.open()

        self.assertEqual((path / "README").read_text(), "Shop")
        self.assertFalse((path / "new").exists())
        self.assertEqual((self.code / "README").read_text(), "Draft")

    def test_works_in_the_same_folder_of_the_repository(self):
        commit(self.code, apps__web__index="1")
        _, agent = self.create_agent("Web", self.code / "apps" / "web")

        path = self.open(agent)

        self.assertEqual((path / "index").read_text(), "1")
        self.assertEqual(path.parts[-2:], ("apps", "web"))
        self.assertEqual(git(path, "rev-parse", "--show-toplevel"), str(path.parents[1]))
        self.assertEqual(self.open(agent), path)

    def test_never_uses_a_branch_or_a_folder_that_exists(self):
        git(self.code, "branch", "agentango/dev")
        taken = self.worktrees / f"shop-{self.project.id.hex[:8]}" / f"dev-{self.agent.id.hex[:8]}"
        write(taken, {"work": "keep"})

        path = self.open()

        self.agent.refresh_from_db()
        self.assertEqual(self.agent.branch, "agentango/dev-2")
        self.assertEqual(path.name, f"{taken.name}-2")
        self.assertEqual((taken / "work").read_text(), "keep")

    def test_a_branch_called_agentango_does_not_stop_it(self):
        git(self.code, "branch", "agentango")

        self.open()

        self.agent.refresh_from_db()
        self.assertEqual(self.agent.branch, "agentango-dev")

    def test_a_hook_of_the_project_does_not_stop_it(self):
        hook = self.code / ".git" / "hooks" / "post-checkout"
        write(hook.parent, {"post-checkout": "#!/bin/sh\nexit 1\n"})
        hook.chmod(0o755)

        self.assertTrue(self.open().is_dir())

    def test_says_why_a_folder_cannot_have_worktrees(self):
        plain = self.folder / "plain"
        plain.mkdir()
        empty = self.folder / "empty"
        empty.mkdir()
        git(empty, "init", "--quiet")
        loose = self.code / "loose"
        loose.mkdir()
        for path, reason in (
            (plain, "not a Git repository"),
            (empty, "no commits yet"),
            (loose, "loose is not in the last commit"),
        ):
            with self.subTest(path=path.name):
                _, agent = self.create_agent(path.name, path)
                self.assert_rejected(reason, agent)
        self.assert_nothing_created()

    def test_a_base_branch_that_is_gone_creates_nothing(self):
        Agent.objects.update(base_branch="gone")

        self.assert_rejected("The branch gone does not exist.")
        self.assert_nothing_created()

    def test_leaves_nothing_behind_when_it_fails_half_way(self):
        def fail(*_arguments):
            raise PermissionError("Cannot read .env")

        def fail_to_add(folder, *arguments, **options):
            if "add" in arguments:
                raise GitError("No space left on device")
            return run_git(folder, *arguments, **options)

        for name, replacement in (
            ("_copy_ignored_files", fail),
            ("run_git", fail_to_add),
        ):
            with self.subTest(name), patch.object(workspace, name, replacement):
                self.assert_rejected("The worktree could not be created.")
            self.assert_nothing_created()
        # And it can try again.
        self.assertTrue(self.open().is_dir())

    def test_is_undone_when_the_agent_is_deleted_or_the_folder_changes_meanwhile(self):
        copy = workspace._copy_ignored_files

        def change_folder(*arguments):
            copy(*arguments)
            Repository.objects.update(local_path="/elsewhere")

        with patch.object(workspace, "_copy_ignored_files", change_folder):
            self.assert_rejected("The folder of the project changed.")
        self.assert_nothing_created()
        Repository.objects.update(local_path=str(self.code))

        def delete_agent(*_arguments):
            Agent.objects.all().delete()

        with patch.object(workspace, "_copy_ignored_files", delete_agent):
            self.assert_rejected("The agent was deleted.")
        self.assertEqual(git(self.code, "branch", "--list", "agentango*"), "")

    def test_git_never_runs_inside_a_transaction(self):
        inside = []

        def spy(*arguments, **options):
            inside.append(connection.in_atomic_block)
            return run_git(*arguments, **options)

        with patch.object(workspace, "run_git", spy):
            self.open()

        self.assertTrue(inside)
        self.assertFalse(any(inside))

    def test_agents_create_their_worktrees_at_once(self):
        agents = [self.agent] + [
            # The same name in another project with the same repository, and the same agent twice.
            self.create_agent("Other", self.code)[1],
            self.create_agent("Shop", self.code, "Dev!", self.project)[1],
            self.agent,
        ]
        use_database_file(self)
        ready = threading.Barrier(len(agents), timeout=10)
        paths, errors, saved = [], [], []

        def create(agent_id):
            try:
                agent = Agent.objects.get(id=agent_id)
                ready.wait()
                paths.append(open_workspace(agent))
            except Exception as error:
                errors.append(repr(error))
            finally:
                connection.close()

        def read():
            saved.extend(Agent.objects.values_list("branch", flat=True))
            connection.close()

        def run(*threads):
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(timeout=60)

        run(*(threading.Thread(target=create, args=(agent.id,)) for agent in agents))
        run(threading.Thread(target=read))

        self.assertEqual(errors, [])
        self.assertEqual(len(set(paths)), 3)
        self.assertEqual(sorted(saved), ["agentango/dev", "agentango/dev-2", "agentango/dev-3"])


class IgnoredFilesTests(WorkspaceTestCase):
    def test_copies_the_environment_files_that_git_ignores(self):
        commit(self.code, **{".gitignore": ".env*\n!.env.example\nnode_modules/\ndb.sqlite3\n"})
        files = {
            ".env": "SECRET=1",
            "web/.env.local": "PORT=1",
            ".env.example": "SECRET=",
            "db.sqlite3": "data",
            "node_modules/package/.env": "X=1",
        }
        write(self.code, files)
        (self.code / ".env").chmod(0o600)

        path = self.open()

        self.assertEqual((path / ".env").read_text(), "SECRET=1")
        self.assertEqual((path / ".env").stat().st_mode & 0o777, 0o600)
        self.assertEqual((path / "web" / ".env.local").read_text(), "PORT=1")
        for name in (".env.example", "db.sqlite3", "node_modules"):
            self.assertFalse((path / name).exists(), name)
        self.assertEqual(git(path, "status", "--porcelain"), "")

    def test_copies_what_the_project_lists_and_nothing_else(self):
        commit(
            self.code,
            **{
                ".gitignore": ".env\nlocal/\n",
                ".worktreeinclude": "local/*.json\nnotes\n",
                "local.txt": "1",
            },
        )
        write(self.code, {".env": "1", "local/a.json": "1", "local/b.txt": "1", "notes": "1"})

        path = self.open()

        self.assertEqual([item.name for item in (path / "local").iterdir()], ["a.json"])
        self.assertFalse((path / ".env").exists())
        # It is not ignored, so it is work of the user that is not committed.
        self.assertFalse((path / "notes").exists())

    def test_does_not_copy_a_secret_that_the_branch_would_commit(self):
        git(self.code, "branch", "before")
        commit(self.code, **{".gitignore": ".env\n"})
        write(self.code, {".env": "SECRET=1"})
        Agent.objects.update(base_branch="before")

        self.assertFalse((self.open() / ".env").exists())

    def test_does_not_write_outside_the_worktree(self):
        outside = self.folder / "outside"
        outside.mkdir()
        (self.code / "config").symlink_to(outside)
        commit(self.code, **{".gitignore": ".env\n"})
        git(self.code, "branch", "linked")
        (self.code / "config").unlink()
        write(self.code, {"config/keep": "1", "config/.env": "SECRET=1"})
        Agent.objects.update(base_branch="linked")

        self.open()

        self.assertEqual(list(outside.iterdir()), [])


class ExistingWorktreeTests(WorkspaceTestCase):
    def setUp(self):
        super().setUp()
        self.path = self.open()
        self.agent.refresh_from_db()

    def test_reports_the_current_branch_and_the_uncommitted_changes(self):
        clean = workspace_status(self.agent)
        self.assertEqual(
            clean,
            {
                "mode": "worktree",
                "path": str(self.path),
                "branch": "agentango/dev",
                "uncommittedChanges": 0,
                "problem": None,
            },
        )
        git(self.path, "switch", "--quiet", "--create", "feat/cart")
        write(self.path, {"README": "Changed", "new": "1"})

        status = workspace_status(self.agent)

        self.assertEqual((status["branch"], status["uncommittedChanges"]), ("feat/cart", 2))
        # Another branch is not a problem: the agent continues there.
        self.assertEqual(self.open(), self.path)
        git(self.path, "switch", "--quiet", "--detach")
        self.assertIsNone(workspace_status(self.agent)["branch"])

    def test_says_that_the_folder_is_gone_and_does_not_use_another(self):
        commit(self.path, work="1")
        self.path.rename(self.folder / "moved")

        self.assert_rejected("does not exist")
        self.assertIn("agentango/dev", workspace_status(self.agent)["problem"])
        # Nothing was created in its place, and it works again once it is back.
        self.assertFalse(self.path.exists())
        (self.folder / "moved").rename(self.path)
        self.assertEqual(self.open(), self.path)

    def test_rejects_a_folder_that_is_not_its_worktree_anymore(self):
        (self.path / ".git").unlink()
        self.assert_rejected("not a worktree of its project anymore")

        # A folder inside the repository would find the one of the user.
        inside = self.code / "inside"
        inside.mkdir()
        Agent.objects.filter(id=self.agent.id).update(workspace_path=str(inside))
        self.assert_rejected("not a worktree of its project anymore")

        other = self.create_repository("other")
        Agent.objects.filter(id=self.agent.id).update(workspace_path=str(other))
        self.assert_rejected("not a worktree of its project anymore")

    def test_says_that_the_project_folder_is_gone(self):
        self.code.rename(self.folder / "renamed")

        self.assert_rejected("The codebase folder does not exist")
        self.assertIn("does not exist", workspace_status(self.agent)["problem"])


class WorkspaceSessionTests(WorkspaceTestCase):
    def setUp(self):
        super().setUp()
        for target in ("_require_available_provider", "supervisor"):
            patcher = patch(f"agents.runtime.service.{target}")
            mock = patcher.start()
            self.addCleanup(patcher.stop)
        self.supervisor = mock
        self.supervisor.get.return_value = None
        self.supervisor.connect.return_value = (MagicMock(), True)

    def start(self, agent):
        return start_session(
            project_id=agent.project_id,
            agent_id=agent.id,
            instruction="Go",
            command_id=uuid.uuid4(),
        )

    def opened_folder(self):
        """Where the last provider process would run."""
        _session_id, create, _start = self.supervisor.connect.call_args.args
        return create().cwd

    def test_each_agent_runs_in_its_own_folder(self):
        _, other = self.create_agent("Shop", self.code, "Other", self.project)
        _, shared = self.create_agent(
            "Shop", self.code, "Shared", self.project, workspace_mode="folder"
        )
        folders = []
        for agent in (self.agent, other, shared):
            self.start(agent)
            folders.append(self.opened_folder())

        self.assertEqual(len(set(folders)), 3)
        self.assertEqual(folders[2], self.code)

    def test_a_worktree_that_fails_does_not_start_a_session(self):
        Agent.objects.update(base_branch="gone")

        with self.assertRaisesMessage(ValidationError, "The branch gone does not exist."):
            self.start(self.agent)

        self.assertFalse(Session.objects.exists())
        self.supervisor.connect.assert_not_called()

    def test_a_conversation_reopens_in_its_worktree_or_says_why_not(self):
        path = self.open()
        session = Session.objects.create(
            project=self.project,
            agent=self.agent,
            provider="Codex",
            provider_session_id="thread-1",
            status=RuntimeStatus.DISCONNECTED,
            started_at=timezone.now(),
        )

        def send():
            send_instruction(
                project_id=self.project.id,
                agent_id=self.agent.id,
                session_id=session.id,
                instruction="Continue",
                command_id=uuid.uuid4(),
            )

        send()
        self.assertEqual(self.opened_folder(), path)
        self.supervisor.connect.reset_mock()
        path.rename(self.folder / "moved")
        with self.assertRaisesMessage(ValidationError, "does not exist"):
            send()
        self.supervisor.connect.assert_not_called()


class WorkspaceApiTests(WorkspaceTestCase):
    def url(self, path, project=None):
        return f"/api/v1/projects/{(project or self.project).id}/{path}"

    def send(self, method, path, data):
        return getattr(self.client, method)(self.url(path), data, content_type="application/json")

    def create(self, **fields):
        return self.send(
            "post",
            "agents/",
            {
                "name": "New",
                "provider": "Codex",
                "repositoryId": str(self.project.repositories.get().id),
                **fields,
            },
        )

    def worktrees_url(self):
        return f"repositories/{self.project.repositories.get().id}/worktrees/"

    def test_says_from_which_branches_an_agent_can_begin(self):
        git(self.code, "branch", "develop")
        git(self.code, "update-ref", "refs/remotes/org/main", "HEAD")
        git(self.code, "symbolic-ref", "refs/remotes/org/HEAD", "refs/remotes/org/main")
        write(self.code, {"new": "1"})

        data = self.client.get(self.url(self.worktrees_url())).json()

        self.assertTrue(data["available"])
        self.assertEqual(data["currentBranch"], "main")
        self.assertEqual(sorted(data["branches"]), ["develop", "main", "org/main"])
        self.assertEqual(data["uncommittedChanges"], 1)

    def test_says_why_there_are_no_worktrees(self):
        plain = self.folder / "plain"
        plain.mkdir()
        Repository.objects.update(local_path=str(plain))

        data = self.client.get(self.url(self.worktrees_url())).json()

        self.assertFalse(data["available"])
        self.assertEqual(data["reason"], "This folder is not a Git repository.")
        response = self.create(workspaceMode="worktree")
        self.assertEqual(response.status_code, 422)
        self.assertFalse(Agent.objects.filter(name="New").exists())

    def test_creates_an_agent_where_it_is_told_to_work(self):
        self.assertEqual(self.create(name="A").json()["workspaceMode"], "folder")
        response = self.create(name="B", workspaceMode="worktree", baseBranch="main").json()
        self.assertEqual((response["workspaceMode"], response["baseBranch"]), ("worktree", "main"))
        # Its worktree waits for the first task.
        self.assertEqual(response["workspacePath"], "")
        status = self.client.get(self.url(f"agents/{response['id']}/workspace/")).json()
        self.assertEqual((status["path"], status["problem"]), (None, None))

        gone = self.create(name="C", workspaceMode="worktree", baseBranch="gone")
        self.assertEqual(gone.status_code, 422)
        self.assertEqual(self.create(name="D", workspaceMode="cloud").status_code, 422)

    def test_an_agent_cannot_change_where_it_works(self):
        for change in ({"workspaceMode": "folder"}, {"baseBranch": "other"}):
            response = self.send("patch", f"agents/{self.agent.id}/", change)
            self.assertEqual(response.status_code, 400)
        path = self.open()
        response = self.send("patch", f"agents/{self.agent.id}/", {"repositoryId": None})
        self.assertEqual(response.status_code, 400)
        # These fields are only for reading.
        data = {"workspacePath": "/tmp", "branch": "main", "name": "Renamed"}
        self.assertEqual(self.send("patch", f"agents/{self.agent.id}/", data).status_code, 200)
        self.agent.refresh_from_db()
        self.assertEqual(self.agent.name, "Renamed")
        self.assertEqual(self.agent.workspace_path, str(path))

    def test_a_change_of_the_agent_keeps_the_worktree_that_is_created_meanwhile(self):
        clean = Agent.full_clean

        def create_meanwhile(agent):
            clean(agent)
            self.open()

        with patch.object(Agent, "full_clean", create_meanwhile):
            response = self.send("patch", f"agents/{self.agent.id}/", {"model": "other"})

        self.assertEqual(response.status_code, 200)
        self.agent.refresh_from_db()
        self.assertEqual((self.agent.model, self.agent.branch), ("other", "agentango/dev"))

    def test_archiving_and_deleting_never_lose_work(self):
        _, other = self.create_agent("Shop", self.code, "Other", self.project)
        _, last = self.create_agent("Shop", self.code, "Last", self.project)
        paths = [self.open(agent) for agent in (self.agent, other, last)]
        for path in paths:
            commit(path, committed="1")
            write(path, {"pending": "1"})

        self.send("patch", f"agents/{self.agent.id}/", {"status": "archived"})
        self.assertEqual(self.client.delete(self.url(f"agents/{other.id}/")).status_code, 204)
        self.assertEqual(self.client.delete(self.url("")).status_code, 204)

        self.assertFalse(Project.objects.exists())
        for path in paths:
            self.assertEqual((path / "pending").read_text(), "1")
            self.assertEqual(git(path, "log", "--format=%s", "main.."), "Change")

    def test_the_project_folder_does_not_change_while_agents_have_worktrees_of_it(self):
        other = self.create_repository("other")
        self.open()

        response = self.send("patch", "", {"localPath": str(other)})

        self.assertEqual(response.status_code, 422)
        self.assertIn("Dev", response.json()["error"]["message"])
        self.assertEqual(
            self.send("patch", "", {"name": "New", "localPath": str(self.code)}).status_code, 200
        )
        self.send("patch", f"agents/{self.agent.id}/", {"status": "archived"})
        self.assertEqual(self.send("patch", "", {"localPath": str(other)}).status_code, 200)

    def test_the_folders_of_another_project_are_not_found(self):
        other, _ = self.create_agent("Other", self.create_repository("other"))
        repository_id = self.project.repositories.get().id
        for path in (
            f"agents/{self.agent.id}/workspace/",
            f"repositories/{repository_id}/worktrees/",
        ):
            self.assertEqual(self.client.get(self.url(path, other)).status_code, 404)

    def test_reports_the_project_folder_of_an_agent_without_a_worktree(self):
        _, agent = self.create_agent(
            "Shop", self.code, "Shared", self.project, workspace_mode="folder"
        )
        write(self.code, {"new": "1"})
        url = self.url(f"agents/{agent.id}/workspace/")

        data = self.client.get(url).json()
        self.assertEqual((data["path"], data["branch"]), (str(self.code), "main"))
        self.assertEqual(data["uncommittedChanges"], 1)

        plain = self.folder / "plain"
        plain.mkdir()
        Repository.objects.update(local_path=str(plain))
        data = self.client.get(url).json()
        self.assertEqual((data["branch"], data["problem"]), (None, None))
