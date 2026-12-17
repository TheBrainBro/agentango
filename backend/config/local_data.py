"""Where an installed Agentango keeps its data.

`make start` sets `AGENTANGO_DATA_DIR`, by default `~/.agentango`, so updating the code never
touches the data. Without it, as in `make dev`, the database stays in the checkout: each worktree
of Agentango gets its own, apart from the one in real use.
"""

import os
import secrets
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

DEFAULT_PORT = 8765
SECRET_KEY_FILE = "secret_key"


def data_dir(environ):
    value = environ.get("AGENTANGO_DATA_DIR", "").strip()
    return Path(os.path.abspath(os.path.expanduser(value))) if value else None


def port(environ):
    value = environ.get("AGENTANGO_PORT", "").strip()
    if not value:
        return DEFAULT_PORT
    if not value.isdigit() or not 0 < int(value) < 65536:
        raise ImproperlyConfigured(f"AGENTANGO_PORT must be a port number, not {value!r}.")
    return int(value)


def secret_key(directory):
    """The key in `directory`, created the first time and readable only by this user."""
    path = directory / SECRET_KEY_FILE
    if not path.exists():
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        temporary = directory / f".{SECRET_KEY_FILE}.{os.getpid()}"
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(descriptor, "w") as file:
            file.write(secrets.token_urlsafe(50))
        try:
            # Fails if another process created it first: then both use that one.
            os.link(temporary, path)
        except FileExistsError:
            pass
        finally:
            temporary.unlink()
    key = path.read_text().strip()
    if not key:
        raise ImproperlyConfigured(f"{path} is empty. Delete it and a new key will be created.")
    return key
