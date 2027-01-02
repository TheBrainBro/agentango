import os
from pathlib import Path

from config import local_data

BASE_DIR = Path(__file__).resolve().parent.parent

# Set by `make start`: the installed app, with its data outside the repository. Without it, as in
# `make dev`, everything stays in the checkout.
AGENTANGO_DATA_DIR = local_data.data_dir(os.environ)
AGENTANGO_INSTALLED = AGENTANGO_DATA_DIR is not None
AGENTANGO_PORT = local_data.port(os.environ)
# The built interface, which the installed app serves next to the API.
AGENTANGO_FRONTEND_DIR = BASE_DIR.parent / "frontend" / "dist"

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY") or (
    local_data.secret_key(AGENTANGO_DATA_DIR)
    if AGENTANGO_INSTALLED
    else "agentango-local-development-only"
)
DEBUG = os.environ.get("DJANGO_DEBUG", "false").lower() == "true"
ALLOWED_HOSTS = ["127.0.0.1", "localhost"]
_DEFAULT_ORIGIN_PORT = AGENTANGO_PORT if AGENTANGO_INSTALLED else 5173
AGENTANGO_ALLOWED_ORIGINS = {
    origin.strip()
    for origin in os.environ.get(
        "AGENTANGO_ALLOWED_ORIGINS",
        f"http://127.0.0.1:{_DEFAULT_ORIGIN_PORT},http://localhost:{_DEFAULT_ORIGIN_PORT}",
    ).split(",")
    if origin.strip()
}
# Outside the repositories, so their own tools do not find the copies.
AGENTANGO_WORKTREES_DIR = os.path.abspath(
    os.path.expanduser(os.environ.get("AGENTANGO_WORKTREES_DIR") or "~/.agentango/worktrees")
)
# The images that the user sends with messages, while their agent exists.
AGENTANGO_ATTACHMENTS_DIR = os.path.abspath(
    os.path.expanduser(os.environ.get("AGENTANGO_ATTACHMENTS_DIR") or "~/.agentango/attachments")
)
# The icons of the projects, found in their folders or uploaded by the user.
AGENTANGO_PROJECT_ICONS_DIR = os.path.abspath(
    os.path.expanduser(
        os.environ.get("AGENTANGO_PROJECT_ICONS_DIR") or "~/.agentango/project-icons"
    )
)
# The speech recognition engine and model of dictation, shared by every worktree.
AGENTANGO_DICTATION_DIR = os.path.abspath(
    os.path.expanduser(os.environ.get("AGENTANGO_DICTATION_DIR") or "~/.agentango/dictation")
)
CSRF_TRUSTED_ORIGINS = sorted(AGENTANGO_ALLOWED_ORIGINS)
ROOT_URLCONF = "config.urls"
INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "rest_framework",
    "agents.apps.AgentsConfig",
]
# Logs how long the actions of the user take to reach the interface. See docs/architecture.md.
AGENTANGO_TIMING = os.environ.get("AGENTANGO_TIMING", "") == "1"
MIDDLEWARE = [
    *(["agents.api.timing.TimingMiddleware"] if AGENTANGO_TIMING else []),
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
]
if AGENTANGO_TIMING:
    LOGGING = {
        "version": 1,
        "disable_existing_loggers": False,
        "formatters": {"timing": {"format": "%(asctime)s timing %(message)s"}},
        "handlers": {"timing": {"class": "logging.StreamHandler", "formatter": "timing"}},
        "loggers": {
            "agentango.timing": {"handlers": ["timing"], "level": "INFO", "propagate": False}
        },
    }
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": (
            AGENTANGO_DATA_DIR / "agentango.sqlite3"
            if AGENTANGO_INSTALLED
            else BASE_DIR / "db.sqlite3"
        ),
        # IMMEDIATE takes the write lock when a transaction starts, so concurrent agents wait for
        # each other. A deferred one that reads before writing fails with "database is locked".
        "OPTIONS": {"timeout": 20, "transaction_mode": "IMMEDIATE"},
        # A file, like the real database: an in-memory one shares its cache between threads and
        # fails at once with "database table is locked" instead of waiting for the timeout.
        "TEST": {"NAME": BASE_DIR / "test.sqlite3"},
    }
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
USE_TZ = True

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "agents.api.security.LocalSessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.AllowAny"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "EXCEPTION_HANDLER": "agents.api.errors.api_exception_handler",
}
