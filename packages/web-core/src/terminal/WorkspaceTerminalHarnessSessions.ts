import type { RawTerminalFeed } from "@ide/contracts";
import type {
  AgentHarnessSession, AgentHarnessSessionAction, AgentHarnessSessionsPort, AgentHarnessSessionsSnapshot,
} from "../ports/agent-harness-sessions-port";
import type { WorkspaceTerminalController, WorkspaceTerminalView } from "./WorkspaceTerminalController";

interface RetainedSession extends AgentHarnessSession {
  readonly feed: RawTerminalFeed;
}

function agentSessions(view: WorkspaceTerminalView): RetainedSession[] {
  const capability = view.capabilities;
  if (!view.trusted || !capability?.available) return [];
  const sessions: RetainedSession[] = [];
  for (const { snapshot, feed, busy, actionError } of view.sessions) {
    if (!snapshot.harness || snapshot.clientId !== capability.clientId ||
        snapshot.workspaceId !== capability.workspaceId || snapshot.generation !== capability.generation) continue;
    const label = capability.harnesses?.find((harness) => harness.id === snapshot.harness)?.label ?? snapshot.harness;
    const ended = snapshot.state === "stopped" || snapshot.state === "exited";
    sessions.push({ id: snapshot.sessionId, label, state: snapshot.state, feed, busy,
      action: busy ? null : ended ? "close" : "stop", error: actionError ?? snapshot.error });
  }
  return sessions;
}

function sameSessions(previous: readonly RetainedSession[], current: readonly RetainedSession[]): boolean {
  return previous.length === current.length && previous.every((session, index) => {
    const next = current[index];
    return session.id === next.id && session.feed === next.feed &&
      session.label === next.label && session.state === next.state &&
      session.action === next.action && session.busy === next.busy && session.error === next.error;
  });
}

/** Projects the terminal's retained agent sessions without exposing their output or native identity. */
export class WorkspaceTerminalHarnessSessions implements AgentHarnessSessionsPort {
  private lastView: WorkspaceTerminalView | undefined;
  private revision = -1;
  private sessions: RetainedSession[] = [];
  private snapshot: AgentHarnessSessionsSnapshot = Object.freeze({
    workspaceId: null, generation: null, sessions: Object.freeze([]),
  });

  constructor(private readonly terminal: WorkspaceTerminalController) {}

  subscribe = (listener: () => void): (() => void) => this.terminal.subscribe(listener);

  getSnapshot = (): AgentHarnessSessionsSnapshot => {
    const view = this.terminal.getState();
    const revision = this.terminal.getHarnessLaunchRevision();
    if (view === this.lastView && revision === this.revision) return this.snapshot;
    this.lastView = view;
    const sessions = agentSessions(view);
    if (revision !== this.revision || !sameSessions(this.sessions, sessions)) {
      this.revision = revision;
      this.sessions = sessions;
      this.snapshot = Object.freeze({
        workspaceId: view.capabilities?.workspaceId ?? null,
        generation: view.capabilities?.generation ?? null,
        sessions: Object.freeze(sessions.map(({ id, label, state, action, busy, error }) =>
          Object.freeze({ id, label, state, action, busy, error }))),
      });
    }
    return this.snapshot;
  };

  select(id: string, expected: AgentHarnessSessionsSnapshot): boolean {
    const current = this.getSnapshot();
    if (current !== expected || !current.sessions.some((session) => session.id === id && !session.busy)) return false;
    this.terminal.select(id);
    return this.getSnapshot() === expected && this.terminal.getState().activeSessionId === id;
  }

  async perform(id: string, action: AgentHarnessSessionAction, expected: AgentHarnessSessionsSnapshot) {
    if (this.getSnapshot() !== expected) return;
    const session = this.sessions.find((item) => item.id === id && item.action === action);
    if (session) await this.terminal.manageHarness(id, session.feed, action === "close");
  }
}
