"""Agents with their own branch and worktree, in real Git repositories that are temporary."""

import os
import shutil
import subprocess
import threading
import uuid
from concurrent.futures import Future
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch

from django.core.exceptions import ValidationError
from django.db import connection
from django.test import TransactionTestCase, override_settings
from django.utils import timezone

from agents.models import Agent, Event, Project, Repository, RuntimeStatus, Session
from agents.runtime.service import (
    close_conversation,
    close_idle_sessions,
    restore_workspace,
    send_instruction,
    start_session,
)
from agents.services import workspace
from agents.services.git import GitError, run_git
from agents.services.workspace import (
    describe_removal,
    open_workspace,
    remove_worktree,
    restore_worktree,
    workspace_status,
)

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

    def open(self, agent=None, new_conversation=False):
        """As a new request does, without what another one already loaded."""
        agent = Agent.objects.get(id=(agent or self.agent).id)
        return open_workspace(agent, new_conversation=new_conversation)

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
                "canRestore": False,
                "kept": None,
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


class NewConversationTests(WorkspaceTestCase):
    def setUp(self):
        super().setUp()
        git(self.code, "branch", "develop")
        Agent.objects.filter(id=self.agent.id).update(base_branch="develop")
        self.path = self.open()

    def merge(self, branch):
        """Merge a branch of the agent into develop, as a pull request does."""
        git(self.code, "switch", "--quiet", "develop")
        git(self.code, "merge", "--quiet", "--no-ff", "--message", "Merge", branch)
        tip = git(self.code, "rev-parse", "HEAD")
        git(self.code, "switch", "--quiet", "main")
        return tip

    def assert_stays(self, branch, head, reason):
        self.open(new_conversation=True)
        self.assertEqual(git(self.path, "branch", "--show-current"), branch)
        self.assertEqual(git(self.path, "rev-parse", "HEAD"), head)
        self.assertEqual(self.kept(), reason)

    def kept(self):
        return workspace_status(Agent.objects.get(id=self.agent.id))["kept"]

    def test_begins_from_the_base_when_the_last_work_was_merged(self):
        git(self.path, "switch", "--quiet", "--create", "feat/cart")
        commit(self.path, cart="1")
        tip = self.merge("feat/cart")
        # Reopening a conversation keeps it where it was.
        self.open()
        self.assertEqual(git(self.path, "branch", "--show-current"), "feat/cart")

        self.assertEqual(self.open(new_conversation=True), self.path)

        self.assertEqual(git(self.path, "branch", "--show-current"), "agentango/dev")
        self.assertEqual(git(self.path, "rev-parse", "HEAD"), tip)
        self.assertEqual((self.path / "cart").read_text(), "1")
        self.agent.refresh_from_db()
        self.assertEqual(self.agent.base_commit, tip)
        # The branch of the work stays, for whoever deletes it.
        self.assertIn("feat/cart", git(self.code, "branch", "--list", "feat/cart"))

    def test_keeps_the_work_that_is_not_merged_or_not_committed(self):
        git(self.path, "switch", "--quiet", "--create", "feat/cart")
        tip = commit(self.path, cart="1")
        self.assert_stays(
            "feat/cart",
            tip,
            "This conversation keeps branch feat/cart because it has commits that are not in "
            "develop yet.",
        )

        self.merge("feat/cart")
        write(self.path, {"draft": "1"})
        self.assert_stays(
            "feat/cart",
            tip,
            "This conversation keeps branch feat/cart because it has uncommitted changes.",
        )
        self.assertEqual((self.path / "draft").read_text(), "1")

    def test_keeps_the_commits_that_are_only_in_the_branch_of_the_agent(self):
        own = commit(self.path, own="1")
        git(self.path, "switch", "--quiet", "--create", "feat/cart", "develop")
        tip = commit(self.path, cart="1")
        self.merge("feat/cart")

        self.assert_stays(
            "feat/cart",
            tip,
            "This conversation keeps branch feat/cart because branch agentango/dev has commits "
            "that are not in develop.",
        )
        self.assertEqual(git(self.code, "rev-parse", "agentango/dev"), own)

    def test_says_why_it_kept_the_branch_only_while_it_is_there(self):
        git(self.path, "switch", "--quiet", "--create", "feat/cart")
        commit(self.path, cart="1")
        self.open(new_conversation=True)
        self.assertIn("feat/cart", self.kept())
        changed = Event.objects.filter(type="workspace.changed")
        self.assertEqual(
            changed.get().payload,
            {
                "branch": "feat/cart",
                "keptReason": "This conversation keeps branch feat/cart because it has commits "
                "that are not in develop yet.",
            },
        )
        # The same reason again says nothing new.
        self.open(new_conversation=True)
        self.assertEqual(changed.count(), 1)

        # The agent went to another branch, where the reason does not apply.
        git(self.path, "switch", "--quiet", "--create", "feat/other")
        self.assertIsNone(self.kept())
        self.assertEqual(changed.last().payload, {"branch": "feat/other", "keptReason": None})
        # Nor when it comes back: it was about a conversation that is over.
        git(self.path, "switch", "--quiet", "feat/cart")
        self.assertIsNone(self.kept())
        self.assertEqual(changed.count(), 2)
        self.open(new_conversation=True)

        # Once it is merged, the next conversation begins from the base and forgets it.
        self.merge("feat/cart")
        self.open(new_conversation=True)
        self.assertEqual(git(self.path, "branch", "--show-current"), "agentango/dev")
        self.assertIsNone(self.kept())
        self.agent.refresh_from_db()
        self.assertEqual((self.agent.kept_branch, self.agent.kept_reason), ("", ""))
        self.assertEqual(changed.last().payload, {"branch": "agentango/dev", "keptReason": None})
        # Already in its base, a new conversation has nothing to say.
        count = changed.count()
        self.open(new_conversation=True)
        self.assertEqual(changed.count(), count)

    def test_keeps_the_worktree_when_the_base_no_longer_has_its_folder(self):
        commit(self.code, web__index="1")
        git(self.code, "branch", "--force", "develop")
        _, agent = self.create_agent("Web", self.code / "web", "Web", base_branch="develop")
        path = self.open(agent)
        head = git(path, "rev-parse", "HEAD")
        git(self.code, "switch", "--quiet", "develop")
        git(self.code, "rm", "--quiet", "-r", "web")
        git(self.code, "commit", "--quiet", "--message", "Move")
        git(self.code, "switch", "--quiet", "main")

        self.assertEqual(self.open(agent, new_conversation=True), path)

        self.assertEqual(git(path, "rev-parse", "HEAD"), head)
        self.assertEqual((path / "index").read_text(), "1")

    def test_begins_from_the_remote_when_the_local_base_is_behind(self):
        remote = self.folder / "remote.git"
        git(self.folder, "init", "--quiet", "--bare", str(remote))
        git(self.code, "remote", "add", "org", str(remote))
        git(self.code, "push", "--quiet", "org", "develop")
        other = self.folder / "other"
        git(self.folder, "clone", "--quiet", "--branch", "develop", str(remote), str(other))
        tip = commit(other, merged="1")
        git(other, "push", "--quiet", "origin", "develop")
        # The local develop does not follow the remote, and it is behind.

        self.open(new_conversation=True)

        self.assertEqual(git(self.path, "rev-parse", "HEAD"), tip)
        self.assertEqual(git(self.code, "rev-parse", "org/develop"), tip)

    def test_without_a_connection_begins_from_what_git_has(self):
        git(self.code, "remote", "add", "org", str(self.folder / "gone.git"))
        git(self.code, "update-ref", "refs/remotes/org/develop", "develop")
        tip = commit(self.path, merged="1")
        git(self.code, "update-ref", "refs/heads/develop", tip)
        git(self.path, "switch", "--quiet", "--detach", "HEAD~1")

        self.open(new_conversation=True)

        self.assertEqual(git(self.path, "branch", "--show-current"), "agentango/dev")
        self.assertEqual(git(self.path, "rev-parse", "HEAD"), tip)


