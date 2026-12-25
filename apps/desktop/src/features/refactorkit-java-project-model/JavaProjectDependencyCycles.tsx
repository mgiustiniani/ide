import { useLayoutEffect, useRef, useState } from "react";
import type { DependencyCycleRefusalReason, JavaProjectDependencyCyclesResult } from "@ide/contracts";

const refusalMessages: Record<DependencyCycleRefusalReason, string> = {
  "architecture.inspectionUnavailable": "Dependency-cycle inspection is unavailable for this provider.",
  "architecture.snapshotStale": "The saved project changed. Synchronize before inspecting cycles again.",
  "architecture.buildModelNotFound": "The selected build model is unavailable. Synchronize the project and retry.",
  "architecture.buildModelPartial": "The provider's build model is partial. Synchronize a complete model before inspecting cycles.",
  "architecture.buildModelUnavailable": "The provider could not read the build model.",
  "architecture.graphLimitExceeded": "The build model exceeds the provider's limit for this inspection.",
  "architecture.moduleIdentityMismatch": "The build model and the Java context do not agree on the available modules.",
};

interface Props {
  providerId: string;
  disabled: boolean;
  cancellable: boolean;
  inspect(providerId: string, signal?: AbortSignal): Promise<JavaProjectDependencyCyclesResult | null>;
}

export function JavaProjectDependencyCycles({ providerId, disabled, cancellable, inspect }: Props) {
  const [phase, setPhase] = useState<"idle" | "running" | "stopping">("idle");
  const [result, setResult] = useState<JavaProjectDependencyCyclesResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [discarded, setDiscarded] = useState(false);
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => {
    const operation = active.current;
    active.current = null;
    operation?.abort();
  }, []);

  const run = async () => {
    if (active.current || disabled) return;
    const operation = new AbortController();
    active.current = operation;
    setPhase("running");
    setResult(null);
    setError(null);
    setDiscarded(false);
    try {
      const next = await inspect(providerId, cancellable ? operation.signal : undefined);
      if (active.current !== operation) return;
      if (operation.signal.aborted && next?.status !== "cancelled") setDiscarded(true);
      else setResult(next);
    } catch (failure) {
      if (active.current === operation)
        setError(failure instanceof Error ? failure.message : "Could not inspect dependency cycles.");
    } finally {
      if (active.current === operation) {
        active.current = null;
        setPhase("idle");
      }
    }
  };
  const regions = result?.status === "ready" ? result.cyclicModuleGroups : [];

  return (
    <section aria-label="Module dependency cycles" className="mt-3">
      <button type="button" className="underline disabled:opacity-50"
        disabled={disabled || phase !== "idle"} onClick={() => { void run(); }}>
        Inspect dependency cycles
      </button>
      {cancellable && phase !== "idle" && <button type="button" className="ml-3 underline disabled:opacity-50"
        disabled={phase === "stopping"} onClick={() => {
          setPhase("stopping");
          active.current?.abort();
        }}>
        Cancel inspection
      </button>}
      <div role="status" aria-live="polite">
        {phase === "running" ? <p>Inspecting main compile and provided module dependencies…</p> : null}
        {phase === "stopping" ? <p>Stopping dependency-cycle inspection…</p> : null}
        {result?.status === "cancelled" ? <p>Dependency-cycle inspection cancelled.</p> : null}
        {discarded ? <p>The inspection result was discarded.</p> : null}
        {error ? <p>{error}</p> : null}
        {result?.status === "refused" ? <p>{refusalMessages[result.reason]}</p> : null}
        {result?.status === "ready" ? (
          regions.length === 0 ? <p>No cycles in the recorded main compile and provided module dependencies.</p> : (
            <>
              <p>Cycles in recorded main compile and provided module dependencies</p>
              <ul className="ml-4 list-disc break-all">
                {regions.map(group => <li key={JSON.stringify(group)}>{group.join(", ")}</li>)}
              </ul>
            </>
          )
        ) : null}
      </div>
    </section>
  );
}
