import type { AgentHarnessLaunchPort, AgentHarnessLaunchSnapshot } from "../ports/agent-harness-launch-port";
import { WORKSPACE_TERMINAL_SESSION_LIMIT, type AgentFollowUp, type LocalModelProfile } from "@ide/contracts";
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
      unavailableReason: capabilities?.available === false ? capabilities.reason : null,
      authorized: view.trusted,
      busy: view.pending,
      refreshing: view.refreshingHarnesses,
      atCapacity: view.sessions.length >= WORKSPACE_TERMINAL_SESSION_LIMIT,
      error: view.error,
      harnesses: Object.freeze(harnesses.map(({ id, label, configuration, discoveryId, conversationHistory, conversationFollowUp, conversationStart }) =>
        Object.freeze({ id, label, ...(configuration ? { configuration } : {}), ...(discoveryId ? { discoveryId } : {}),
          ...(conversationHistory ? { conversationHistory } : {}), ...(conversationFollowUp ? { conversationFollowUp } : {}),
          ...(conversationStart ? { conversationStart } : {}) }))),
    });
    return this.lastSnapshot;
  };

  start(id: string, expected: AgentHarnessLaunchSnapshot, profile?: LocalModelProfile): boolean | Promise<boolean> {
    const current = this.getSnapshot();
    if (current !== expected || current.availability !== "available" || !current.authorized ||
      current.busy || current.refreshing || current.atCapacity ||
      !current.harnesses.some((harness) => harness.id === id)) return false;
    return this.terminal.startHarness(".", id, profile);
  }

  refresh(expected: AgentHarnessLaunchSnapshot): void | Promise<void> {
    if (this.getSnapshot() === expected) return this.terminal.refreshHarnesses();
  }

  async discoverModels(id: string, port: number, expected: AgentHarnessLaunchSnapshot): Promise<readonly string[]> {
    if (this.getSnapshot() !== expected || !expected.authorized || expected.refreshing ||
        !expected.harnesses.some((harness) => harness.id === id && harness.configuration === "local-model")) {
      throw new Error("The local model selection is no longer current.");
    }
    return this.terminal.discoverModels(port);
  }

  async readConversationHistory(id: string, authorityRevision: number, expected: AgentHarnessLaunchSnapshot,
    conversationId?: string) {
    if (this.getSnapshot() !== expected || !expected.authorized || expected.refreshing) {
      throw new Error("The agent conversation selection is no longer current.");
    }
    return this.terminal.readConversationHistory(id, authorityRevision, conversationId);
  }

  async sendConversationTurn(id: string, authorityRevision: number, expected: AgentHarnessLaunchSnapshot, followUp: AgentFollowUp) {
    if (this.getSnapshot() !== expected || !expected.authorized || expected.refreshing) {
      throw new Error("The agent conversation selection is no longer current.");
    }
    return this.terminal.sendConversationTurn(id, authorityRevision, followUp);
  }
}
