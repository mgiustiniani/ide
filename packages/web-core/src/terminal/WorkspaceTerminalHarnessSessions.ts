import type { RawTerminalFeed } from "@ide/contracts";
import type {
  AgentHarnessSession,
  AgentHarnessSessionAction,
  AgentHarnessSessionActivity,
  AgentHarnessSessionsPort,
  AgentHarnessSessionsSnapshot,
} from "../ports/agent-harness-sessions-port";
import type { WorkspaceTerminalController, WorkspaceTerminalView } from "./WorkspaceTerminalController";

const WORKING_WINDOW_MS = 5_000;

interface RetainedSession extends AgentHarnessSession {
  readonly feed: RawTerminalFeed;
  readonly activity: AgentHarnessSessionActivity;
  readonly lastOutputAt: number | null;
  readonly unseenExit: boolean;
}

interface SessionActivityTracker {
  lastCursor: number;
  lastOutputAt: number | null;
  lastState: AgentHarnessSession["state"];
  unseenExit: boolean;
}

function sameSessions(previous: readonly RetainedSession[], current: readonly RetainedSession[]): boolean {
  return previous.length === current.length && previous.every((session, index) => {
    const next = current[index];
    return session.id === next.id && session.feed === next.feed &&
      session.label === next.label && session.state === next.state &&
      session.activity === next.activity && session.lastOutputAt === next.lastOutputAt &&
      session.unseenExit === next.unseenExit &&
      session.action === next.action && session.busy === next.busy && session.error === next.error;
  });
}

/** Projects the terminal's retained agent sessions without exposing their output or native identity. */
export class WorkspaceTerminalHarnessSessions implements AgentHarnessSessionsPort {
  private lastView: WorkspaceTerminalView | undefined;
  private revision = -1;
  private sessions: RetainedSession[] = [];
  private readonly trackers = new WeakMap<RawTerminalFeed, SessionActivityTracker>();
  private readonly listeners = new Set<() => void>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private idleDueAt: number | null = null;
  private snapshot: AgentHarnessSessionsSnapshot = Object.freeze({
    workspaceId: null, generation: null, sessions: Object.freeze([]),
  });

  constructor(
    private readonly terminal: WorkspaceTerminalController,
    private readonly now: () => number = Date.now,
    private readonly workingWindowMs: number = WORKING_WINDOW_MS,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    const unsubscribeTerminal = this.terminal.subscribe(listener);
    return () => {
      this.listeners.delete(listener);
      unsubscribeTerminal();
      if (this.listeners.size === 0 && this.idleTimer !== null) {
        clearTimeout(this.idleTimer);
        this.idleTimer = null;
        this.idleDueAt = null;
      }
    };
  };

