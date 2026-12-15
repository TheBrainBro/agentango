import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "agentango-local-development-only")
DEBUG = os.environ.get("DJANGO_DEBUG", "false").lower() == "true"
ALLOWED_HOSTS = ["127.0.0.1", "localhost"]
AGENTANGO_ALLOWED_ORIGINS = {
    origin.strip()
    for origin in os.environ.get(
        "AGENTANGO_ALLOWED_ORIGINS",
        "http://127.0.0.1:5173,http://localhost:5173",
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
CSRF_TRUSTED_ORIGINS = sorted(AGENTANGO_ALLOWED_ORIGINS)
ROOT_URLCONF = "config.urls"
INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "rest_framework",
    "agents.apps.AgentsConfig",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
]
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": BASE_DIR / "db.sqlite3",
        # IMMEDIATE takes the write lock when a transaction starts, so concurrent agents wait for
        # each other. A deferred one that reads before writing fails with "database is locked".
        "OPTIONS": {"timeout": 20, "transaction_mode": "IMMEDIATE"},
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
