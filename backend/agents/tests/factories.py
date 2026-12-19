import sqlite3
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.db import connection, connections
from django.utils import timezone

from agents.models import Agent, Project, Repository, Session
from agents.runtime import registry


def create_domain(name="Alpha"):
    slug = name.lower().replace(" ", "-")
    project = Project.objects.create(name=name, slug=slug)
    repository = Repository.objects.create(
        project=project, name=f"{slug}-repo", local_path=f"/tmp/{slug}"
    )
    agent = Agent.objects.create(
        project=project,
        repository=repository,
        name=f"{name} agent",
        provider="Simulator",
    )
    session = Session.objects.create(
        project=project,
        agent=agent,
        provider="Simulator",
        origin="simulated",
        status="running",
        started_at=timezone.now(),
    )
    return project, repository, agent, session


def separate_codebase(test, project, name):
    """A codebase in a folder of its own, for an agent that works in the folder of a project, which
    only one agent can do."""
    folder = TemporaryDirectory()
    test.addCleanup(folder.cleanup)
    return Repository.objects.create(project=project, name=name, local_path=folder.name)


def end_session(session):
    Session.objects.filter(id=session.id).update(status="cancelled", ended_at=timezone.now())


def use_database_file(test):
    """Threads that share a database in memory do not wait for each other, as in real use."""
    folder = TemporaryDirectory()
    test.addCleanup(folder.cleanup)
    path = str(Path(folder.name) / "test.sqlite3")
    connection.ensure_connection()
    copy = sqlite3.connect(path)
    connection.connection.backup(copy)
    copy.execute("PRAGMA journal_mode=WAL")
    copy.close()
    database = patch.dict(connections.settings["default"], NAME=path)
    database.start()
    test.addCleanup(database.stop)


def replaced_provider(name, **changes):
    """Patch the registered provider `name` with `changes`, for a test."""
    adapter = registry.provider_adapter(name)
    return patch.dict(registry._providers, {adapter.key: replace(adapter, **changes)})
