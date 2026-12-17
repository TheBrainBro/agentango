import threading
import time
import webbrowser
from pathlib import Path

import uvicorn
from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import DatabaseError, connection

from agents.services.installation import (
    back_up,
    import_development_database,
    pending_migrations,
    port_problem,
)

HOST = "127.0.0.1"


class Command(BaseCommand):
    help = "Start the installed Agentango: the API and the interface, in one process on 127.0.0.1."

    def add_arguments(self, parser):
        parser.add_argument(
            "--no-browser", action="store_true", help="Do not open the browser when it is ready."
        )

    def handle(self, *args, no_browser=False, **options):
        if not settings.AGENTANGO_INSTALLED:
            raise CommandError("Run `make start`, which sets AGENTANGO_DATA_DIR.")
        if not (Path(settings.AGENTANGO_FRONTEND_DIR) / "index.html").is_file():
            raise CommandError("The interface is not built. Run `make start`, which builds it.")
        port = settings.AGENTANGO_PORT
        problem = port_problem(HOST, port)
        if problem:
            raise CommandError(problem)
        self.prepare_database()
        url = f"http://{HOST}:{port}"
        self.stdout.write(f"Agentango is running at {url}. Stop it with Ctrl+C.")
        self.serve(port, url, open_browser=not no_browser)

    def prepare_database(self):
        data = Path(settings.AGENTANGO_DATA_DIR)
        data.mkdir(mode=0o700, parents=True, exist_ok=True)
        database = database_path()
        development = Path(settings.BASE_DIR) / "db.sqlite3"
        try:
            if import_development_database(development, database):
                self.stdout.write(
                    f"Copied your data from {development} to {database}. "
                    "The original stays where it was."
                )
            # A new database has nothing to lose.
            pending = database.exists() and database.stat().st_size > 0
            pending = pending and pending_migrations(connection)
            backup = back_up(database, data / "backups") if pending else None
        except (OSError, DatabaseError) as error:
            raise CommandError(f"The database in {data} could not be prepared: {error}") from error
        try:
            call_command("migrate", interactive=False, verbosity=0)
        except Exception as error:
            copy = f" A copy from before the update is in {backup}." if backup else ""
            raise CommandError(f"The database could not be updated: {error}.{copy}") from error
        finally:
            # The server opens its own connections, in other threads.
            connection.close()

    def serve(self, port, url, open_browser):
        server = uvicorn.Server(
            uvicorn.Config(
                "config.asgi:application",
                host=HOST,
                port=port,
                log_level="warning",
                timeout_graceful_shutdown=5,
            )
        )
        if open_browser:
            threading.Thread(target=open_when_ready, args=(server, url), daemon=True).start()
        server.run()


def database_path():
    return Path(settings.DATABASES["default"]["NAME"])


def open_when_ready(server, url, timeout=30):
    deadline = time.monotonic() + timeout
    while not server.started and time.monotonic() < deadline:
        time.sleep(0.1)
    if server.started:
        webbrowser.open(url)
