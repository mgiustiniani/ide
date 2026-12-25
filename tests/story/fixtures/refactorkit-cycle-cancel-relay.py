#!/usr/bin/env python3
"""Hold the first graph request until the UI sends its cancellation."""

import json
import subprocess
import sys
from pathlib import Path


def relay():
    config = json.loads(Path(__file__).with_suffix(".json").read_text())
    with subprocess.Popen([config["daemon"]], stdin=subprocess.PIPE) as daemon:
        held = None
        first = True
        try:
            for frame in sys.stdin.buffer:
                message = json.loads(frame)
                if first and message.get("method") == "project.dependencyCycles":
                    first = False
                    held = frame
                    Path(config["marker"]).write_text(json.dumps({
                        "request": message,
                        "daemonExecutable": config["daemon"],
                        "daemonPid": daemon.pid,
                    }))
                    continue
                if held is not None:
                    request = json.loads(held)
                    if message.get("method") != "intelligence.cancel" or message["params"] != {
                        "requestId": request["params"]["requestId"],
                    }:
                        raise RuntimeError("The held inspection was not cancelled by its request ID.")
                    frame = held + frame
                    held = None
                daemon.stdin.write(frame)
                daemon.stdin.flush()
        finally:
            daemon.stdin.close()
        return daemon.wait()


if __name__ == "__main__":
    sys.exit(relay())
