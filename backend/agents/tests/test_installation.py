import io
import json
import os
import re
import socket
import sqlite3
import stat
import subprocess
import sys
import threading
from contextlib import closing
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.core.exceptions import ImproperlyConfigured
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import RequestFactory, SimpleTestCase, override_settings

from agents.services.installation import (
    back_up,
    import_development_database,
    port_problem,
)
from config import local_data
from config.frontend import frontend

BACKEND = Path(__file__).parents[2]
PRINT_SETTINGS = """
import json, django
django.setup()
from django.conf import settings
print(json.dumps({
    "database": str(settings.DATABASES["default"]["NAME"]),
    "origins": sorted(settings.AGENTANGO_ALLOWED_ORIGINS),
    "secret": settings.SECRET_KEY,
}))
"""


def settings_with(**variables):
    result = subprocess.run(
        [sys.executable, "-c", PRINT_SETTINGS],
        cwd=BACKEND,
        env={
            "HOME": os.environ.get("HOME", "/"),
            "DJANGO_SETTINGS_MODULE": "config.settings",
            **variables,
        },
        capture_output=True,
        check=True,
        text=True,
        timeout=60,
    )
    return json.loads(result.stdout)


def create_database(path, rows):
    with closing(sqlite3.connect(path)) as database:
        database.execute("PRAGMA journal_mode = WAL")
        database.execute("CREATE TABLE note (text TEXT)")
        database.executemany("INSERT INTO note VALUES (?)", [(row,) for row in rows])
        database.commit()


def read_database(path):
    with closing(sqlite3.connect(path)) as database:
        return [row for (row,) in database.execute("SELECT text FROM note")]


class LocalDataTests(SimpleTestCase):
    def test_development_keeps_the_data_in_the_checkout(self):
        self.assertIsNone(local_data.data_dir({}))
        self.assertIsNone(local_data.data_dir({"AGENTANGO_DATA_DIR": " "}))

    def test_the_data_folder_can_start_with_the_home_folder(self):
        folder = local_data.data_dir({"AGENTANGO_DATA_DIR": "~/agentango-data"})

        self.assertEqual(folder, Path.home() / "agentango-data")

    def test_port(self):
        self.assertEqual(local_data.port({}), 8765)
        self.assertEqual(local_data.port({"AGENTANGO_PORT": "9000"}), 9000)
        for wrong in ("http", "0", "70000", "-1"):
            with self.subTest(wrong), self.assertRaises(ImproperlyConfigured):
                local_data.port({"AGENTANGO_PORT": wrong})

    def test_the_secret_key_is_created_once_and_only_this_user_can_read_it(self):
        with TemporaryDirectory() as parent:
            folder = Path(parent, "data")

            key = local_data.secret_key(folder)

            self.assertGreaterEqual(len(key), 50)
            self.assertEqual(local_data.secret_key(folder), key)
            self.assertEqual(stat.S_IMODE((folder / "secret_key").stat().st_mode), 0o600)
            self.assertEqual(stat.S_IMODE(folder.stat().st_mode), 0o700)
            self.assertEqual([path.name for path in folder.iterdir()], ["secret_key"])

    def test_an_empty_secret_key_is_an_error(self):
        with TemporaryDirectory() as folder:
            Path(folder, "secret_key").write_text("\n")

            with self.assertRaisesMessage(ImproperlyConfigured, "is empty"):
                local_data.secret_key(Path(folder))

    def test_the_installed_app_uses_its_data_folder_and_its_port(self):
        with TemporaryDirectory() as data:
            settings = settings_with(AGENTANGO_DATA_DIR=data, AGENTANGO_PORT="9001")
            key = Path(data, "secret_key").read_text()

        self.assertEqual(settings["database"], str(Path(data, "agentango.sqlite3")))
        self.assertEqual(settings["origins"], ["http://127.0.0.1:9001", "http://localhost:9001"])
        self.assertEqual(settings["secret"], key)

    def test_development_settings_stay_as_they_were(self):
        settings = settings_with()

        self.assertEqual(settings["database"], str(BACKEND / "db.sqlite3"))
        self.assertEqual(settings["origins"], ["http://127.0.0.1:5173", "http://localhost:5173"])
        self.assertEqual(settings["secret"], "agentango-local-development-only")

    def test_a_secret_key_in_the_environment_wins(self):
        with TemporaryDirectory() as data:
            settings = settings_with(AGENTANGO_DATA_DIR=data, DJANGO_SECRET_KEY="chosen")

            self.assertFalse(Path(data, "secret_key").exists())

        self.assertEqual(settings["secret"], "chosen")


