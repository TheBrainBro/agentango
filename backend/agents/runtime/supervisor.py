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

    def register(self, session_id, provider):
        with self._lock:
            self._providers[str(session_id)] = provider

    def get(self, session_id):
        with self._lock:
            return self._providers.get(str(session_id))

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
