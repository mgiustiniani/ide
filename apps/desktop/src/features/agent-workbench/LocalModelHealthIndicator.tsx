import { useRef, useState } from "react";
import { Button } from "@ide/ui";

const STORAGE_KEY = "ide:local-model-health:port";

function loadPort(): string {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return "8000";
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65_535 ? String(parsed) : "8000";
  } catch {
    return "8000";
  }
}

function savePort(port: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(port));
  } catch {
    // Ignore storage failures.
  }
}

type ProbeState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "online"; port: number; models: readonly string[] }
  | { kind: "offline"; port: number; message: string };

interface Props {
  disabled: boolean;
  inspect(port: number): Promise<readonly string[]>;
}

/** Explicit read-only health check for a loopback OpenAI-compatible Synapse-LIE endpoint. */
export function LocalModelHealthIndicator({ disabled, inspect }: Props) {
  const [portText, setPortText] = useState(loadPort);
  const [probe, setProbe] = useState<ProbeState>({ kind: "idle" });
  const sequence = useRef(0);

  const port = Number(portText);
  const portValid = Number.isInteger(port) && port >= 1 && port <= 65_535;
  const checking = probe.kind === "checking";

  async function check() {
    if (disabled || !portValid || checking) return;
    const requestId = ++sequence.current;
    savePort(port);
    setProbe({ kind: "checking" });
    try {
      const models = await inspect(port);
      if (sequence.current !== requestId) return;
      setProbe({ kind: "online", port, models });
    } catch (error) {
      if (sequence.current !== requestId) return;
      const message =
        error instanceof Error ? error.message : "The local model endpoint did not respond.";
      setProbe({ kind: "offline", port, message });
    }
  }

  return (
    <div
      aria-label="Synapse-LIE local endpoint status"
      className="mt-2 rounded border border-[var(--border-default)] bg-[var(--surface-panel)] p-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">Synapse-LIE</span>
        <label className="flex items-center gap-1 text-[var(--text-secondary)]">
          127.0.0.1:
          <input
            type="number"
            aria-label="Synapse-LIE loopback port"
            min={1}
            max={65535}
            value={portText}
            disabled={disabled || checking}
            onChange={(event) => {
              sequence.current += 1;
              setPortText(event.currentTarget.value);
              setProbe({ kind: "idle" });
            }}
            className="ide-field w-20 px-1.5 py-0.5"
          />
        </label>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={disabled || !portValid || checking}
          onClick={() => {
            void check();
          }}
        >
          {checking ? "Checking…" : "Check endpoint"}
        </Button>
      </div>
      {probe.kind === "online" && (
        <p role="status" className="mt-1 text-emerald-400">
          Online · {probe.models.length} model{probe.models.length === 1 ? "" : "s"}
          {probe.models.length > 0
            ? ` (${probe.models.slice(0, 3).join(", ")}${probe.models.length > 3 ? ", …" : ""})`
            : ""}
        </p>
      )}
      {probe.kind === "offline" && (
        <p role="alert" className="mt-1 text-[var(--text-secondary)]">
          Unavailable on 127.0.0.1:{probe.port}: {probe.message}
        </p>
      )}
    </div>
  );
}