  private scheduleIdleCheck(delayMs: number) {
    if (this.listeners.size === 0) {
      if (this.idleTimer !== null) clearTimeout(this.idleTimer);
      this.idleTimer = null;
      this.idleDueAt = null;
      return;
    }
    const dueAt = this.now() + Math.max(0, delayMs);
    if (this.idleTimer !== null && this.idleDueAt !== null && Math.abs(this.idleDueAt - dueAt) < 25) {
      return;
    }
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleDueAt = dueAt;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.idleDueAt = null;
      const before = this.snapshot;
      const after = this.computeSnapshot(true);
      if (after !== before) {
        for (const listener of this.listeners) listener();
      }
    }, Math.max(0, delayMs));
  }

  private projectSessions(view: WorkspaceTerminalView): RetainedSession[] {
    const capability = view.capabilities;
    if (!view.trusted || !capability?.available) return [];
    const currentTime = this.now();
    let nextIdleDelay: number | null = null;
    const sessions: RetainedSession[] = [];

    for (const { snapshot, feed, busy, actionError } of view.sessions) {
      if (!snapshot.harness || snapshot.clientId !== capability.clientId ||
          snapshot.workspaceId !== capability.workspaceId || snapshot.generation !== capability.generation) continue;

      let tracker = this.trackers.get(feed);
      if (!tracker) {
        tracker = {
          lastCursor: snapshot.nextCursor,
          lastOutputAt: snapshot.nextCursor > 0 ? currentTime : null,
          lastState: snapshot.state,
          unseenExit: false,
        };
        this.trackers.set(feed, tracker);
      } else {
        if (snapshot.nextCursor > tracker.lastCursor) {
          tracker.lastCursor = snapshot.nextCursor;
          tracker.lastOutputAt = currentTime;
        }
        const endedUnexpectedly =
          tracker.lastState === "running" &&
          (snapshot.state === "exited" || snapshot.state === "failed");
        if (endedUnexpectedly && view.activeSessionId !== snapshot.sessionId) {
          tracker.unseenExit = true;
        } else if (view.activeSessionId === snapshot.sessionId) {
          tracker.unseenExit = false;
        }
        tracker.lastState = snapshot.state;
      }

      let activity: AgentHarnessSessionActivity;
      if (snapshot.state === "running") {
        const elapsed = tracker.lastOutputAt === null ? Infinity : currentTime - tracker.lastOutputAt;
        if (elapsed < this.workingWindowMs) {
          activity = "working";
          const remaining = this.workingWindowMs - elapsed;
          nextIdleDelay = nextIdleDelay === null ? remaining : Math.min(nextIdleDelay, remaining);
        } else {
          activity = "idle";
        }
      } else {
        activity = snapshot.state;
      }

      const label = capability.harnesses?.find((harness) => harness.id === snapshot.harness)?.label ?? snapshot.harness;
      const ended = snapshot.state === "stopped" || snapshot.state === "exited";
      sessions.push({
        id: snapshot.sessionId,
        label,
        state: snapshot.state,
        activity,
        lastOutputAt: tracker.lastOutputAt,
        unseenExit: tracker.unseenExit,
        feed,
        busy,
        action: busy ? null : ended ? "close" : "stop",
        error: actionError ?? snapshot.error,
      });
    }

    if (nextIdleDelay !== null) {
      this.scheduleIdleCheck(nextIdleDelay);
    } else if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
      this.idleDueAt = null;
    }

    return sessions;
  }

  private computeSnapshot(force: boolean): AgentHarnessSessionsSnapshot {
    const view = this.terminal.getState();
    const revision = this.terminal.getHarnessLaunchRevision();
    if (
      !force &&
      view === this.lastView &&
      revision === this.revision &&
      (this.idleDueAt === null || this.now() < this.idleDueAt)
    )
      return this.snapshot;
    this.lastView = view;
    const sessions = this.projectSessions(view);
    if (revision !== this.revision || !sameSessions(this.sessions, sessions)) {
      this.revision = revision;
      this.sessions = sessions;
      this.snapshot = Object.freeze({
        workspaceId: view.capabilities?.workspaceId ?? null,
        generation: view.capabilities?.generation ?? null,
        sessions: Object.freeze(sessions.map(({ id, label, state, activity, lastOutputAt, unseenExit, action, busy, error }) =>
          Object.freeze({ id, label, state, activity, lastOutputAt, unseenExit, action, busy, error }))),
      });
    }
    return this.snapshot;
  }

  getSnapshot = (): AgentHarnessSessionsSnapshot => this.computeSnapshot(false);

  select(id: string, expected: AgentHarnessSessionsSnapshot): boolean {
    const current = this.getSnapshot();
    if (current !== expected || !current.sessions.some((session) => session.id === id && !session.busy)) return false;
    const selected = this.sessions.find((session) => session.id === id);
    if (selected) {
      const tracker = this.trackers.get(selected.feed);
      if (tracker) tracker.unseenExit = false;
    }
    this.terminal.select(id);
    const ok = this.terminal.getState().activeSessionId === id;
    if (ok) {
      // Preserve reference identity when no session property changed.
      const prev = this.snapshot;
      this.lastView = undefined;
      if (this.getSnapshot() !== prev) {
        // Keep callers comparing expected snapshot valid only when nothing changed.
      }
    }
    return ok && (this.getSnapshot() === expected || this.terminal.getState().activeSessionId === id);
  }

  async perform(id: string, action: AgentHarnessSessionAction, expected: AgentHarnessSessionsSnapshot) {
    if (this.getSnapshot() !== expected) return;
    const session = this.sessions.find((item) => item.id === id && item.action === action);
    if (session) await this.terminal.manageHarness(id, session.feed, action === "close");
  }
}
