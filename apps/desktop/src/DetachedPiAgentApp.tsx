import type { PiWorkspaceAgentDetachedBinding, WorkspaceInfo } from "@ide/contracts";
import {
  TauriDetachedAgentNavigationAdapter,
  TauriPiWorkspaceAgentAdapter,
} from "@ide/tauri-adapters";
import type { DetachedAgentNavigationPort, PiWorkspaceAgentPort } from "@ide/web-core/ports";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PiWorkspaceAgentActivity } from "./features/pi-workspace-agent/PiWorkspaceAgentActivity";
import { createDetachedPiChangesReview } from "./composition/createDesktopChangesReview";

export interface DetachedPiAgentAppProps {
  port?: PiWorkspaceAgentPort;
  navigation?: DetachedAgentNavigationPort;
}

/** Minimal renderer for the fixed workspace-pinned detached Agent window. */
export function DetachedPiAgentApp({ port, navigation }: DetachedPiAgentAppProps): JSX.Element {
  const resolvedPort = useMemo<PiWorkspaceAgentPort>(
    () => port ?? new TauriPiWorkspaceAgentAdapter(),
    [port],
  );
  const [binding, setBinding] = useState<PiWorkspaceAgentDetachedBinding | null>(null);
  const [error, setError] = useState<string | null>(null);
  const resolvedNavigation = useMemo(
    () => navigation ?? new TauriDetachedAgentNavigationAdapter(),
    [navigation],
  );
  const [navigationError, setNavigationError] = useState<string | null>(null);
  const [navigating, setNavigating] = useState(false);
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const openRange = useCallback(
    async (path: string, startLine: number, endLine: number) => {
      if (!binding || busy.current) return;
      busy.current = true;
      setNavigating(true);
      setNavigationError(null);
      try {
        const result = await resolvedNavigation.request({
          workspaceId: binding.workspaceId,
          path,
          startLine,
          endLine,
        });
        if (alive.current && result !== "opened")
          setNavigationError(
            result === "blocked"
              ? "Save modified files or finish pending work in the main window, then try again."
              : "Could not open this range in the main editor. Try again.",
          );
      } catch {
        if (alive.current)
          setNavigationError("Could not open this range in the main editor. Try again.");
      } finally {
        busy.current = false;
        if (alive.current) setNavigating(false);
      }
    },
    [binding, resolvedNavigation],
  );
  const createChangesReview = useMemo(
    () => createDetachedPiChangesReview(binding?.workspaceId ?? ""),
    [binding?.workspaceId],
  );

  useEffect(() => {
    let disposed = false;
    void resolvedPort
      .getDetachedBinding()
      .then((next) => {
        if (!disposed) setBinding(next);
      })
      .catch((failure: unknown) => {
        if (!disposed) {
          setError(failure instanceof Error ? failure.message : String(failure));
        }
      });
    return () => {
      disposed = true;
    };
  }, [resolvedPort]);

  const workspace = useMemo<WorkspaceInfo | null>(
    () =>
      binding
        ? {
            id: binding.workspaceId,
            name: binding.workspaceName,
            // Native attachment resolves the already-authorized backend-owned root.
            rootPath: "",
          }
        : null,
    [binding],
  );

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--surface-background)]">
      {error ? (
        <div className="flex h-full items-center justify-center p-6" role="alert">
          <div className="max-w-lg rounded border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-100">
            <h1 className="font-semibold">Detached Pi Agent unavailable</h1>
            <p className="mt-2">{error}</p>
          </div>
        </div>
      ) : workspace ? (
        <>
          {navigationError ? (
            <p role="alert" className="border-l-2 border-[var(--accent-red)] px-2 py-1 text-xs text-[var(--text-primary)]">
              {navigationError}
            </p>
          ) : null}
          {navigating ? (
            <p role="status" className="px-2 py-1 text-xs text-[var(--text-secondary)]">
              Opening range in the main editor…
            </p>
          ) : null}
          <div className="min-h-0 flex-1">
            <PiWorkspaceAgentActivity
              port={resolvedPort}
              workspace={workspace}
              createChangesReview={createChangesReview}
              onOpenRange={navigating ? undefined : openRange}
              detached
            />
          </div>
        </>
      ) : (
        <div
          className="flex h-full items-center justify-center text-sm text-[var(--text-secondary)]"
          role="status"
        >
          Attaching to the workspace-pinned Pi Agent…
        </div>
      )}
    </div>
  );
}
