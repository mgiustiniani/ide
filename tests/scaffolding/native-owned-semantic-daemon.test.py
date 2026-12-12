import json
import os
import select
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path


HELPER = Path(__file__).resolve().parents[1] / "story/support/native-owned-semantic-daemon.py"
MAIN = "org.refactorkit.daemon.RefactorKitDaemonKt"
SERVER = "import time\ntime.sleep(60)\n"
DAEMON = """import pathlib, subprocess, sys, time
server = subprocess.Popen([sys.executable, sys.argv[1], '--stdio'], cwd=sys.argv[2])
pathlib.Path(sys.argv[3]).write_text(str(server.pid))
time.sleep(60)
"""
APPLICATION = """import json, subprocess, sys, time
java, daemon, server, overlay, ready, workspace, main, classpath, count = sys.argv[1:]
children = []
for index in range(int(count)):
    child = subprocess.Popen([java, daemon, server, overlay, ready + str(index), main, classpath],
        cwd=workspace, start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    children.append(child.pid)
print(json.dumps(children), flush=True)
time.sleep(60)
"""


def start_time(pid):
    stat = Path(f"/proc/{pid}/stat").read_text()
    return stat[stat.rfind(")") + 2 :].split()[19]


def wait_for_file(path):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if path.exists():
            return int(path.read_text())
        time.sleep(0.02)
    raise AssertionError("owned fixture server did not start")


class OwnedSemanticDaemonTest(unittest.TestCase):
    def exercise(self, count, target="daemon"):
        with tempfile.TemporaryDirectory(prefix="ide-owned-semantic-") as temporary:
            root = Path(temporary)
            workspace, home, installation = root / "workspace", root / "ide-home", root / "runtime"
            overlay = home / ".refactorkit-daemon-test" / "refactorkit-semantic-overlay-test"
            (installation / "runtime/bin").mkdir(parents=True)
            workspace.mkdir()
            overlay.mkdir(parents=True)
            java = installation / "runtime/bin/java"
            java.symlink_to(os.path.realpath(sys.executable))
            server, daemon, app = root / "server.py", root / "daemon.py", root / "application.py"
            server.write_text(SERVER)
            daemon.write_text(DAEMON)
            app.write_text(APPLICATION)
            environment = {**os.environ, "IDE_STORY_NATIVE_GUI_SANDBOX_PATH": str(root),
                           "IDE_WORKSPACE_ROOT": str(workspace), "IDE_HOME": str(home)}
            ready = str(root / "ready-")
            process = subprocess.Popen(
                [sys.executable, str(app), str(java), str(daemon), str(server), str(overlay),
                 ready, str(workspace), MAIN, f"{installation}/lib/*", str(count)],
                cwd=workspace, env=environment, stdout=subprocess.PIPE, text=True,
            )
            handles = []
            unrelated = None
            try:
                self.assertTrue(select.select([process.stdout], [], [], 10)[0], "fixture application did not start")
                daemon_pids = json.loads(process.stdout.readline())
                handles = [os.pidfd_open(pid) for pid in daemon_pids]
                server_pids = []
                for index in range(count):
                    server_pid = wait_for_file(Path(f"{ready}{index}"))
                    server_pids.append(server_pid)
                    handles.append(os.pidfd_open(server_pid))
                if count == 1:
                    unrelated = subprocess.Popen(
                        [str(java), str(daemon), str(server), str(overlay), str(root / "unrelated"),
                         MAIN, f"{installation}/lib/*"], cwd=workspace, start_new_session=True,
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    )
                    handles.append(os.pidfd_open(unrelated.pid))
                    handles.append(os.pidfd_open(wait_for_file(root / "unrelated")))
                identity = {"pid": process.pid, "startTime": start_time(process.pid),
                            "executable": os.path.realpath(f"/proc/{process.pid}/exe"),
                            "sandbox": str(root), "workspace": str(workspace), "ideHome": str(home)}
                request = {"application": identity, "installation": str(installation),
                           "node": os.path.realpath(sys.executable), "entrypoint": str(server),
                           "target": target}
                server_started = start_time(server_pids[0])
                if count == 1:
                    invalid = {**request, "application": {**identity, "startTime": "0"}}
                    refused = subprocess.run([sys.executable, str(HELPER), json.dumps(invalid)],
                                             capture_output=True, text=True, timeout=10)
                    self.assertNotEqual(refused.returncode, 0)
                    invalid_target = subprocess.run(
                        [sys.executable, str(HELPER), json.dumps({**request, "target": "unknown"})],
                        capture_output=True, text=True, timeout=10,
                    )
                    self.assertNotEqual(invalid_target.returncode, 0)
                    os.kill(daemon_pids[0], 0)
                    os.kill(server_pids[0], 0)
                    self.assertIsNone(unrelated.poll())
                result = subprocess.run([sys.executable, str(HELPER), json.dumps(request)],
                                        capture_output=True, text=True, timeout=10)
                if count == 1:
                    self.assertEqual(result.returncode, 0, result.stderr)
                    stopped = json.loads(result.stdout)
                    self.assertEqual(stopped["daemonPid"], daemon_pids[0])
                    self.assertEqual(stopped["serverPid"], server_pids[0])
                    self.assertTrue(stopped["daemonStartTime"].isdigit())
                    self.assertEqual(stopped["serverStartTime"], server_started)
                    self.assertIsNone(unrelated.poll())
                    if target == "server":
                        self.assertTrue(select.select([handles[1]], [], [], 5)[0])
                        os.kill(daemon_pids[0], 0)
                        return
                    cleanup = {**stopped, "cleanup": True, "ideHome": str(home),
                               "node": request["node"], "entrypoint": str(server)}
                    wrong_group = subprocess.run(
                        [sys.executable, str(HELPER), json.dumps({**cleanup, "daemonPid": stopped["daemonPid"] + 1})],
                        capture_output=True, text=True, timeout=10,
                    )
                    self.assertNotEqual(wrong_group.returncode, 0)
                    os.kill(server_pids[0], 0)
                    stale = subprocess.run(
                        [sys.executable, str(HELPER), json.dumps({**cleanup, "serverStartTime": "0"})],
                        capture_output=True, text=True, timeout=10,
                    )
                    self.assertEqual(json.loads(stale.stdout), {"cleaned": False})
                    cleaned = subprocess.run([sys.executable, str(HELPER), json.dumps(cleanup)],
                                             capture_output=True, text=True, timeout=10)
                    self.assertEqual(cleaned.returncode, 0, cleaned.stderr)
                    self.assertEqual(json.loads(cleaned.stdout), {"cleaned": True})
                else:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn("expected one owned semantic daemon, found 2", result.stderr)
                    for pid in daemon_pids:
                        os.kill(pid, 0)
                self.assertIsNone(process.poll())
            finally:
                for handle in handles:
                    try:
                        signal.pidfd_send_signal(handle, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                unfinished = []
                for handle in handles:
                    try:
                        if not select.select([handle], [], [], 5)[0]:
                            unfinished.append(handle)
                    finally:
                        os.close(handle)
                process.kill()
                process.wait(timeout=10)
                process.stdout.close()
                if unrelated:
                    unrelated.wait(timeout=10)
                self.assertEqual(unfinished, [], "fixture process survived cleanup")

    def test_selects_only_the_owned_daemon(self):
        self.exercise(1)

    def test_ambiguous_owned_daemons_are_not_signalled(self):
        self.exercise(2)

    def test_selects_only_the_owned_language_server(self):
        self.exercise(1, "server")


if __name__ == "__main__":
    unittest.main()
