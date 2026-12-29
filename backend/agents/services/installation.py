"""What `make start` does before the installed app opens: its data, its migrations and its port."""

import json
import socket
import sqlite3
from contextlib import closing
from datetime import datetime
from urllib.error import URLError
from urllib.request import urlopen

from django.db.migrations.executor import MigrationExecutor

BACKUPS_KEPT = 5


def copy_database(source, destination):
    """Copy a SQLite database, also what is still only in its WAL file, even while in use."""
    destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    partial = destination.with_name(f".{destination.name}.partial")
    partial.unlink(missing_ok=True)
    try:
        with (
            closing(sqlite3.connect(f"file:{source}?mode=ro", uri=True)) as origin,
            closing(sqlite3.connect(partial)) as copy,
        ):
            origin.backup(copy)
        partial.rename(destination)
    finally:
        partial.unlink(missing_ok=True)


def import_development_database(source, destination):
    """The first time, bring the data of `make dev` with the installed app. The original stays.

    Returns whether it copied it."""
    if destination.exists() or not source.is_file():
        return False
    copy_database(source, destination)
    return True


def pending_migrations(connection):
    executor = MigrationExecutor(connection)
    return executor.migration_plan(executor.loader.graph.leaf_nodes())


def back_up(database, folder, kept=BACKUPS_KEPT):
    """Copy the database into `folder` and keep only the last `kept` copies."""
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    backup = folder / f"{database.stem}-{stamp}.sqlite3"
    copy_database(database, backup)
    backups = sorted(folder.glob(f"{database.stem}-*.sqlite3"))
    for old in backups[:-kept]:
        old.unlink()
    return backup


def port_problem(host, port):
    """Why the app cannot listen on `port`, or None when it is free."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        # As Uvicorn does: connections that just closed keep the port in TIME_WAIT for a while after
        # a restart, and they do not stop the server from listening.
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind((host, port))
            return None
        except OSError:
            pass
    if _is_agentango(host, port):
        return f"Agentango is already running at http://{host}:{port}."
    return (
        f"Port {port} is in use by another program. "
        "Close it, or start Agentango on another port with AGENTANGO_PORT=<port> make start."
    )


def _is_agentango(host, port):
    try:
        with urlopen(f"http://{host}:{port}/api/health/", timeout=2) as response:
            return json.load(response).get("service") == "agentango"
    except (URLError, OSError, ValueError, AttributeError):
        return False
