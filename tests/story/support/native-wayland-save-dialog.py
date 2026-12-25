#!/usr/bin/python3
"""Drive an owned GTK file chooser through accessibility on a private Wayland display."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib


TITLES = {
    "folder": "Open Workspace Folder",
    "clone-parent": "Select a parent folder for the cloned repository",
    "sql": "Export captured SQL result (plain text)",
    "http": "Export HTTP collections (plain text)",
}


def owned_request(pid, destination):
    sandbox = Path(os.environ["IDE_STORY_NATIVE_GUI_SANDBOX_PATH"]).resolve(strict=True)
    socket = os.environ.get("WAYLAND_DISPLAY", "")
    if (pid <= 1 or os.environ.get("DISPLAY") or os.environ.get("AT_SPI_BUS_ADDRESS")
            or not re.fullmatch(r"/tmp/ide-story-wayland\.[^/]+/ide-story", socket)
            or not Path(socket).is_socket() or not os.environ.get("DBUS_SESSION_BUS_ADDRESS")):
        raise RuntimeError("The export chooser requires the runner's private Wayland display")
    markers = {f"WAYLAND_DISPLAY={socket}".encode(), f"IDE_STORY_NATIVE_GUI_SANDBOX_PATH={sandbox}".encode()}
    if not markers.issubset(Path(f"/proc/{pid}/environ").read_bytes().split(b"\0")):
        raise RuntimeError("The export chooser process is outside the native Story sandbox")
    if destination is not None:
        requested = Path(destination)
        if (not requested.is_absolute() or not requested.resolve().is_relative_to(sandbox)
                or len(destination.encode()) > 4096):
            raise RuntimeError("The export destination must stay inside the native Story sandbox")


def children(widget):
    count = widget.get_child_count()
    if count > 512:
        raise RuntimeError("The accessible chooser exceeded its child limit")
    for index in range(count):
        child = widget.get_child_at_index(index)
        if child is not None:
            yield child


def single(widgets, description):
    matches = list(widgets)
    if len(matches) > 1:
        raise RuntimeError(f"Multiple accessible {description} found")
    return matches[0] if matches else None


def showing(widget):
    return widget.get_state_set().contains(Atspi.StateType.SHOWING)


def widgets(window):
    pending = [window]
    for _ in range(512):
        if not pending:
            return
        widget = pending.pop()
        if showing(widget):
            yield widget
            pending.extend(children(widget))
    raise RuntimeError("The accessible chooser exceeded its traversal limit")


def button(window, name):
    return single((widget for widget in widgets(window)
                   if widget.get_role() == Atspi.Role.PUSH_BUTTON and widget.get_name() == name), name)


def click(item, name):
    if item is None or not item.do_action(0):
        raise RuntimeError(f"Could not activate {name} in the owned file chooser")


def poll(read, description, seconds=5):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            value = read()
            if value is not None:
                return value
        except GLib.Error:
            # A native window can disappear while the accessibility tree is being queried.
            pass
        time.sleep(0.05)
    raise RuntimeError(f"Timed out waiting for {description}")


def select_folder(dialog, destination):
    keyboard = Path(os.environ["IDE_STORY_NATIVE_WAYLAND_KEYBOARD_PATH"])
    if not keyboard.is_absolute() or not keyboard.is_file():
        raise RuntimeError("The Folder Story requires its isolated Wayland keyboard driver")
    subprocess.run([keyboard, "folder-location"], check=True, timeout=5)
    field = poll(lambda: single((widget for widget in widgets(dialog)
                                if widget.get_state_set().contains(Atspi.StateType.EDITABLE)), "folder path field"),
                 "the folder path field")
    if not field.set_text_contents(destination):
        raise RuntimeError("Could not enter the path in the owned folder chooser")
    subprocess.run([keyboard, "folder-confirm"], check=True, timeout=5)


def run(pid, title, destination, replace, kind):
    desktop = Atspi.get_desktop(0)
    app = poll(lambda: single((app for app in children(desktop) if app.get_process_id() == pid),
                              "owned application"), "the owned accessible application")

    def chooser():
        return single((window for window in children(app)
                       if showing(window) and window.get_name() == title), "export chooser")

    dialog = poll(chooser, "the titled export chooser")
    if destination is None:
        click(button(dialog, "Cancel"), "Cancel")
    elif kind in ("folder", "clone-parent"):
        select_folder(dialog, destination)
    else:
        field = single((widget for widget in widgets(dialog)
                        if widget.get_state_set().contains(Atspi.StateType.EDITABLE)), "filename field")
        if field is None or not field.set_text_contents(destination):
            raise RuntimeError("Could not enter the destination in the owned export chooser")
        click(button(dialog, "Save"), "Save")

    confirmed = False

    def finished():
        nonlocal confirmed
        if chooser() is None:
            return True
        if replace and not confirmed:
            confirmation = single((window for window in children(app)
                                   if showing(window) and window.get_role() == Atspi.Role.ALERT),
                                  "overwrite confirmation")
            if confirmation:
                click(button(confirmation, "Replace"), "Replace")
                confirmed = True
        return None

    poll(finished, "the export chooser to close")
    return {"ownerPid": pid, "title": title, "cancelled": destination is None, "replaceConfirmed": confirmed}


if __name__ == "__main__":
    pid, destination, mode, kind = sys.argv[1:]
    pid = int(pid)
    destination = None if destination == "--cancel" else destination
    owned_request(pid, destination)
    Atspi.init()
    Atspi.set_timeout(1000, 1000)
    print(json.dumps(run(pid, TITLES[kind], destination, mode == "replace", kind)))
