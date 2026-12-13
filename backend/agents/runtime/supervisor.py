import asyncio
import logging
import threading

logger = logging.getLogger(__name__)


class RuntimeSupervisor:
    def __init__(self):
        self._loop = asyncio.new_event_loop()
        self._thread = threading.Thread(target=self._loop.run_forever, daemon=True)
        self._thread.start()
        self._providers = {}
        self._lock = threading.Lock()

    def connect(self, session_id, create):
        """Return the provider of a session and whether this call created it.

        Two requests at once get the same one, so a session never has two processes."""
        with self._lock:
            provider = self._providers.get(str(session_id))
            if provider is not None and not provider.finished:
                return provider, False
            provider = self._providers[str(session_id)] = create()
            return provider, True

    def get(self, session_id):
        with self._lock:
            provider = self._providers.get(str(session_id))
            return None if provider is None or provider.finished else provider

    def submit(self, provider, coroutine):
        """Run a provider coroutine, log what it raises and forget providers that finished."""
        future = asyncio.run_coroutine_threadsafe(coroutine, self._loop)
        future.add_done_callback(lambda done: self._settle(provider, done))
        return future

    def _settle(self, provider, future):
        if not future.cancelled() and future.exception():
            logger.error(
                "Provider command failed for session %s",
                provider.session_id,
                exc_info=future.exception(),
            )
        if provider.finished:
            with self._lock:
                if self._providers.get(str(provider.session_id)) is provider:
                    del self._providers[str(provider.session_id)]


supervisor = RuntimeSupervisor()
