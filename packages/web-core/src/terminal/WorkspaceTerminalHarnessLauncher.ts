import type { AgentHarnessLaunchPort, AgentHarnessLaunchSnapshot } from "../ports/agent-harness-launch-port";
import type { WorkspaceTerminalController } from "./WorkspaceTerminalController";

/** Adapts the existing authorized workspace terminal to harness launch contributions. */
export class WorkspaceTerminalHarnessLauncher implements AgentHarnessLaunchPort {
  private lastRevision?: number;
  private lastSnapshot?: AgentHarnessLaunchSnapshot;

  constructor(private readonly terminal: WorkspaceTerminalController) {}

  subscribe = (listener: () => void): (() => void) => this.terminal.subscribe(listener);

  getSnapshot = (): AgentHarnessLaunchSnapshot => {
    const view = this.terminal.getState();
    const revision = this.terminal.getHarnessLaunchRevision();
    if (revision === this.lastRevision && this.lastSnapshot) return this.lastSnapshot;
    const capabilities = view.capabilities;
    const harnesses = capabilities?.available ? capabilities.harnesses ?? [] : [];
    this.lastRevision = revision;
    this.lastSnapshot = Object.freeze({
      workspaceId: capabilities?.workspaceId ?? null,
      generation: capabilities?.generation ?? null,
      availability: !capabilities ? "checking" : capabilities.available ? "available" : "unavailable",
      authorized: view.trusted,
      busy: view.pending,
      atCapacity: view.sessions.length >= 8,
      error: view.error,
      harnesses: Object.freeze(harnesses.map(({ id, label }) => Object.freeze({ id, label }))),
    });
    return this.lastSnapshot;
  };

  start(id: string, expected: AgentHarnessLaunchSnapshot): void | Promise<void> {
    const current = this.getSnapshot();
    if (current !== expected || current.availability !== "available" || !current.authorized ||
      current.busy || current.atCapacity || !current.harnesses.some((harness) => harness.id === id)) return;
    return this.terminal.startHarness(".", id);
  }
}
