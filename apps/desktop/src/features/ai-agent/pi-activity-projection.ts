import type { PiAgentRun, PiAgentTraceEvent } from "@ide/contracts";
import type { AiAgentActivityEvent, AiAgentActivityStatus } from "@ide/ui";
import { readActivityChangedFiles } from "./pi-activity-changed-files";
import { readActivityAgentId, readActivityRunId, readMultiAgentEnvelope } from "./pi-activity-context";
import { composeActivityDetail } from "./pi-activity-detail";
import { isRecord, readStringField } from "./pi-record-fields";

function readSequenceValue(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value.trim()) return value.trim();
  return undefined;
}

function readToolName(event: Record<string, unknown>): string | undefined {
  const directName = readStringField(event, ["toolName"]);
  if (directName) return directName;

  const tool = event.tool;
  if (isRecord(tool)) {
    return readStringField(tool, ["name", "toolName"]);
  }

  return undefined;
}

function readMessageRole(event: Record<string, unknown>): string | undefined {
  const message = event.message;
  if (isRecord(message)) {
    return readStringField(message, ["role"]);
  }

  return readStringField(event, ["role"]);
}

function readActivityPluginName(event: Record<string, unknown>, type: string): string | undefined {
  const normalizedType = type.toLowerCase();
  const toolName = readToolName(event);
  if (normalizedType.startsWith("tool_execution_") && toolName) {
    return toolName;
  }

  const role = readMessageRole(event);
  if (normalizedType.includes("message") && role) {
    return role;
  }

  return readStringField(event, ["pluginName", "plugin", "toolName", "name", "extensionName"]);
}

function readActivityTimestamp(event: Record<string, unknown>): string | undefined {
  const timestamp = readStringField(event, ["timestamp", "createdAt", "time"]);
  if (timestamp) return timestamp;

  const multiAgent = readMultiAgentEnvelope(event);
  return multiAgent ? readStringField(multiAgent, ["timestamp"]) : undefined;
}

function readActivityId(event: Record<string, unknown>, type: string, index: number): string {
  const explicitId = readStringField(event, ["id", "eventId", "event_id"]);
  if (explicitId) return explicitId;

  const multiAgent = readMultiAgentEnvelope(event);
  const runId = readActivityRunId(event);
  const sequence = multiAgent
    ? readSequenceValue(multiAgent.sequence)
    : readSequenceValue(event.sequence);
  if (runId && sequence) return `ai-agent-trace-${runId}-${sequence}-${type}`;

  return `ai-agent-activity-${index}`;
}

function normalizeActivityStatus(
  status: unknown,
  eventType: string,
  isError?: unknown,
): AiAgentActivityStatus | undefined {
  if (isError === true) return "error";

  const rawStatus = typeof status === "string" ? status.toLowerCase() : "";
  const rawType = eventType.toLowerCase();

  if (rawStatus === "pending" || rawStatus === "queued" || rawStatus === "retrying")
    return "pending";
  if (rawStatus === "running" || rawStatus === "started" || rawStatus === "in_progress")
    return "running";
  if (
    rawStatus === "success" ||
    rawStatus === "succeeded" ||
    rawStatus === "completed" ||
    rawStatus === "settled"
  )
    return "success";
  if (rawStatus === "error" || rawStatus === "failed") return "error";
  if (rawStatus === "info") return "info";

  if (rawType.includes("error") || rawType.includes("failed")) return "error";
  if (rawType.endsWith("_start")) return "running";
  if (rawType.endsWith("_end") || rawType.endsWith("_settled")) return "success";
  if (rawType.includes("update")) return "info";
  return undefined;
}

export function parseAiAgentActivityEvents(events: unknown): AiAgentActivityEvent[] {
  if (!Array.isArray(events)) return [];

  return events.flatMap((event, index): AiAgentActivityEvent[] => {
    if (!isRecord(event)) return [];

    const type = readStringField(event, ["type", "eventType", "event_type", "kind"]);
    if (!type) return [];

    return [
      {
        id: readActivityId(event, type, index),
        type,
        title: readStringField(event, ["title", "label"]),
        pluginName: readActivityPluginName(event, type),
        detail: composeActivityDetail(event),
        timestamp: readActivityTimestamp(event),
        status: normalizeActivityStatus(event.status, type, event.isError),
        agentId: readActivityAgentId(event),
        runId: readActivityRunId(event),
        changedFiles: readActivityChangedFiles(event),
      },
    ];
  });
}

export function mergeAiAgentActivities(
  current: AiAgentActivityEvent[],
  incoming: AiAgentActivityEvent[],
): AiAgentActivityEvent[] {
  if (incoming.length === 0) return current;

  const seen = new Set(
    current.map(
      (activity) =>
        activity.id ??
        `${activity.type}|${activity.timestamp ?? ""}|${activity.pluginName ?? ""}|${activity.detail ?? ""}`,
    ),
  );
  const merged = [...current];

  for (const activity of incoming) {
    const key =
      activity.id ??
      `${activity.type}|${activity.timestamp ?? ""}|${activity.pluginName ?? ""}|${activity.detail ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(activity);
  }

  return merged;
}

export function withAgentRunContext(
  run: PiAgentRun,
  event: PiAgentTraceEvent,
  index: number,
): PiAgentTraceEvent {
  if (event.multiAgent) return event;

  const enriched: PiAgentTraceEvent = {
    ...event,
    runId: run.runId,
    sequence: index,
  };

  if (run.traceId && readStringField(enriched, ["traceId"]) === undefined) {
    enriched.traceId = run.traceId;
  }
  if (run.agentId && readStringField(enriched, ["agentId"]) === undefined) {
    enriched.agentId = run.agentId;
  }
  if (readStringField(enriched, ["timestamp", "createdAt", "time"]) === undefined) {
    const timestamp = run.startedAt ?? run.sealedAt;
    if (timestamp) enriched.timestamp = timestamp;
  }

  return enriched;
}
