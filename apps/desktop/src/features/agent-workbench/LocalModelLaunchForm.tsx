import { useEffect, useRef, useState } from "react";
import type { LocalModelPresetScope } from "@ide/contracts";
import type { LocalModelProfile } from "@ide/contracts";
import { Button } from "@ide/ui";
import { LocalModelLaunchFields } from "./LocalModelLaunchFields";
import {
  normalizePresetName, type LocalModelPreset,
  type LocalModelPresetSnapshot, type LocalModelPresetStore,
} from "./localModelPresets";

interface Props {
  canDiscover: boolean;
  canStart: boolean;
  inspect(port: number): Promise<readonly string[]>;
  start(profile: LocalModelProfile): void | Promise<void>;
  close(): void;
  savedProfiles?: {
    store: LocalModelPresetStore;
    scope: LocalModelPresetScope;
    isCurrent(): boolean;
  };
}

interface PresetSelection {
  name: string | null;
  initial?: LocalModelPreset;
  revision: number;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Local model profiles are unavailable.";
}

export function LocalModelLaunchForm({ savedProfiles, start, ...fields }: Props) {
  const [access] = useState(savedProfiles);
  const [preferences, setPreferences] = useState<{ snapshot: LocalModelPresetSnapshot | null; error: string | null }>({
    snapshot: null, error: null,
  });
  const [pending, setPending] = useState(false);
  const writing = useRef(false);
  const [starting, setStarting] = useState(false);
  const launching = useRef(false);
  const [selection, setSelection] = useState<PresetSelection>({ name: null, revision: 0 });
  const { snapshot, error } = preferences;

  useEffect(() => {
    if (!access) return;
    let active = true;
    void access.store.read(access.scope).then(
      (snapshot) => { if (active && access.isCurrent()) setPreferences({ snapshot, error: null }); },
      (failure: unknown) => { if (active && access.isCurrent()) setPreferences({ snapshot: null, error: message(failure) }); },
    );
    return () => { active = false; };
  }, [access]);

  function choose(name: string) {
    if (launching.current || writing.current || !access?.isCurrent()) return;
    const initial = snapshot?.presets.find((preset) => preset.name === name);
    setSelection(({ revision }) => ({ name: initial?.name ?? null, initial, revision: revision + 1 }));
  }

  async function edit(
    name: string | null,
    operation: (access: NonNullable<Props["savedProfiles"]>, snapshot: LocalModelPresetSnapshot) => Promise<LocalModelPresetSnapshot>,
  ) {
    if (launching.current || writing.current || !snapshot || !access?.isCurrent()) return;
    writing.current = true;
    setPending(true);
    try {
      const updated = await operation(access, snapshot);
      if (!access.isCurrent()) return;
      setPreferences({ snapshot: updated, error: null });
      setSelection((selected) => ({ ...selected, name }));
    } catch (failure) {
      if (access.isCurrent()) setPreferences({ snapshot, error: message(failure) });
    } finally {
      writing.current = false;
      if (access.isCurrent()) setPending(false);
    }
  }

  function save(preset: LocalModelPreset) {
    try {
      const name = normalizePresetName(preset.name);
      void edit(name, ({ store, scope }, captured) => store.save(scope, captured, selection.name, preset));
    } catch (failure) { setPreferences({ snapshot, error: message(failure) }); }
  }

  function remove() {
    const { name } = selection;
    if (name) void edit(null, ({ store, scope }, captured) => store.remove(scope, captured, name));
  }

  async function submit(profile: LocalModelProfile) {
    if (launching.current || writing.current || !fields.canStart) return;
    launching.current = true;
    setStarting(true);
    try { await start(profile); }
    finally {
      launching.current = false;
      setStarting(false);
    }
  }

  return <div>
    {snapshot && <div className="mt-2 flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1">Saved profiles
        <select className="ide-field px-2 py-1"
          value={selection.name ?? ""} disabled={pending || starting} onChange={(event) => choose(event.currentTarget.value)}>
          <option value="">New configuration</option>
          {snapshot.presets.map(({ name }) => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
      {selection.name && <Button type="button" size="sm" variant="secondary" disabled={pending || starting} onClick={remove}>Remove profile</Button>}
    </div>}
    {error && <p role="alert">{error}</p>}
    <LocalModelLaunchFields key={selection.revision} initial={selection.initial} {...fields}
      starting={starting} start={(profile) => void submit(profile)}
      saving={snapshot ? { save, pending, updating: selection.name !== null } : undefined} />
  </div>;
}
