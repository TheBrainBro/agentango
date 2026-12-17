"""The provider processes that a backend which died left running.

They end with the backend when it stops, but not when it is killed or crashes. Claude Code then
finishes its turn alone, and its conversation cannot open again until it does."""

import asyncio
import logging
import os
import signal
import subprocess
import time
from contextlib import suppress
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from asgiref.sync import sync_to_async

from agents.models import Session

logger = logging.getLogger(__name__)

# What a process has to save its conversation and end.
END_TIMEOUT_SECONDS = 3
# Linux calculates when a process started, and it can change by a second.
SAME_START = timedelta(seconds=2)


@dataclass(frozen=True)
class RunningProcess:
    pid: int
    parent: int
    started_at: datetime


async def record_process(session_id, pid):
    """Remember the process of a session. Its number alone can belong to another one later."""
    process = (await asyncio.to_thread(_running_processes)).get(pid)
    await sync_to_async(Session.objects.filter(id=session_id).update)(
        process_id=process and process.pid,
        process_started_at=process and process.started_at,
    )


def end_orphan_processes():
    """End the processes of a previous backend, and the commands that they are running."""
    sessions = Session.objects.exclude(process_id=None)
    recorded = list(sessions.values_list("process_id", "process_started_at"))
    if not recorded:
        return
    running = _running_processes()
    orphans = [
        running[pid]
        for pid, started_at in recorded
        if pid in running and abs(running[pid].started_at - started_at) <= SAME_START
    ]
    if orphans:
        logger.warning("Ending %s provider processes of a previous run", len(orphans))
        _end(_with_descendants(orphans, running))
    sessions.update(process_id=None, process_started_at=None)


def _end(processes):
    _signal(processes, signal.SIGTERM)
    deadline = time.monotonic() + END_TIMEOUT_SECONDS
    while left := _still_running(processes):
        if time.monotonic() > deadline:
            _signal(left, signal.SIGKILL)
            return
        time.sleep(0.1)


def _signal(processes, number):
    for process in processes:
        with suppress(ProcessLookupError, PermissionError):
            os.kill(process.pid, number)


def _still_running(processes):
    running = _running_processes()
    return [
        process
        for process in processes
        if process.pid in running
        and abs(running[process.pid].started_at - process.started_at) <= SAME_START
    ]


def _with_descendants(processes, running):
    found = {process.pid: process for process in processes}
    pending = list(found)
    while pending:
        parent = pending.pop()
        for process in running.values():
            if process.parent == parent and process.pid not in found:
                found[process.pid] = process
                pending.append(process.pid)
    return list(found.values())


def _running_processes():
    """Every process by its number, or none when the system does not say."""
    try:
        output = subprocess.run(
            ["ps", "-axo", "pid=,ppid=,stat=,lstart="],
            # The dates have the language and the time zone of the environment.
            env={**os.environ, "LC_ALL": "C", "TZ": "UTC"},
            capture_output=True,
            text=True,
            timeout=10,
            check=True,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        logger.warning("Could not list the running processes", exc_info=True)
        return {}
    processes = {}
    for line in output.splitlines():
        try:
            pid, parent, state, started_at = line.split(None, 3)
            started = datetime.strptime(" ".join(started_at.split()), "%a %b %d %H:%M:%S %Y")
        except ValueError:
            # Without its date nobody can say that it is the same process.
            continue
        # One that ended and that its parent did not collect yet.
        if state.startswith("Z"):
            continue
        processes[int(pid)] = RunningProcess(int(pid), int(parent), started.replace(tzinfo=UTC))
    return processes