class DatabaseImportTests(SimpleTestCase):
    def test_the_first_start_copies_the_data_of_make_dev_and_keeps_the_original(self):
        with TemporaryDirectory() as folder:
            source, destination = (
                Path(folder, "db.sqlite3"),
                Path(folder, "data", "agentango.sqlite3"),
            )
            create_database(source, ["first"])
            # An open connection keeps its last writes in the WAL file only.
            with closing(sqlite3.connect(source)) as open_database:
                open_database.execute("INSERT INTO note VALUES ('in the wal')")
                open_database.commit()

                copied = import_development_database(source, destination)

            self.assertTrue(copied)
            # Before reading it: closing a connection to a database in WAL mode can leave its
            # -wal and -shm files, depending on the version of SQLite.
            self.assertEqual(
                [path.name for path in destination.parent.iterdir()], [destination.name]
            )
            self.assertEqual(read_database(destination), ["first", "in the wal"])
            self.assertEqual(read_database(source), ["first", "in the wal"])

    def test_it_never_replaces_the_data_of_the_installed_app(self):
        with TemporaryDirectory() as folder:
            source, destination = Path(folder, "db.sqlite3"), Path(folder, "agentango.sqlite3")
            create_database(source, ["development"])
            create_database(destination, ["installed"])

            copied = import_development_database(source, destination)

            self.assertFalse(copied)
            self.assertEqual(read_database(destination), ["installed"])

    def test_without_data_of_make_dev_it_starts_empty(self):
        with TemporaryDirectory() as folder:
            destination = Path(folder, "agentango.sqlite3")

            copied = import_development_database(Path(folder, "db.sqlite3"), destination)

            self.assertFalse(copied)
            self.assertFalse(destination.exists())

    def test_a_failed_copy_leaves_nothing_behind(self):
        with TemporaryDirectory() as folder:
            source, destination = Path(folder, "db.sqlite3"), Path(folder, "agentango.sqlite3")
            source.write_text("not a database")

            with self.assertRaises(sqlite3.DatabaseError):
                import_development_database(source, destination)

            self.assertEqual([path.name for path in Path(folder).iterdir()], ["db.sqlite3"])


class BackupTests(SimpleTestCase):
    def test_it_keeps_the_last_five_copies(self):
        with TemporaryDirectory() as folder:
            database, backups = Path(folder, "agentango.sqlite3"), Path(folder, "backups")
            create_database(database, ["kept"])

            made = [back_up(database, backups) for _ in range(7)]

            self.assertEqual(sorted(backups.iterdir()), made[2:])
            self.assertEqual(read_database(made[-1]), ["kept"])


class HealthHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b'{"service": "agentango", "status": "ok"}')

    def log_message(self, *args):
        pass