class RemoveWorktreeTests(WorkspaceTestCase):
    def setUp(self):
        super().setUp()
        commit(self.code, **{".gitignore": ".env\nlocal/\n"})
        write(self.code, {".env": "SECRET=1"})
        self.path = self.open()
        self.agent.refresh_from_db()

    def assert_kept(self, reason):
        self.assertIn(reason, describe_removal(self.agent)["reason"])
        with self.assertRaises(ValidationError) as caught:
            remove_worktree(self.agent)
        self.assertIn(reason, " ".join(caught.exception.messages))
        self.assertTrue(self.path.is_dir())

    def branches(self):
        return git(self.code, "for-each-ref", "--format=%(refname:short)", "refs/heads").split()

    def test_removes_the_folder_and_a_branch_without_commits(self):
        removal = describe_removal(self.agent)
        # The copy of .env is the same as the one of the user, so nothing is lost with it.
        expected = {"available": True, "reason": None, "ignoredFiles": [], "keptBranches": []}
        self.assertEqual(removal, expected)

        remove_worktree(self.agent)

        self.assertFalse(self.path.exists())
        self.assertEqual(self.branches(), ["main"])
        self.assertEqual((self.code / ".env").read_text(), "SECRET=1")
        # If the agent is not deleted in the end, it can still work.
        self.assertTrue(self.open().is_dir())

    def test_says_which_ignored_files_are_only_there(self):
        write(self.path, {".env": "SECRET=2", "local/data": "1"})

        self.assertEqual(describe_removal(self.agent)["ignoredFiles"], [".env", "local/"])

    def test_keeps_what_is_not_committed(self):
        write(self.path, {"new": "1"})
        self.assert_kept("changes that are not committed")
        (self.path / "new").unlink()
        write(self.path, {"README": "Changed"})
        self.assert_kept("changes that are not committed")

        # Git only looks at the new files if its settings say so.
        git(self.path, "checkout", "README")
        git(self.code, "config", "status.showUntrackedFiles", "no")
        write(self.path, {"new": "1"})
        self.assert_kept("changes that are not committed")

    def test_keeps_the_commits_that_are_in_no_branch(self):
        git(self.path, "switch", "--quiet", "--detach")
        commit(self.path, work="1")

        self.assert_kept("commits that are not in any branch")

    def test_keeps_the_branches_with_commits(self):
        commit(self.path, work="1")
        # It is also in a remote, where it can be deleted later.
        git(self.code, "update-ref", "refs/remotes/org/agentango/dev", "agentango/dev")
        self.assertEqual(describe_removal(self.agent)["keptBranches"], ["agentango/dev"])

        remove_worktree(self.agent)

        self.assertFalse(self.path.exists())
        self.assertEqual(self.branches(), ["agentango/dev", "main"])

    def test_removes_a_branch_that_was_merged(self):
        commit(self.path, work="1")
        git(self.code, "merge", "--quiet", "agentango/dev")

        remove_worktree(self.agent)

        self.assertEqual(self.branches(), ["main"])

    def test_keeps_the_branch_that_the_agent_changed_to(self):
        git(self.path, "switch", "--quiet", "--create", "feat/cart")
        self.assertEqual(describe_removal(self.agent)["keptBranches"], ["feat/cart"])

        remove_worktree(self.agent)

        self.assertEqual(self.branches(), ["feat/cart", "main"])

    def test_a_branch_that_was_renamed_does_not_stop_it(self):
        git(self.path, "branch", "--move", "feat/cart")

        remove_worktree(self.agent)

        self.assertEqual(self.branches(), ["feat/cart", "main"])

    def test_never_removes_the_folder_of_the_project(self):
        Agent.objects.filter(id=self.agent.id).update(workspace_path=str(self.code))
        self.assert_kept("not a worktree of its project anymore")

        _, shared = self.create_agent(
            "Shop", self.code, "Shared", self.project, workspace_mode="folder"
        )
        with self.assertRaisesMessage(ValidationError, "works in the folder of the project"):
            remove_worktree(shared)
        self.assertTrue((self.code / "README").is_file())


