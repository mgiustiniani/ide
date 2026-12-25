import { useEffect, useLayoutEffect, useRef } from "react";
import {
  actions, bindingFor, doubleShift, stroke, type KeymapPreference, type WorkbenchAction,
} from "./workbenchKeymap";

type ShortcutTarget = { run(): void; dialog?: string };
type Options = { preference: KeymapPreference; targets: Partial<Record<WorkbenchAction, ShortcutTarget>> };
type ShiftTap = { target: EventTarget | null; time: number; preference: KeymapPreference };

const tapInterval = 500;
const modals = '[role="dialog"]:not([hidden]):not([aria-hidden="true"]), [role="alertdialog"]:not([hidden]):not([aria-hidden="true"])';

function accepts(event: KeyboardEvent, destination: ShortcutTarget) {
  const target = event.target instanceof Element ? event.target : null;
  if (event.defaultPrevented || event.isComposing || event.repeat ||
      target?.closest('.xterm, [aria-label="Workspace terminal"]')) return false;
  const ownDialog = destination.dialog && target?.closest(destination.dialog);
  if ([...document.querySelectorAll(modals)].some((modal) => modal !== ownDialog)) return false;
  return ownDialog || target?.closest(".monaco-editor") ||
    !target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]');
}

function invoke(event: KeyboardEvent, destination: ShortcutTarget) {
  event.preventDefault();
  event.stopPropagation();
  destination.run();
}

export function useWorkbenchShortcuts(options: Options) {
  const current = useRef(options);
  useLayoutEffect(() => { current.current = options; }, [options]);

  useEffect(() => {
    let press: ShiftTap | undefined;
    let priorTap: ShiftTap | undefined;
    const resetTaps = () => { press = undefined; priorTap = undefined; };

    function dispatchChord(event: KeyboardEvent, custom: boolean) {
      const { preference, targets } = current.current;
      const key = stroke(event);
      if (!key) return;
      const action = actions.find((candidate) =>
        (typeof preference.overrides[preference.preset][candidate] === "string") === custom &&
        bindingFor(preference, candidate).includes(key));
      const destination = action && targets[action];
      if (destination && accepts(event, destination)) invoke(event, destination);
    }

    function shiftTarget(event: KeyboardEvent) {
      const { preference, targets } = current.current;
      const destination = targets["workbench.search-everywhere"];
      if (destination && bindingFor(preference, "workbench.search-everywhere").includes(doubleShift) &&
          !event.altKey && !event.ctrlKey && !event.metaKey && accepts(event, destination)) return destination;
      return undefined;
    }

    function keyDown(event: KeyboardEvent) {
      if (event.key !== "Shift") {
        resetTaps();
        dispatchChord(event, false);
        return;
      }
      if (press || !shiftTarget(event)) resetTaps();
      else press = { target: event.target, time: performance.now(), preference: current.current.preference };
    }

    function keyUp(event: KeyboardEvent) {
      if (event.key !== "Shift") return;
      const destination = shiftTarget(event);
      const preference = current.current.preference;
      const time = performance.now();
      if (!destination || event.shiftKey || !press || press.target !== event.target ||
          press.preference !== preference || time - press.time > tapInterval) {
        resetTaps();
        return;
      }
      if (priorTap?.target === event.target && priorTap.preference === preference &&
          time - priorTap.time <= tapInterval) {
        resetTaps();
        invoke(event, destination);
      } else {
        priorTap = { target: event.target, time, preference };
        press = undefined;
      }
    }

    // Let editor-owned actions claim custom combinations before the workbench.
    const customChord = (event: KeyboardEvent) => dispatchChord(event, true);
    window.addEventListener("keydown", keyDown, true);
    window.addEventListener("keydown", customChord);
    window.addEventListener("keyup", keyUp, true);
    window.addEventListener("pointerdown", resetTaps, true);
    window.addEventListener("focusin", resetTaps, true);
    window.addEventListener("blur", resetTaps);
    window.addEventListener("compositionstart", resetTaps, true);
    return () => {
      window.removeEventListener("keydown", keyDown, true);
      window.removeEventListener("keydown", customChord);
      window.removeEventListener("keyup", keyUp, true);
      window.removeEventListener("pointerdown", resetTaps, true);
      window.removeEventListener("focusin", resetTaps, true);
      window.removeEventListener("blur", resetTaps);
      window.removeEventListener("compositionstart", resetTaps, true);
    };
  }, []);
}
