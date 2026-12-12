"""Stop only a verified semantic process belonging to an isolated native GUI fixture."""

import json
import os
import signal
import sys
from pathlib import Path


def fields(pid):
    text = Path(f"/proc/{pid}/stat").read_text()
    return text[text.rfind(")") + 2 :].split()


def children(pid):
    result = set()
    for task in Path(f"/proc/{pid}/task").iterdir():
        try:
            result.update(int(value) for value in (task / "children").read_text().split())
        except FileNotFoundError:
            pass
    return result


def descendants(pid):
    pending, found = [pid], set()
    while pending:
        for child in children(pending.pop()):
            if child not in found:
                found.add(child)
                pending.append(child)
                if len(found) > 256:
                    raise RuntimeError("too many owned descendants")
    return found


def command(pid):
    return Path(f"/proc/{pid}/cmdline").read_bytes().decode().split("\0")[:-1]


def matches(pid, executable, arguments, cwd, *, contained=False):
    try:
        actual = command(pid)
        actual_cwd = Path(os.path.realpath(f"/proc/{pid}/cwd"))
        expected_cwd = Path(os.path.realpath(cwd))
        cwd_matches = actual_cwd.is_relative_to(expected_cwd) if contained else actual_cwd == expected_cwd
        return (os.path.realpath(f"/proc/{pid}/exe") == os.path.realpath(executable)
                and cwd_matches
                and all(argument in actual for argument in arguments))
    except (FileNotFoundError, ProcessLookupError):
        return False


def check_application(expected):
    pid = expected["pid"]
    environment = Path(f"/proc/{pid}/environ").read_bytes().decode().split("\0")
    required = [f"{name}={expected[key]}" for name, key in (
        ("IDE_STORY_NATIVE_GUI_SANDBOX_PATH", "sandbox"),
        ("IDE_WORKSPACE_ROOT", "workspace"), ("IDE_HOME", "ideHome"))]
    if (os.path.realpath(f"/proc/{pid}/exe") != expected["executable"]
            or fields(pid)[19] != expected["startTime"]
            or not all(item in environment for item in required)):
        raise RuntimeError("application identity changed")


def find_daemon(expected):
    app = expected["application"]
    root = Path(expected["installation"])
    main = "org.refactorkit.daemon.RefactorKitDaemonKt"
    candidates = []
    for pid in children(app["pid"]):
        if not matches(pid, root / "runtime/bin/java", [main, f"{root}/lib/*"], app["workspace"]):
            continue
        stat = fields(pid)
        if int(stat[1]) != app["pid"] or int(stat[2]) != pid:
            continue
        servers = [child for child in descendants(pid) if matches(
            child, expected["node"], [expected["entrypoint"], "--stdio"], app["ideHome"], contained=True)
            and Path(os.path.realpath(f"/proc/{child}/cwd")).name.startswith("refactorkit-semantic-overlay-")]
        if len(servers) == 1:
            candidates.append((pid, stat[19], servers[0]))
    if len(candidates) != 1:
        raise RuntimeError(f"expected one owned semantic daemon, found {len(candidates)}")
    return candidates[0]


def cleanup_server(expected):
    pid = expected["serverPid"]
    if not isinstance(pid, int) or pid <= 1:
        raise RuntimeError("invalid server PID")
    try:
        handle = os.pidfd_open(pid)
    except ProcessLookupError:
        return False
    with os.fdopen(handle, "rb"):
        try:
            stat = fields(pid)
            if stat[0] == "Z" or stat[19] != expected["serverStartTime"]:
                return False
            cwd = Path(os.path.realpath(f"/proc/{pid}/cwd"))
            if (int(stat[2]) != expected["daemonPid"]
                    or not matches(pid, expected["node"], [expected["entrypoint"], "--stdio"],
                                   expected["ideHome"], contained=True)
                    or not cwd.name.startswith("refactorkit-semantic-overlay-")):
                raise RuntimeError("remaining server identity changed")
            signal.pidfd_send_signal(handle, signal.SIGKILL)
            return True
        except (FileNotFoundError, ProcessLookupError):
            return False


def main():
    expected = json.loads(sys.argv[1])
    if expected.get("cleanup"):
        print(json.dumps({"cleaned": cleanup_server(expected)}))
        return
    check_application(expected["application"])
    pid, started, server = find_daemon(expected)
    server_started = fields(server)[19]
    target_kind = expected.get("target", "daemon")
    if target_kind not in ("daemon", "server"):
        raise RuntimeError("unknown semantic process target")
    target = server if target_kind == "server" else pid
    with os.fdopen(os.pidfd_open(target), "rb") as handle:
        check_application(expected["application"])
        if find_daemon(expected) != (pid, started, server) or fields(server)[19] != server_started:
            raise RuntimeError("semantic daemon identity changed")
        signal.pidfd_send_signal(handle.fileno(), signal.SIGKILL)
    print(json.dumps({"daemonPid": pid, "daemonStartTime": started,
                      "serverPid": server, "serverStartTime": server_started}))


if __name__ == "__main__":
    main()
