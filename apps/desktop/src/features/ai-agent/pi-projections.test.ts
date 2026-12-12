import { describe, expect, it } from "vitest";
import {
  mergeAiAgentActivities,
  parseAiAgentActivityEvents,
  withAgentRunContext,
} from "./pi-activity-projection";
import {
  convertPiSessionMessagesToAiAgentMessages,
  getLatestAiAgentAssistantResponse,
} from "./pi-session-projection";

describe("Pi session presentation", () => {
  it("restores readable messages and selects the latest assistant response", () => {
    const messages = convertPiSessionMessagesToAiAgentMessages([
      { id: "question", role: "human", content: "  Help me  " },
      { role: "model", content: [{ text: "First part" }, { text: "Second part" }] },
      { tool_call_id: "call-1", content: { result: "done" } },
      { role: "assistant", content: "  " },
    ]);
    expect(messages.map(({ role, content }) => ({ role, content }))).toEqual([
      { role: "user", content: "Help me" },
      { role: "assistant", content: "First part\nSecond part" },
      { role: "tool", content: '{"result":"done"}' },
    ]);
    expect(getLatestAiAgentAssistantResponse(messages)).toBe("First part\nSecond part");
  });

  it("bounds a long restored message without dropping its visible content", () => {
    const messages = convertPiSessionMessagesToAiAgentMessages([
      { role: "assistant", content: "x".repeat(5000) },
    ]);
    expect(messages[0].content).toHaveLength(4000);
    expect(messages[0].content).toMatch(/^x+…$/u);
  });
});

describe("Pi activity presentation", () => {
  it("keeps run context and unique changed files when merging a restored trace", () => {
    const enriched = withAgentRunContext(
      { runId: "run-1", agentId: "agent-1", startedAt: "2026-01-01T10:00:00Z" },
      { type: "tool_execution_end", toolName: "edit", status: "completed", result: {
        changedFiles: [{ path: "src/a.ts", status: "modified" }],
        details: { changedFiles: [{ path: "src/a.ts", status: "modified" }, { filePath: "src/b.ts", changeType: "added" }] },
      } },
      2,
    );
    const events = parseAiAgentActivityEvents([enriched, null, { label: "no event type" }]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: "ai-agent-trace-run-1-2-tool_execution_end", status: "success", pluginName: "edit",
      runId: "run-1", agentId: "agent-1", timestamp: "2026-01-01T10:00:00Z",
      changedFiles: [{ path: "src/a.ts", status: "modified" }, { path: "src/b.ts", status: "added" }],
    });
    expect(mergeAiAgentActivities(events, events)).toEqual(events);
  });

  it("preserves an existing multi-agent envelope instead of replacing its authority", () => {
    const event = { type: "agent_end", multiAgent: {
      schemaVersion: "pi-multi-agent-trace-v1" as const, runId: "original-run", traceId: "original-trace",
      workspaceId: "workspace", agentId: "original-agent", timestamp: "2026-01-01T10:00:00Z",
      sequence: 4, previousHash: "previous", hash: "current",
    } };
    const enriched = withAgentRunContext({ runId: "other-run", agentId: "other-agent" }, event, 2);
    expect(enriched).toBe(event);
    expect(parseAiAgentActivityEvents([enriched])[0]).toMatchObject({
      id: "ai-agent-trace-original-run-4-agent_end", runId: "original-run", agentId: "original-agent",
    });
  });
});
