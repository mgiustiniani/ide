#!/usr/bin/env python3
"""Gate selected real daemon responses for an isolated native UI scenario."""

import json
import pathlib
import subprocess
import sys
import threading
import time


def main() -> None:
    launcher, directory = sys.argv[1:3]
    gate = pathlib.Path(directory)
    child = subprocess.Popen([launcher], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    assert child.stdin is not None and child.stdout is not None
    held_ids: dict[object, tuple[str, int]] = {}
    gates = {
        "java.importExternalClass": ("preview", {1}),
        "refactor.discard": ("discard", {1}),
        "refactor.apply": ("apply", {2, 3}),
        "patch.rollback": ("rollback", {2}),
    }
    lock = threading.Lock()

    def forward_requests() -> None:
        counts: dict[str, int] = {}
        try:
            for frame in sys.stdin.buffer:
                try:
                    request = json.loads(frame)
                    method = request.get("method")
                    if method in gates:
                        counts[method] = counts.get(method, 0) + 1
                        label, selected = gates[method]
                        if counts[method] in selected:
                            with lock:
                                held_ids[request.get("id")] = (label, counts[method])
                except (ValueError, AttributeError):
                    pass
                child.stdin.write(frame)
                child.stdin.flush()
        finally:
            child.stdin.close()

    threading.Thread(target=forward_requests, daemon=True).start()
    try:
        for frame in child.stdout:
            try:
                reply = json.loads(frame)
                with lock:
                    held = held_ids.pop(reply.get("id"), None) if "method" not in reply else None
            except (ValueError, AttributeError):
                held = None
            if held is not None:
                label, number = held
                if label in ("apply", "discard", "rollback"):
                    (gate / f"{label}-{number}.response").write_bytes(frame)
                elif label == "preview":
                    plan_id = reply.get("result", {}).get("planId")
                    if isinstance(plan_id, str):
                        (gate / f"{label}-{number}.plan").write_text(plan_id)
                (gate / f"{label}-{number}.held").write_text("response received\n")
                release = gate / f"{label}-{number}.release"
                deadline = time.monotonic() + 45
                while not release.exists() and time.monotonic() < deadline:
                    time.sleep(0.02)
                if not release.exists():
                    raise TimeoutError("controlled response was not released")
                if release.read_text().strip() == "disconnect":
                    return
            sys.stdout.buffer.write(frame)
            sys.stdout.buffer.flush()
            if held is not None:
                (gate / f"{label}-{number}.forwarded").write_text("forwarded\n")
    finally:
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=2)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=2)


if __name__ == "__main__":
    main()
