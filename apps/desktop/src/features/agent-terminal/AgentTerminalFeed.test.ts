import { describe, expect, it, vi } from "vitest";
import { AgentTerminalFeed } from "./AgentTerminalFeed";

const bytes = (value: string) => new TextEncoder().encode(value);
const frame = (sequence: number, data: Uint8Array) => ({
  workspaceId: "one", processGeneration: 1, sequence, data,
});

describe("AgentTerminalFeed", () => {
  it("replays the snapshot and subsequent bytes to a later subscriber", () => {
    const feed = new AgentTerminalFeed();
    const first = vi.fn();
    feed.subscribe(first);
    feed.reset(frame(1, bytes("before ")));
    feed.append(frame(2, bytes("after")));
    const reopened = vi.fn();
    feed.subscribe(reopened);
    expect(first).toHaveBeenLastCalledWith({ kind: "data", ...frame(2, bytes("after")) });
    expect(reopened).toHaveBeenCalledOnce();
    expect(reopened.mock.calls[0]![0]).toMatchObject({ kind: "reset", workspaceId: "one",
      processGeneration: 1, sequence: 2 });
    expect([...reopened.mock.calls[0]![0].data]).toEqual([...bytes("before after")]);
  });

  it("retains only the last MiB and resets when the process changes", () => {
    const feed = new AgentTerminalFeed();
    feed.reset(frame(1, new Uint8Array(1_048_576).fill(1)));
    feed.append(frame(2, new Uint8Array([2, 3, 4])));
    const reopened = vi.fn();
    feed.subscribe(reopened);
    const replay = reopened.mock.calls[0]![0];
    expect(replay.data.length).toBe(1_048_576);
    expect([...replay.data.slice(-4)]).toEqual([1, 2, 3, 4]);
    feed.reset({ ...frame(1, bytes("new")), processGeneration: 2 });
    feed.append(frame(3, bytes("old generation")));
    const current = vi.fn();
    feed.subscribe(current);
    expect(current.mock.calls[0]![0]).toMatchObject({ kind: "reset", workspaceId: "one",
      processGeneration: 2, sequence: 1 });
    expect([...current.mock.calls[0]![0].data]).toEqual([...bytes("new")]);
  });

  it("retains raw bytes across wraparound and isolates its replay from caller mutation", () => {
    const feed = new AgentTerminalFeed();
    feed.reset(frame(1, new Uint8Array(1_048_575).fill(7)));
    const chunk = new Uint8Array([0xf0, 0x9f, 0x98, 0x80]);
    feed.append(frame(2, chunk));
    chunk.fill(0);
    const listener = vi.fn();
    feed.subscribe(listener);
    const replay = listener.mock.calls[0]![0].data;
    expect(replay.length).toBe(1_048_576);
    expect([...replay.slice(-5)]).toEqual([7, 0xf0, 0x9f, 0x98, 0x80]);
    replay.fill(0);
    const next = vi.fn();
    feed.subscribe(next);
    expect([...next.mock.calls[0]![0].data.slice(-4)]).toEqual([0xf0, 0x9f, 0x98, 0x80]);
    feed.append(frame(3, new Uint8Array(1_048_579).fill(9)));
    const oversized = vi.fn();
    feed.subscribe(oversized);
    expect(oversized.mock.calls[0]![0].data).toHaveLength(1_048_576);
    expect(oversized.mock.calls[0]![0].data.every((value: number) => value === 9)).toBe(true);
  });
});
