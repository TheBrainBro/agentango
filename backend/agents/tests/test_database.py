from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import SimpleTestCase, TransactionTestCase


class SQLiteConfigurationTests(SimpleTestCase):
    databases = {"default"}

    def test_sqlite_connection_safety_pragmas(self):
        if connection.vendor != "sqlite":
            self.skipTest("SQLite-specific configuration")

        with connection.cursor() as cursor:
            cursor.execute("PRAGMA foreign_keys")
            self.assertEqual(cursor.fetchone()[0], 1)
            cursor.execute("PRAGMA busy_timeout")
            self.assertEqual(cursor.fetchone()[0], 20000)
            cursor.execute("PRAGMA journal_mode")
            self.assertIn(cursor.fetchone()[0].lower(), {"wal", "memory"})


class MigrationTests(TransactionTestCase):
    def test_migration_graph_is_fully_applied(self):
        executor = MigrationExecutor(connection)

        unapplied = executor.migration_plan(executor.loader.graph.leaf_nodes("agents"))

        self.assertEqual(unapplied, [])
