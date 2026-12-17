from django.apps import AppConfig


class AgentsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "agents"

    def ready(self):
        # Registers the SQLite signal receiver. Not at the top of the file: Django recommends
        # importing receivers here, once the app registry is ready.
        from .db import sqlite  # noqa: F401

        # Not at the top of the file either: the runtime imports the models, which need the app
        # registry to be ready.
        from .runtime.plugins import load_installed_providers

        load_installed_providers()
