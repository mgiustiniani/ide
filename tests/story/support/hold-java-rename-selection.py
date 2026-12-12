"""Hold one real daemon rename-selection response until the GUI fixture releases it."""

import json
from pathlib import Path
import subprocess
import sys
import threading
import time

daemon, marker_path, release_path, *arguments = sys.argv[1:]
marker = Path(marker_path)
release = Path(release_path)
child = subprocess.Popen([daemon, *arguments], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
selection_ids = set()


def forward_requests():
    try:
        for frame in sys.stdin.buffer:
            request = json.loads(frame)
            params = request.get("params") or {}
            if (request.get("method") == "intelligence.query"
                    and params.get("kind") == "mutationSelection"
                    and params.get("javaEditorRenameTargetSelection") is True):
                selection_ids.add(request["id"])
            child.stdin.write(frame)
            child.stdin.flush()
    except BrokenPipeError:
        pass
    finally:
        child.stdin.close()


threading.Thread(target=forward_requests, daemon=True).start()
held = False
try:
    for frame in child.stdout:
        response = json.loads(frame)
        if not held and response.get("id") in selection_ids:
            held = True
            temporary_marker = marker.with_suffix(".tmp")
            selection = (response.get("result") or {}).get("selection") or {}
            temporary_marker.write_text(json.dumps({
                "requestId": response["id"],
                "status": (response.get("result") or {}).get("status"),
                "symbolKind": (selection.get("selection") or {}).get("symbolKind"),
                "selectorHash": selection.get("selectorHash"),
            }), encoding="utf-8")
            temporary_marker.rename(marker)
            deadline = time.monotonic() + 12
            while not release.exists() and time.monotonic() < deadline:
                time.sleep(0.02)
            if not release.exists():
                raise TimeoutError("GUI did not release the rename selection")
        sys.stdout.buffer.write(frame)
        sys.stdout.buffer.flush()
    child.wait(timeout=5)
finally:
    if child.poll() is None:
        child.kill()
        child.wait()