class RestoreWorktreeTests(WorkspaceTestCase):
    def setUp(self):
        super().setUp()
        commit(self.code, **{".gitignore": ".env\n", "web/index": "1"})
        write(self.code, {".env": "SECRET=1"})
        self.path = self.open()
        self.agent.refresh_from_db()

    def restore(self):
        restore_worktree(Agent.objects.get(id=self.agent.id))

    def test_creates_the_folder_again_with_its_commits(self):
        tip = commit(self.path, work="1")
        shutil.rmtree(self.path)
        self.assertTrue(workspace_status(self.agent)["canRestore"])

        self.restore()

        self.assertEqual(git(self.path, "rev-parse", "HEAD"), tip)
        self.assertEqual((self.path / ".env").read_text(), "SECRET=1")
        self.assertEqual(self.open(), self.path)

    def test_returns_to_the_branch_or_the_commit_where_the_agent_was(self):
        git(self.path, "switch", "--quiet", "--create", "feat/cart")
        commit(self.path, work="1")
        shutil.rmtree(self.path)
        status = workspace_status(self.agent)
        self.assertEqual(status["branch"], "feat/cart")
        self.assertIn("still in the branch feat/cart", status["problem"])
        self.restore()
        self.assertEqual(git(self.path, "branch", "--show-current"), "feat/cart")

        git(self.path, "switch", "--quiet", "--detach")
        tip = commit(self.path, more="1")
        shutil.rmtree(self.path)
        self.restore()
        self.assertEqual(git(self.path, "rev-parse", "HEAD"), tip)

    def test_works_after_git_forgot_the_folder(self):
        shutil.rmtree(self.path)
        git(self.code, "worktree", "prune")

        self.restore()

        self.assertEqual(git(self.path, "branch", "--show-current"), "agentango/dev")

    def test_restores_the_whole_repository_of_a_subfolder(self):
        _, agent = self.create_agent("Web", self.code / "web", "Web")
        path = self.open(agent)
        agent.refresh_from_db()
        path.joinpath("index").unlink()
        path.rmdir()
        # The worktree is there, so creating it would lose what it has.
        self.assertFalse(workspace_status(agent)["canRestore"])
        shutil.rmtree(path.parent)

        restore_worktree(agent)

        self.assertEqual((path / "index").read_text(), "1")

    def test_does_not_take_a_branch_that_is_in_use(self):
        shutil.rmtree(self.path)
        git(self.code, "worktree", "prune")
        git(self.code, "switch", "--quiet", "agentango/dev")

        with self.assertRaisesMessage(ValidationError, "is in use in"):
            self.restore()

        self.assertFalse(self.path.exists())

    def test_says_when_nothing_can_be_restored(self):
        with self.assertRaisesMessage(ValidationError, "already exists"):
            self.restore()
        shutil.rmtree(self.path)
        git(self.code, "worktree", "prune")
        git(self.code, "branch", "--delete", "--force", "agentango/dev")

        self.assertFalse(workspace_status(self.agent)["canRestore"])
        with self.assertRaisesMessage(ValidationError, "does not exist either"):
            self.restore()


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

    def test_a_new_conversation_begins_from_the_base(self):
        path = self.open()
        git(path, "switch", "--quiet", "--create", "feat/cart")
        commit(path, cart="1")
        git(self.code, "merge", "--quiet", "--no-ff", "--message", "Merge", "feat/cart")

        self.start(self.agent)

        self.assertEqual(git(path, "branch", "--show-current"), "agentango/dev")
        self.assertEqual(git(path, "rev-parse", "HEAD"), git(self.code, "rev-parse", "main"))

    def merged_work(self):
        """A worktree in a branch that is already merged, and an idle conversation."""
        path = self.open()
        git(path, "switch", "--quiet", "--create", "feat/cart")
        commit(path, cart="1")
        git(self.code, "merge", "--quiet", "--no-ff", "--message", "Merge", "feat/cart")
        session = Session.objects.create(
            project=self.project,
            agent=self.agent,
            provider="Codex",
            status=RuntimeStatus.WAITING_FOR_INPUT,
            started_at=timezone.now(),
        )
        return path, session

    def close(self, session):
        """New conversation, with a provider process that closes when `closed` is resolved."""
        closed = Future()
        self.supervisor.get.return_value = MagicMock()
        self.supervisor.submit.return_value = closed
        moves = []
        # Until the end of the test: the process closes later.
        deliveries = self.enterContext(patch("agents.runtime.service._deliveries"))
        deliveries.submit.side_effect = lambda function, *args: moves.append((function, args))
        close_conversation(
            project_id=self.project.id,
            agent_id=self.agent.id,
            session_id=session.id,
            command_id=uuid.uuid4(),
        )
        return closed, moves

    def move(self, moves):
        for function, args in moves:
            function(*args)

    def test_new_conversation_moves_the_worktree_once_its_process_closed(self):
        path, session = self.merged_work()
        closed, moves = self.close(session)
        # The process is still in the folder.
        self.assertEqual(moves, [])
        self.assertEqual(git(path, "branch", "--show-current"), "feat/cart")

        Session.objects.filter(id=session.id).update(status=RuntimeStatus.CANCELLED)
        closed.set_result(None)
        self.move(moves)

        self.assertEqual(git(path, "branch", "--show-current"), "agentango/dev")
        self.assertEqual(git(path, "rev-parse", "HEAD"), git(self.code, "rev-parse", "main"))
        self.assertTrue(Event.objects.filter(type="workspace.changed").exists())

    def test_new_conversation_leaves_the_worktree_to_a_conversation_that_began(self):
        path, session = self.merged_work()
        closed, moves = self.close(session)
        Session.objects.filter(id=session.id).update(status=RuntimeStatus.CANCELLED)
        Session.objects.create(
            project=self.project,
            agent=self.agent,
            provider="Codex",
            status=RuntimeStatus.RUNNING,
            started_at=timezone.now(),
        )
        closed.set_result(None)
        self.move(moves)

        self.assertEqual(git(path, "branch", "--show-current"), "feat/cart")

    def test_a_conversation_that_did_not_close_does_not_move_the_worktree(self):
        path, session = self.merged_work()
        closed, moves = self.close(session)
        closed.set_result(None)
        self.move(moves)

        self.assertEqual(git(path, "branch", "--show-current"), "feat/cart")

    def test_closing_to_remove_an_agent_does_not_move_the_worktree(self):
        path, session = self.merged_work()
        closed = Future()
        closed.set_result(None)
        self.supervisor.get.return_value = MagicMock()
        self.supervisor.submit.return_value = closed

        with patch("agents.runtime.service._deliveries") as deliveries:
            close_idle_sessions(project_id=self.project.id, agent_id=self.agent.id)

        deliveries.submit.assert_not_called()
        self.assertEqual(git(path, "branch", "--show-current"), "feat/cart")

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

    def test_restoring_closes_the_process_that_was_in_the_deleted_folder(self):
        path = self.open()
        session = Session.objects.create(
            project=self.project,
            agent=self.agent,
            provider="Codex",
            provider_session_id="thread-1",
            status=RuntimeStatus.RUNNING,
            started_at=timezone.now(),
        )
        provider = self.supervisor.get.return_value = MagicMock()
        released = Future()
        released.set_result(None)
        self.supervisor.submit.return_value = released
        shutil.rmtree(path)
        scope = {"project_id": self.project.id, "agent_id": self.agent.id}

        with self.assertRaisesMessage(ValidationError, "Stop this agent"):
            restore_workspace(**scope)
        self.assertFalse(path.exists())

        Session.objects.filter(id=session.id).update(status=RuntimeStatus.WAITING_FOR_INPUT)
        restore_workspace(**scope)

        provider.release.assert_called_once()
        self.assertTrue(path.is_dir())
        # The conversation stays open, for the next message.
        session.refresh_from_db()
        self.assertEqual(session.status, RuntimeStatus.WAITING_FOR_INPUT)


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

    def test_deletes_the_folder_of_an_agent_only_when_it_is_asked(self):
        path = self.open()
        url = self.url(f"agents/{self.agent.id}/")
        write(path, {"new": "1"})
        session = Session.objects.create(
            project=self.project,
            agent=self.agent,
            provider="Codex",
            status=RuntimeStatus.WAITING_FOR_INPUT,
            started_at=timezone.now(),
        )

        response = self.client.delete(f"{url}?deleteWorktree=true")
        self.assertEqual(response.status_code, 422)
        self.assertIn("not committed", response.json()["error"]["message"])
        # Nothing happened, not even to its conversation.
        session.refresh_from_db()
        self.assertEqual(session.status, RuntimeStatus.WAITING_FOR_INPUT)
        self.assertEqual((path / "new").read_text(), "1")

        (path / "new").unlink()
        Session.objects.filter(id=session.id).update(status=RuntimeStatus.RUNNING)
        self.assertEqual(self.client.delete(f"{url}?deleteWorktree=true").status_code, 422)
        self.assertTrue(path.is_dir())

        Session.objects.filter(id=session.id).update(status=RuntimeStatus.WAITING_FOR_INPUT)
        self.assertTrue(self.client.get(f"{url}workspace/removal/").json()["available"])
        self.assertEqual(self.client.delete(f"{url}?deleteWorktree=true").status_code, 204)
        self.assertFalse(path.exists())
        self.assertFalse(Agent.objects.filter(id=self.agent.id).exists())

    def test_restores_the_folder_of_an_agent(self):
        path = self.open()
        shutil.rmtree(path)

        response = self.send("post", f"agents/{self.agent.id}/workspace/restore/", {})

        self.assertEqual(response.status_code, 200)
        self.assertEqual((response.json()["path"], response.json()["problem"]), (str(path), None))
        self.assertTrue(path.is_dir())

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
            f"agents/{self.agent.id}/workspace/removal/",
            f"repositories/{repository_id}/worktrees/",
        ):
            self.assertEqual(self.client.get(self.url(path, other)).status_code, 404)
        restore = self.url(f"agents/{self.agent.id}/workspace/restore/", other)
        self.assertEqual(self.client.post(restore).status_code, 404)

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


