"""The smallest provider adapter, the example of docs/adapters.md. It answers with what it got."""

from agents.runtime import ProviderAdapter
from agents.runtime.availability import ProviderAvailability
from agents.runtime.base import SessionProvider
from agents.runtime.model_catalog import model

CAPABILITIES = {
    "start": "supported",
    "resume": "unsupported",
    "send": "supported",
    "cancel": "supported",
    "approvals": "unsupported",
    "messages": "supported",
    "artifacts": "unsupported",
    "usage": "unsupported",
    "externalSessions": "unsupported",
}


class EchoProvider(SessionProvider):
    name = "Echo"

    async def _open(self, resume_id):
        # A real adapter starts its process or connects to it here.
        pass

    async def _run_turn(self, instruction, command_id, attachments=()):
        await self._events(
            self._message("assistant", f"Echo: {instruction}", command_id),
            self._status("waiting_for_input"),
        )

    async def _change_preferences(self, preferences):
        pass

    async def _interrupt(self):
        pass

    def _has_background_work(self):
        return False

    def _process_id(self):
        return None

    async def _close(self):
        pass

    def _release_pending_answers(self):
        pass

    async def resolve_approval(self, approval_id, resolution):
        pass

    async def resolve_question(self, question_id, reply):
        pass


def echo_availability():
    return ProviderAvailability("echo", "Echo", True, True, "1.0", None, CAPABILITIES)


def echo_models(_availability):
    return [model("echo-1", "Echo 1", approval_modes=["ask"])]


ECHO = ProviderAdapter("Echo", EchoProvider, echo_availability, echo_models)
