import type { WorkspaceTerminalHarness } from "@ide/contracts";
import type { AgentHarnessLaunchPort, AgentHarnessLaunchSnapshot } from "@ide/web-core/ports";

interface ConversationSource {
  readonly key: number;
  readonly harness: Readonly<WorkspaceTerminalHarness>;
}

function sameSource(previous: WorkspaceTerminalHarness, current: WorkspaceTerminalHarness): boolean {
  return previous.id === current.id && previous.discoveryId === current.discoveryId &&
    previous.label === current.label && previous.conversationHistory === current.conversationHistory &&
    previous.conversationFollowUp === current.conversationFollowUp &&
    previous.conversationStart === current.conversationStart;
}

/** Keeps one conversation view for each admitted harness, independently of other discoveries. */
export class AgentConversationSources {
  private lastLaunchSnapshot?: AgentHarnessLaunchSnapshot;
  private sources: readonly ConversationSource[] = [];
  private nextKey = 0;

  constructor(private readonly launcher: AgentHarnessLaunchPort,
    private readonly workspaceId: string, private readonly generation: number) {}

  subscribe = (notify: () => void): (() => void) => this.launcher.subscribe(() => {
    const previous = this.sources;
    if (this.getSnapshot() !== previous) notify();
  });

  getSnapshot = (): readonly ConversationSource[] => {
    const snapshot = this.launcher.getSnapshot();
    if (snapshot === this.lastLaunchSnapshot) return this.sources;
    this.lastLaunchSnapshot = snapshot;
    const candidates = snapshot.workspaceId === this.workspaceId && snapshot.generation === this.generation &&
      snapshot.availability === "available" && snapshot.authorized
      ? snapshot.harnesses.filter(harness => harness.discoveryId &&
        ((harness.conversationHistory && this.launcher.readConversationHistory) ||
          (harness.conversationStart && this.launcher.sendConversationTurn))) : [];
    const next = candidates.map(harness => this.sources.find(source => sameSource(source.harness, harness)) ??
      { key: ++this.nextKey, harness });
    if (next.length !== this.sources.length || next.some((source, index) => source !== this.sources[index])) {
      this.sources = next;
    }
    return this.sources;
  };

  currentSnapshot(source: ConversationSource): AgentHarnessLaunchSnapshot {
    if (!this.getSnapshot().includes(source)) throw new Error("The agent conversation selection is no longer current.");
    return this.launcher.getSnapshot();
  }
}
