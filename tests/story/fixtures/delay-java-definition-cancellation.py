#!/usr/bin/env python3
"""Delay one real overlay definition reply after observing its cancellation."""

import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time


def main() -> None:
    launcher, directory = sys.argv[1:3]
    gate = Path(directory)
    child = subprocess.Popen([launcher], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    assert child.stdin is not None and child.stdout is not None
    target = None
    followup = None
    lock = threading.Lock()
    cancelled = threading.Event()
    cancellation_time = 0.0

    def forward_requests() -> None:
        nonlocal target, followup, cancellation_time
        try:
            for frame in sys.stdin.buffer:
                message = json.loads(frame)
                method = message.get("method")
                params = message.get("params", {})
                with lock:
                    overlay_definition = (
                        method == "intelligence.query" and params.get("kind") == "definition"
                        and params.get("sourceAuthority", {}).get("kind") == "immutable-editor-overlay"
                    )
                    if overlay_definition and (gate / "armed").exists() and target is None:
                        try:
                            with (gate / "started.json").open("x") as record:
                                target = (message["id"], params["requestId"])
                                json.dump({"rpcId": target[0], "requestId": target[1], "pid": os.getpid()}, record)
                        except FileExistsError:
                            pass
                    elif target is not None and method == "intelligence.cancel" and params.get("requestId") == target[1]:
                        cancellation_time = time.monotonic()
                        (gate / "cancelled").touch()
                        cancelled.set()
                    elif target is not None and overlay_definition and cancelled.is_set() and followup is None:
                        followup = message["id"]
                child.stdin.write(frame)
                child.stdin.flush()
        finally:
            child.stdin.close()

    threading.Thread(target=forward_requests, daemon=True).start()
    try:
        for frame in child.stdout:
            received_at = time.monotonic()
            reply = json.loads(frame)
            reply_id = reply.get("id")
            with lock:
                held = target is not None and reply_id == target[0] and "method" not in reply
                same_session_followup = followup is not None and reply_id == followup
            if held:
                if not cancelled.wait(timeout=12):
                    raise TimeoutError("the overlay definition was never cancelled")
                remaining = cancellation_time + 1.4 - time.monotonic()
                if remaining > 0:
                    time.sleep(remaining)
                (gate / "released.json").write_text(json.dumps({
                    "afterCancelMs": round((time.monotonic() - cancellation_time) * 1000),
                    "providerReplyAfterCancelMs": round((received_at - cancellation_time) * 1000),
                    "rpcId": reply_id,
                    "providerCode": reply.get("error", {}).get("code"),
                    "providerStatus": reply.get("result", {}).get("status"),
                }))
            if same_session_followup:
                (gate / "followup.json").write_text(json.dumps({
                    "status": reply.get("result", {}).get("status"), "pid": os.getpid(),
                }))
            sys.stdout.buffer.write(frame)
            sys.stdout.buffer.flush()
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
