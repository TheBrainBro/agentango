import asyncio
import threading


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

    def remove(self, session_id):
        with self._lock:
            return self._providers.pop(str(session_id), None)

    def submit(self, coroutine):
        return asyncio.run_coroutine_threadsafe(coroutine, self._loop)


supervisor = RuntimeSupervisor()
