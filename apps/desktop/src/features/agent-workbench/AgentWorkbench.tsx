import type { ReactNode } from "react";
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@ide/ui";
import type { AgentHarnessLaunchPort, AgentHarnessLaunchSnapshot } from "@ide/web-core/ports";

interface AgentWorkbenchProps {
  launcher: AgentHarnessLaunchPort;
  workspaceId: string | null;
  generation: number;
  enabled: boolean;
  isWorkspaceCurrent(): boolean;
  openTerminal(): void;
  children: ReactNode;
}

function sameAuthority(expected: AgentHarnessLaunchSnapshot, current: AgentHarnessLaunchSnapshot): boolean {
  return expected.workspaceId === current.workspaceId && expected.generation === current.generation &&
    expected.availability === current.availability && expected.authorized === current.authorized &&
    expected.harnesses.length === current.harnesses.length &&
    expected.harnesses.every((item, index) => item.id === current.harnesses[index]?.id &&
      item.label === current.harnesses[index]?.label);
}

/** Presents discovered terminal harnesses alongside the existing workspace agent. */
export function AgentWorkbench({ launcher, workspaceId, generation, enabled, isWorkspaceCurrent, openTerminal, children }: AgentWorkbenchProps) {
  const [failedLaunch, setFailedLaunch] = useState<{ launcher: AgentHarnessLaunchPort; workspaceId: string; generation: number; attempt: number } | null>(null);
  const launchAttempt = useRef(0);
  const launchAuthority = useRef<{ launcher: AgentHarnessLaunchPort; snapshot: AgentHarnessLaunchSnapshot; attempt: number } | null>(null);
  const subscribe = useCallback((listener: () => void) => launcher.subscribe(() => {
    const active = launchAuthority.current;
    if (active?.launcher === launcher && !sameAuthority(active.snapshot, launcher.getSnapshot())) {
      launchAuthority.current = null;
      launchAttempt.current += 1;
      setFailedLaunch(null);
    }
    listener();
  }), [launcher]);
  const state = useSyncExternalStore(subscribe, launcher.getSnapshot);
  useLayoutEffect(() => () => {
    launchAttempt.current += 1;
    launchAuthority.current = null;
  }, [launcher, workspaceId, generation, enabled]);
  const current = () => {
    return enabled && isWorkspaceCurrent() && !!workspaceId && launcher.getSnapshot() === state &&
      state.workspaceId === workspaceId && state.generation === generation;
  };
  const ready = current() && state.availability !== "checking";
  const harnesses = ready && state.availability === "available" ? state.harnesses : [];
  const reportFailure = (attempt: number) => {
    const active = launchAuthority.current;
    if (active?.attempt === attempt && active.launcher === launcher &&
      launchAttempt.current === attempt && sameAuthority(active.snapshot, launcher.getSnapshot()) &&
      workspaceId && isWorkspaceCurrent()) {
      setFailedLaunch({ launcher, workspaceId, generation, attempt });
    } else if (active?.attempt === attempt) {
      launchAuthority.current = null;
    }
  };
  const failedHere = failedLaunch?.launcher === launcher && failedLaunch.workspaceId === workspaceId &&
    failedLaunch.generation === generation && failedLaunch.attempt === launchAttempt.current;
  return (
    <section aria-label="AI Workbench" className="flex h-full min-h-0 flex-col">
      <div aria-label="Terminal agents" className="border-b border-[var(--border-default)] bg-[var(--surface-header)] p-2 text-xs">
        <div className="font-semibold">Terminal agents</div>
        {!ready ? <p className="mt-1 text-[var(--text-secondary)]">Terminal agent availability is not ready for this workspace.</p> :
          state.availability !== "available" ? <p className="mt-1 text-[var(--text-secondary)]">Workspace terminals are unavailable.</p> :
          harnesses.length === 0 ? <p className="mt-1 text-[var(--text-secondary)]">No additional terminal agents were found.</p> : (
            <div className="mt-1 flex flex-wrap gap-2">
              {harnesses.map((harness) => (
                <Button type="button" variant="secondary" size="sm" key={harness.id} disabled={state.authorized && (state.busy || state.atCapacity)}
                  onClick={() => {
                    if (!current()) return;
                    const authorized = state.authorized;
                    setFailedLaunch(null);
                    const attempt = ++launchAttempt.current;
                    openTerminal();
                    if (authorized && current()) {
                      // Busy and error may change as part of this launch; trust and discovery must not.
                      launchAuthority.current = { launcher, snapshot: state, attempt };
                      const finish = () => {
                        if (launchAuthority.current?.attempt === attempt) launchAuthority.current = null;
                      };
                      try { void Promise.resolve(launcher.start(harness.id, state)).then(finish, () => reportFailure(attempt)); }
                      catch { reportFailure(attempt); }
                    }
                  }}>
                  {state.authorized ? `Start ${harness.label}` : `Open terminal to trust ${harness.label}`}
                </Button>
              ))}
            </div>
          )}
        {harnesses.length > 0 && !state.authorized ? <p className="mt-1 text-[var(--text-secondary)]">Trust workspace terminal execution before starting an agent.</p> : null}
        {harnesses.length > 0 && state.authorized && state.busy ? <p className="mt-1 text-[var(--text-secondary)]">Starting a terminal…</p> : null}
        {harnesses.length > 0 && state.authorized && !state.busy && state.atCapacity ? <p className="mt-1 text-[var(--text-secondary)]">Close a terminal before starting another agent.</p> : null}
        {ready && (state.error || failedHere) ? <p role="alert" className="mt-1 text-[var(--text-secondary)]">{state.error ?? "Could not start this agent. Check the terminal and try again."}</p> : null}
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </section>
  );
}
