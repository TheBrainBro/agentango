"""Who is calling a tool. Agentango decides it, never the agent."""

import secrets
import threading
from dataclasses import dataclass
from uuid import UUID

SERVER_NAME = "agentango"
MCP_PATH = "/api/v1/mcp/"
# BrainBro, through Agentango: `brainbro_proxy`.
BRAINBRO_PATH = "/api/v1/brainbro/mcp/"


@dataclass(frozen=True)
class Caller:
    project_id: UUID
    agent_id: UUID


class Connections:
    """The tokens of the providers that call the tools over HTTP. Only in memory: their processes
    end with the backend."""

    def __init__(self):
        self._callers = {}
        self._port = None
        self._lock = threading.Lock()

    def remember_port(self, scope):
        """Uvicorn chooses the port, and each request says it."""
        server = scope.get("server")
        if server and server[1]:
            self._port = server[1]

    @property
    def base_url(self):
        """This backend, as the providers and the browser on this computer reach it."""
        return f"http://127.0.0.1:{self._port}" if self._port else None

    @property
    def url(self):
        return f"{self.base_url}{MCP_PATH}" if self._port else None

    @property
    def brainbro_url(self):
        return f"{self.base_url}{BRAINBRO_PATH}" if self._port else None

    def open(self, caller):
        token = secrets.token_urlsafe(32)
        with self._lock:
            self._callers[token] = caller
        return token

    def close(self, token):
        with self._lock:
            self._callers.pop(token, None)

    def caller(self, token):
        with self._lock:
            return self._callers.get(token)


connections = Connections()
