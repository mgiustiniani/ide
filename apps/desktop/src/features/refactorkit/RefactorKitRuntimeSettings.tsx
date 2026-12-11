import { useEffect, useState } from "react";
import type { RefactorKitRuntimePreference } from "@ide/contracts";
import { Button } from "@ide/ui";

interface Props {
  read(): Promise<RefactorKitRuntimePreference>;
  save(root: string | null): Promise<RefactorKitRuntimePreference>;
}

export function RefactorKitRuntimeSettings({ read, save }: Props) {
  const [preference, setPreference] = useState<RefactorKitRuntimePreference | null>(null);
  const [root, setRoot] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let current = true;
    void read().then(value => {
      if (!current) return;
      setPreference(value);
      setRoot(value.savedRoot ?? "");
    }).catch((reason: unknown) => {
      if (current) setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { current = false; };
  }, [read]);

  async function persist(value: string | null) {
    setSaving(true);
    setError(undefined);
    try {
      const updated = await save(value);
      setPreference(updated);
      setRoot(updated.savedRoot ?? "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="RefactorKit runtime" className="space-y-2 border-b border-[var(--border-default)] px-3 py-3 text-sm">
      <h3 className="font-semibold">RefactorKit runtime</h3>
      <label className="block">
        Distribution directory
        <input
          className="block w-full rounded border border-[var(--border-default)] bg-[var(--surface-editor)] px-2 py-1"
          disabled={!preference || saving}
          value={root}
          onChange={event => setRoot(event.target.value)}
        />
      </label>
      <p className="text-[var(--text-secondary)]">
        Select the extracted directory that contains bin. Changes take effect after restarting the IDE.
      </p>
      {preference && (
        <p>Active runtime: {preference.activeRoot ?? (preference.error ? "Unavailable" : "Automatic discovery")}</p>
      )}
      {(error || preference?.error) && <p role="alert">{error ?? preference?.error}</p>}
      {preference?.restartRequired && (
        <p role="status">Restart the IDE to use {preference.savedRoot ?? "automatic discovery"}.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!preference || saving || !root.trim() || root.trim() === preference.savedRoot}
          onClick={() => void persist(root.trim())}
        >
          Save runtime
        </Button>
        <Button
          disabled={!preference || saving || (!preference.savedRoot && !preference.error)}
          onClick={() => void persist(null)}
        >
          Use automatic discovery
        </Button>
      </div>
    </section>
  );
}
