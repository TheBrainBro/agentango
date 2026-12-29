"""Wakes the event streams when events are saved, so they send them at once instead of at their
next look. The writers run in other threads and event loops than the streams, so it only sets each
stream's `asyncio.Event` in that stream's own loop."""

import asyncio
import threading
from contextlib import contextmanager

_lock = threading.Lock()
_listeners = set()


def announce():
    """Called after the events are committed: before, a stream would not see them yet."""
    with _lock:
        listeners = list(_listeners)
    for loop, event in listeners:
        try:
            loop.call_soon_threadsafe(event.set)
        except RuntimeError:
            # Its loop closed: that stream ended, and leaves the set on its own.
            pass


@contextmanager
def listening():
    """An `asyncio.Event` that is set whenever events are saved, while the block runs."""
    listener = (asyncio.get_running_loop(), asyncio.Event())
    with _lock:
        _listeners.add(listener)
    try:
        yield listener[1]
    finally:
        with _lock:
            _listeners.discard(listener)
