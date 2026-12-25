import { useState } from "react";
import type { LocalModelProfile } from "@ide/contracts";
import { Button } from "@ide/ui";
import { validLocalModelBudget, type LocalModelPreset } from "./localModelPresets";

interface Props {
  initial?: LocalModelPreset;
  canDiscover: boolean;
  canStart: boolean;
  starting: boolean;
  inspect(port: number): Promise<readonly string[]>;
  start(profile: LocalModelProfile): void;
  close(): void;
  saving?: { updating: boolean; pending: boolean; save(preset: LocalModelPreset): void };
}

type Catalog =
  | { kind: "empty" | "loading" }
  | { kind: "ready"; models: readonly string[]; missingSelection: string | null }
  | { kind: "error"; message: string };

const field = "ide-field px-2 py-1";

export function LocalModelLaunchFields({ initial, canDiscover, canStart, starting, inspect, start, close, saving }: Props) {
  const [port, setPort] = useState(String(initial?.profile.port ?? 8000));
  const [modelId, setModelId] = useState(initial?.profile.modelId ?? "");
  const [context, setContext] = useState(String(initial?.profile.contextWindow ?? 8192));
  const [output, setOutput] = useState(String(initial?.profile.maxTokens ?? 512));
  const [name, setName] = useState(initial?.name ?? "");
  const [catalog, setCatalog] = useState<Catalog>({ kind: "empty" });
  const value = Number(port), contextWindow = Number(context), maxTokens = Number(output);
  const portValid = Number.isInteger(value) && value >= 1 && value <= 65_535;
  const loading = catalog.kind === "loading";
  const ready = portValid && validLocalModelBudget(contextWindow, maxTokens) &&
    catalog.kind === "ready" && catalog.models.includes(modelId);
  const profile = { port: value, modelId, contextWindow, maxTokens };

  async function discover() {
    if (!canDiscover || !portValid || loading) return;
    setCatalog({ kind: "loading" });
    try {
      const models = await inspect(value);
      const missingSelection = modelId && !models.includes(modelId) ? modelId : null;
      setCatalog({ kind: "ready", models, missingSelection });
      if (!modelId && models.length === 1) setModelId(models[0]);
    } catch (error) {
      setCatalog({ kind: "error", message: error instanceof Error ? error.message : "The model catalog is unavailable." });
    }
  }

  const catalogAvailable = catalog.kind === "ready" && catalog.models.length > 0;
  return <form aria-label="Local model terminal" aria-busy={starting} className="mt-2"
    onSubmit={(event) => event.preventDefault()}>
    <fieldset disabled={starting} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">Local server port
          <input className={`${field} w-24`} type="number" min={1} max={65535} value={port} disabled={loading}
            onChange={(event) => { setPort(event.currentTarget.value); setCatalog({ kind: "empty" }); setModelId(""); }} />
        </label>
        <Button type="button" size="sm" variant="secondary" disabled={!canDiscover || !portValid || loading}
          onClick={() => void discover()}>{loading ? "Discovering models…" : "Discover models"}</Button>
        <Button type="button" size="sm" variant="secondary" disabled={saving?.pending} onClick={close}>Cancel</Button>
      </div>
      {catalog.kind === "empty" && modelId && <p role="status">Saved model {modelId}. Discover models to verify it.</p>}
      {catalog.kind === "error" && <p role="alert">{catalog.message}</p>}
      {catalog.kind === "ready" && catalog.models.length === 0 && <p role="status">No models are loaded on the local server.</p>}
      {catalog.kind === "ready" && catalog.missingSelection && catalog.missingSelection === modelId &&
        <p role="status">The server no longer advertises {catalog.missingSelection}. Select an available model.</p>}
      {(initial || catalogAvailable) && <div className="flex flex-wrap items-end gap-2">
        {catalogAvailable && <label className="flex flex-col gap-1">Model
          <select className={`${field} max-w-full`} value={catalog.models.includes(modelId) ? modelId : ""}
            onChange={(event) => setModelId(event.currentTarget.value)}>
            <option value="">Select a model</option>
            {catalog.models.map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>}
        <label className="flex flex-col gap-1">Context tokens
          <input className={`${field} w-24`} type="number" min={128} max={1048576} value={context}
            onChange={(event) => setContext(event.currentTarget.value)} />
        </label>
        <label className="flex flex-col gap-1">Output tokens
          <input className={`${field} w-24`} type="number" min={1} max={4096} value={output}
            onChange={(event) => setOutput(event.currentTarget.value)} />
        </label>
        <Button type="button" size="sm" disabled={!canStart || !ready || saving?.pending}
          onClick={() => { if (canStart && ready && !saving?.pending) start(profile); }}>
          Start local model terminal
        </Button>
      </div>}
      {saving && (initial || catalogAvailable) && <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">Profile name
          <input className={`${field} w-56`} value={name} maxLength={64}
            onChange={(event) => setName(event.currentTarget.value)} />
        </label>
        <Button type="button" size="sm" variant="secondary" disabled={!ready || !name.trim() || saving.pending}
          onClick={() => saving.save({ name, profile })}>
          {saving.pending ? "Saving profile…" : saving.updating ? "Update profile" : "Save profile"}
        </Button>
      </div>}
    </fieldset>
  </form>;
}
