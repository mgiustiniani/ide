import { useCallback, useSyncExternalStore } from "react";
import { Button } from "@ide/ui";
import type { AgentHarnessSessionActivity, AgentHarnessSessionsPort } from "@ide/web-core/ports";

interface Props {
  provider: AgentHarnessSessionsPort;
  workspaceId: string;
  generation: number;
  isWorkspaceCurrent(): boolean;
  openTerminal(): void;
}

const stateLabel: Record<AgentHarnessSessionActivity, string> = {
  working: "Working",
  idle: "Idle",
  exited: "Exited",
  stopped: "Stopped",
  failed: "Failed",
};

/** Manages retained output and processes through their owning provider. */
export function AgentHarnessSessionList({ provider, workspaceId, generation, isWorkspaceCurrent, openTerminal }: Props) {
  const snapshot = useSyncExternalStore(
    useCallback((listener) => provider.subscribe(listener), [provider]),
    useCallback(() => provider.getSnapshot(), [provider]),
  );
  if (!snapshot.sessions.length || snapshot.workspaceId !== workspaceId || snapshot.generation !== generation)
    return null;

  const runningCount = snapshot.sessions.filter((session) => session.state === "running").length;
  const attentionCount = snapshot.sessions.filter((session) => session.unseenExit).length;

  function reopen(id: string) {
    if (isWorkspaceCurrent() && provider.select(id, snapshot) && isWorkspaceCurrent()) openTerminal();
  }

  return <div className="mt-2 space-y-1">
    <p className="text-xs text-[var(--text-secondary)]">
      {runningCount} active
      {attentionCount > 0 ? ` · ${attentionCount} finished in background` : ""}
    </p>
    <ul aria-label="Agent terminal sessions" className="flex flex-wrap gap-2">
      {snapshot.sessions.map((session, _index, entries) => {
        const matching = entries.filter((entry) => entry.label === session.label);
        const name = `${session.label} terminal${matching.length > 1 ? ` ${matching.indexOf(session) + 1}` : ""}`;
        const action = session.action;
        const statusText = session.busy
          ? "Updating session…"
          : `${stateLabel[session.activity ?? (session.state === "running" ? "idle" : session.state)]}${session.unseenExit ? " · Finished" : ""}`;
        return <li key={session.id} className="rounded border border-[var(--border-default)] px-2 py-1">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="secondary" disabled={session.busy} onClick={() => reopen(session.id)}>
              Open {name}
            </Button>
            <span aria-live="polite" className="text-[var(--text-secondary)]">
              {statusText}
            </span>
            {action && <Button type="button" size="sm" variant="secondary"
              onClick={() => {
                if (isWorkspaceCurrent()) void provider.perform(session.id, action, snapshot);
              }}>
              {action === "stop" ? "Stop" : "Close"} {name}
            </Button>}
          </div>
          {session.error && <p role="alert" className="mt-1 text-[var(--danger-text)]">{session.error}</p>}
        </li>;
      })}
    </ul>
  </div>;
}