class OneAgentPerFolderTests(WorkspaceTestCase):
    """Two agents in the folder of a project at the same time overwrite each other's files."""

    url = WorkspaceApiTests.url
    send = WorkspaceApiTests.send
    create = WorkspaceApiTests.create

    def setUp(self):
        super().setUp()
        Agent.objects.filter(id=self.agent.id).update(workspace_mode="folder")

    def test_a_second_agent_cannot_work_in_the_folder(self):
        response = self.create(workspaceMode="folder")

        self.assertEqual(response.status_code, 400)
        self.assertIn("Dev already works in this folder", str(response.json()))
        self.assertFalse(Agent.objects.filter(name="New").exists())
        self.assertEqual(self.create(workspaceMode="worktree").status_code, 201)

    def test_an_archived_agent_leaves_the_folder(self):
        Agent.objects.filter(id=self.agent.id).update(status="archived", archived_at=timezone.now())

        self.assertEqual(self.create(workspaceMode="folder").status_code, 201)

    def test_an_agent_of_another_project_in_the_same_folder_counts(self):
        project, _ = self.create_agent("Other", self.code, workspace_mode="worktree")

        response = self.client.post(
            self.url("agents/", project),
            {
                "name": "New",
                "provider": "Codex",
                "repositoryId": str(project.repositories.get().id),
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn("An agent of another project already works", str(response.json()))

    def test_an_agent_cannot_move_to_a_folder_that_another_uses(self):
        other_code = self.create_repository("other")
        other = Repository.objects.create(project=self.project, name="other", local_path=other_code)
        moved = self.send(
            "post", "agents/", {"name": "New", "provider": "Codex", "repositoryId": str(other.id)}
        ).json()

        response = self.send(
            "patch", f"agents/{moved['id']}/", {"repositoryId": str(self.agent.repository_id)}
        )

        self.assertEqual(response.status_code, 400)
        renamed = self.send("patch", f"agents/{moved['id']}/", {"name": "B"})
        self.assertEqual(renamed.status_code, 200)

    def test_of_two_agents_already_in_the_folder_only_the_first_one_works(self):
        _, second = self.create_agent(
            "Shop", self.code, name="Second", project=self.project, workspace_mode="folder"
        )

        self.assertEqual(self.open(), self.code)
        self.assert_rejected("Dev already works in this folder", second)
