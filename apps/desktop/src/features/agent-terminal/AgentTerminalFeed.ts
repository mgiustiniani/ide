import type { AgentTerminalFeedEvent, AgentTerminalFeedSource } from "@ide/contracts";
import { BoundedByteBuffer } from "@ide/web-core/terminal/BoundedByteBuffer";

type TerminalFrame = Omit<AgentTerminalFeedEvent, "kind">;
type AgentTerminalFeedListener = Parameters<AgentTerminalFeedSource["subscribe"]>[0];
const REPLAY_CAP_BYTES = 1_048_576;

/**
 * Renderer-local byte fan-out for xterm. The authoritative bounded transcript
 * remains in the native PTY manager; this bounded cache lets a newly mounted view
 * replay the snapshot and the bytes streamed since it was captured.
 */
export class AgentTerminalFeed implements AgentTerminalFeedSource {
  private listeners = new Set<AgentTerminalFeedListener>();
  private current: Omit<TerminalFrame, "data"> | null = null;
  private readonly replay = new BoundedByteBuffer(REPLAY_CAP_BYTES);

  reset(event: TerminalFrame): void {
    this.replay.clear();
    this.replay.append(event.data);
    this.current = { workspaceId: event.workspaceId, processGeneration: event.processGeneration,
      sequence: event.sequence };
    for (const listener of this.listeners) listener({ kind: "reset", ...event });
  }

  append(event: TerminalFrame): void {
    if (
      !this.current ||
      event.workspaceId !== this.current.workspaceId ||
      event.processGeneration !== this.current.processGeneration ||
      event.sequence <= this.current.sequence
    ) {
      return;
    }
    this.replay.append(event.data);
    this.current = { ...this.current, sequence: event.sequence };
    const next: AgentTerminalFeedEvent = { kind: "data", ...event };
    for (const listener of this.listeners) listener(next);
  }

  subscribe(listener: AgentTerminalFeedListener): () => void {
    this.listeners.add(listener);
    if (this.current) listener({ kind: "reset", ...this.current, data: this.replay.snapshot() });
    return () => this.listeners.delete(listener);
  }
}