class PortTests(SimpleTestCase):
    def test_a_free_port(self):
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]

        self.assertIsNone(port_problem("127.0.0.1", port))

    def test_a_port_free_again_right_after_a_restart(self):
        server = socket.socket()
        server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        server.bind(("127.0.0.1", 0))
        server.listen()
        port = server.getsockname()[1]
        client = socket.create_connection(("127.0.0.1", port))
        connection, _ = server.accept()
        # The server closes first, as when Agentango stops: its side stays in TIME_WAIT.
        connection.close()
        client.close()
        server.close()

        self.assertIsNone(port_problem("127.0.0.1", port))

    def test_a_port_where_another_server_listens_with_reuse(self):
        with socket.socket() as other:
            other.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            other.bind(("127.0.0.1", 0))
            other.listen()
            port = other.getsockname()[1]

            problem = port_problem("127.0.0.1", port)

        self.assertIn("is in use by another program", problem)

    def test_a_port_used_by_another_program(self):
        with socket.socket() as other:
            other.bind(("127.0.0.1", 0))
            other.listen()
            port = other.getsockname()[1]

            problem = port_problem("127.0.0.1", port)

        self.assertIn(f"Port {port} is in use by another program", problem)
        self.assertIn("AGENTANGO_PORT", problem)

    def test_agentango_already_running(self):
        server = HTTPServer(("127.0.0.1", 0), HealthHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            port = server.server_address[1]

            problem = port_problem("127.0.0.1", port)
        finally:
            server.shutdown()
            server.server_close()

        self.assertEqual(problem, f"Agentango is already running at http://127.0.0.1:{port}.")


class FrontendTests(SimpleTestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name, "dist")
        (self.root / "assets").mkdir(parents=True)
        (self.root / "index.html").write_text("<html>app</html>")
        (self.root / "island.html").write_text("<html>island</html>")
        (self.root / "assets" / "index-1a2b.js").write_text("console.log('app')")
        (self.root / "favicon.png").write_bytes(b"png")
        Path(folder.name, "secret.txt").write_text("secret")
        installed = override_settings(AGENTANGO_INSTALLED=True, AGENTANGO_FRONTEND_DIR=self.root)
        installed.enable()
        self.addCleanup(installed.disable)

    def content(self, response):
        return response.content

    def test_the_app_opens_at_any_address(self):
        for address in ("/", "/projects/1"):
            with self.subTest(address):
                response = self.client.get(address)

                self.assertEqual(response.status_code, 200)
                self.assertEqual(self.content(response), b"<html>app</html>")
                self.assertEqual(response["Cache-Control"], "no-cache")

    def test_other_pages_are_not_kept_from_an_old_build(self):
        response = self.client.get("/island.html")

        self.assertEqual(self.content(response), b"<html>island</html>")
        self.assertEqual(response["Cache-Control"], "no-cache")

    def test_the_app_runs_only_its_own_scripts(self):
        for address in ("/", "/assets/index-1a2b.js"):
            with self.subTest(address):
                policy = dict(
                    rule.split(" ", 1)
                    for rule in self.client.get(address)["Content-Security-Policy"].split("; ")
                )

                self.assertEqual(policy["script-src"], "'self' 'wasm-unsafe-eval'")
                self.assertEqual(policy["object-src"], "'none'")
                self.assertEqual(policy["frame-ancestors"], "'none'")

    def test_the_pages_have_no_inline_scripts_or_styles(self):
        # The Content Security Policy of the app and of the desktop app would block them.
        for page in ("frontend/index.html", "frontend/island.html", "desktop/loading/index.html"):
            with self.subTest(page):
                html = (BACKEND.parent / page).read_text()

                self.assertEqual(re.findall(r"<script(?![^>]*\bsrc=)[^>]*>", html), [])
                self.assertNotIn("<style", html)

    def test_files_of_the_build(self):
        script = self.client.get("/assets/index-1a2b.js")
        icon = self.client.get("/favicon.png")

        self.assertEqual(self.content(script), b"console.log('app')")
        self.assertIn("javascript", script["Content-Type"])
        self.assertEqual(script["Cache-Control"], "public, max-age=31536000, immutable")
        self.assertEqual(self.content(icon), b"png")
        self.assertNotIn("immutable", icon.get("Cache-Control", ""))

    def test_no_file_outside_the_build(self):
        request = RequestFactory().get("/")

        response = frontend(request, "../secret.txt")

        self.assertEqual(self.content(response), b"<html>app</html>")

    def test_the_api_is_never_the_app(self):
        response = self.client.get("/api/v1/unknown/")

        self.assertEqual(response.status_code, 404)
        self.assertNotIn(b"app", response.content)

    def test_an_interface_that_is_not_built(self):
        (self.root / "index.html").unlink()

        response = self.client.get("/")

        self.assertEqual(response.status_code, 503)
        self.assertIn(b"make start", response.content)

    def test_make_dev_does_not_serve_it(self):
        with override_settings(AGENTANGO_INSTALLED=False):
            response = self.client.get("/")

        self.assertEqual(response.status_code, 404)

    def test_health_says_it_is_installed(self):
        response = self.client.get("/api/health/")

        self.assertEqual(response.json()["mode"], "installed")


class StartCommandTests(SimpleTestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        (self.folder / "dist").mkdir()
        (self.folder / "dist" / "index.html").write_text("app")
        installed = override_settings(
            AGENTANGO_INSTALLED=True,
            AGENTANGO_DATA_DIR=self.folder / "data",
            AGENTANGO_FRONTEND_DIR=self.folder / "dist",
            AGENTANGO_PORT=8765,
        )
        installed.enable()
        self.addCleanup(installed.disable)

    def test_it_needs_the_data_folder_of_make_start(self):
        with override_settings(AGENTANGO_INSTALLED=False):
            with self.assertRaisesMessage(CommandError, "make start"):
                call_command("start")

    def test_it_needs_the_built_interface(self):
        (self.folder / "dist" / "index.html").unlink()

        with self.assertRaisesMessage(CommandError, "The interface is not built"):
            call_command("start")

    @patch("agents.management.commands.start.port_problem")
    def test_a_busy_port_stops_it_before_touching_the_data(self, problem):
        problem.return_value = "Agentango is already running at http://127.0.0.1:8765."

        with self.assertRaisesMessage(CommandError, "already running"):
            call_command("start")

        self.assertFalse((self.folder / "data").exists())

    @patch("agents.management.commands.start.call_command")
    @patch("agents.management.commands.start.back_up")
    @patch("agents.management.commands.start.pending_migrations", return_value=["0042"])
    @patch("agents.management.commands.start.port_problem", return_value=None)
    def test_a_failed_update_says_where_the_copy_from_before_is(
        self, _port, _pending, backup, migrate
    ):
        database = self.folder / "data" / "agentango.sqlite3"
        backup.return_value = self.folder / "data" / "backups" / "agentango-1.sqlite3"
        migrate.side_effect = RuntimeError("no such table")
        database.parent.mkdir()
        create_database(database, ["installed"])

        with (
            override_settings(BASE_DIR=self.folder),
            patch("agents.management.commands.start.database_path", return_value=database),
            self.assertRaises(CommandError) as raised,
        ):
            call_command("start")

        self.assertIn("could not be updated: no such table", str(raised.exception))
        self.assertIn(str(backup.return_value), str(raised.exception))
        backup.assert_called_once_with(database, self.folder / "data" / "backups")

    @patch("agents.management.commands.start.Command.serve")
    @patch("agents.management.commands.start.call_command")
    @patch("agents.management.commands.start.pending_migrations", return_value=[])
    @patch("agents.management.commands.start.port_problem", return_value=None)
    def test_it_copies_the_data_of_make_dev_and_starts(self, _port, _pending, migrate, serve):
        database = self.folder / "data" / "agentango.sqlite3"
        create_database(self.folder / "db.sqlite3", ["mine"])

        with (
            override_settings(BASE_DIR=self.folder),
            patch("agents.management.commands.start.database_path", return_value=database),
        ):
            call_command("start", "--no-browser", stdout=io.StringIO())

        self.assertEqual(read_database(database), ["mine"])
        migrate.assert_called_once_with("migrate", interactive=False, verbosity=0)
        serve.assert_called_once_with(8765, "http://127.0.0.1:8765", open_browser=False)
