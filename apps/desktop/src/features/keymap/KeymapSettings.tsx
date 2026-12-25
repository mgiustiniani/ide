import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  actions, assignmentError, bindingFor, shortcutConflict, shortcutLabel, stroke,
  workbenchActions, type KeymapPreference, type WorkbenchAction,
} from "./workbenchKeymap";

interface Props {
  preference: KeymapPreference;
  apply: (next: KeymapPreference) => void;
  saveFailed: boolean;
}

const button = "rounded border px-2 py-1 text-[var(--text-primary)] hover:bg-[var(--highlight-bg)] disabled:opacity-50";

export function KeymapSettings({ preference, apply, saveFailed }: Props) {
  const [recording, setRecording] = useState<WorkbenchAction>();
  const [error, setError] = useState<{ action: WorkbenchAction; message: string }>();
  const capture = useRef<HTMLInputElement>(null);
  const changeButtons = useRef<Partial<Record<WorkbenchAction, HTMLButtonElement>>>({});
  const { preset, overrides } = preference;

  useEffect(() => { if (recording) capture.current?.focus(); }, [recording]);

  function change(action: WorkbenchAction, assignment: string | null | undefined): boolean {
    const next = { ...overrides[preset] };
    if (assignment === undefined) delete next[action];
    else next[action] = assignment;
    const proposal = { preset, overrides: { ...overrides, [preset]: next } };
    const conflict = bindingFor(proposal, action)
      .map((key) => shortcutConflict(proposal, action, key)).find(Boolean);
    if (conflict) {
      setError({ action, message: conflict });
      return false;
    }
    apply(proposal);
    return true;
  }

  function finish() {
    setRecording(undefined);
    setError(undefined);
    if (recording) requestAnimationFrame(() => changeButtons.current[recording]?.focus());
  }

  function record(event: KeyboardEvent<HTMLInputElement>, action: WorkbenchAction) {
    if (event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") { finish(); return; }
    if (["Control", "Alt", "Shift", "Meta"].includes(event.key) || event.repeat) return;
    const chord = stroke(event.nativeEvent);
    const failure = assignmentError(preference, action, chord ?? "");
    if (failure) { setError({ action, message: failure }); return; }
    if (change(action, chord)) finish();
  }

  return (
    <div className="space-y-4">
      <label className="flex items-center gap-3 text-sm">
        <span>Keymap preset</span>
        <select
          aria-label="Keymap preset"
          className="rounded border border-[var(--input-border)] bg-[var(--input-bg)] px-3 py-2"
          value={preset}
          onChange={({ currentTarget: { value } }) => {
            if (value !== "default" && value !== "idea") return;
            setRecording(undefined);
            setError(undefined);
            apply({ ...preference, preset: value });
          }}
        >
          <option value="default">Default</option>
          <option value="idea">IntelliJ IDEA (Windows/Linux)</option>
        </select>
      </label>
      <ul className="divide-y divide-[var(--border-default)] rounded border border-[var(--border-default)]">
        {actions.map((action) => (
          <li key={action} aria-label={workbenchActions[action] + " shortcut"} className="space-y-2 px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{workbenchActions[action]}</span>
              <div className="flex flex-wrap items-center gap-2">
                <kbd className="min-w-24 text-[var(--text-secondary)]">
                  {shortcutLabel(preference, action) ?? "Unassigned"}
                </kbd>
                <button className={button} type="button" ref={(element) => {
                  if (element) changeButtons.current[action] = element;
                }} onClick={() => { setError(undefined); setRecording(action); }}>
                  Change
                </button>
                <button className={button} type="button" disabled={!shortcutLabel(preference, action)}
                  onClick={() => { if (change(action, null)) finish(); }}>Remove</button>
                <button className={button} type="button" disabled={overrides[preset][action] === undefined}
                  onClick={() => { if (change(action, undefined)) finish(); }}>Restore default</button>
              </div>
            </div>
            {recording === action && (
              <div className="space-y-2">
                <input ref={capture} aria-label="New shortcut" readOnly placeholder="Press a shortcut"
                  className="w-full rounded border border-[var(--input-border)] bg-[var(--input-bg)] px-3 py-2"
                  onBlur={() => setRecording(undefined)} onKeyDown={(event) => record(event, action)} />
              </div>
            )}
            {error?.action === action && <p role="alert" className="text-sm text-[var(--danger-text)]">{error.message}</p>}
          </li>
        ))}
      </ul>
      {saveFailed && <p role="alert" className="text-sm text-[var(--danger-text)]">
        This session uses the new keymap. The preference could not be saved.
      </p>}
    </div>
  );
}
