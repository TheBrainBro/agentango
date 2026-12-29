"""Measures the processor that the open desktop app uses, by process. It only reads.

WebKit runs the interface in processes of its own, which macOS does not show as children of the
app: they are found by the app that macOS holds responsible for them.
"""

import argparse
import ctypes
import subprocess
import sys
import time

APP = "agentango-desktop"
# They work for every app, but a loop of WebKit in the app shows here too.
SYSTEM = {"runningboardd": "macOS, process manager", "logd": "macOS, log"}
WEBKIT = {
    "com.apple.WebKit.WebContent": "interface",
    "com.apple.WebKit.Networking": "network",
    "com.apple.WebKit.GPU": "drawing",
}
# WebKit asks macOS to keep a process active a few times when the window shows or hides.
LOOP_PER_SECOND = 10


def output(*command):
    return subprocess.run(command, capture_output=True, text=True, check=True).stdout


def seconds(value):
    """`ps` prints the processor time as [days-][hours:]minutes:seconds."""
    days, _, clock = value.rpartition("-")
    total = 0.0
    for part in clock.split(":"):
        total = total * 60 + float(part)
    return total + int(days or 0) * 86400


def processes():
    """The name and the processor time of each process."""
    found = {}
    for line in output("ps", "-Axo", "pid=,time=,comm=").splitlines():
        pid, used, path = line.split(None, 2)
        found[int(pid)] = (path.rsplit("/", 1)[-1], seconds(used))
    return found


def of_the_app(running):
    responsible = ctypes.CDLL(None).responsibility_get_pid_responsible_for_pid
    apps = [pid for pid, (name, _) in running.items() if name == APP]
    labels = {pid: "app window and menu bar" for pid in apps}
    for pid, (name, _) in running.items():
        if name in WEBKIT and responsible(pid) in apps:
            labels[pid] = WEBKIT[name]
        elif name in SYSTEM:
            labels[pid] = SYSTEM[name]
    return apps, labels


def requests_to_stay_active(app, last):
    """How many times the app asked macOS to keep one of its processes active."""
    condition = f'processID == {app} AND eventMessage BEGINSWITH "Acquiring assertion"'
    log = output(
        *("/usr/bin/log", "show", "--info", "--style", "compact"),
        *("--last", f"{last}s", "--predicate", condition),
    )
    return log.count("Acquiring assertion")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=int, default=10, help="how long to measure")
    measured = max(1, parser.parse_args().seconds)

    before = processes()
    apps, labels = of_the_app(before)
    if not apps:
        sys.exit("The desktop app is not open.")
    print(f"Measuring for {measured} seconds...", flush=True)
    started = time.monotonic()
    time.sleep(measured)
    after = processes()
    elapsed = time.monotonic() - started

    rows = [
        (100 * (after[pid][1] - before[pid][1]) / elapsed, pid, label)
        for pid, label in labels.items()
        if pid in after
    ]
    print("\n   CPU      PID  Process")
    for used, pid, label in sorted(rows, reverse=True):
        print(f"{used:5.1f}%  {pid:7}  {label}")
    print("\n100% is one processor core. The agents and the backend are not included.")

    for app in apps:
        rate = requests_to_stay_active(app, measured) / measured
        if rate > LOOP_PER_SECOND:
            print(
                f"\nWebKit is in a loop: it asks macOS {rate:.0f} times per second to keep a "
                "process of the app active. Quit the app and open it again."
            )


if __name__ == "__main__":
    main()
