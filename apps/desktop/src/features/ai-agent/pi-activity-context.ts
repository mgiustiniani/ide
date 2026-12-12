import { isRecord, readStringField } from "./pi-record-fields";

export function readMultiAgentEnvelope(
  event: Record<string, unknown>,
): Record<string, unknown> | undefined {
  return isRecord(event.multiAgent) ? event.multiAgent : undefined;
}

export function readActivityAgentId(event: Record<string, unknown>): string | undefined {
  const multiAgent = readMultiAgentEnvelope(event);
  return (
    (multiAgent ? readStringField(multiAgent, ["agentId"]) : undefined) ??
    readStringField(event, ["agentId"])
  );
}

export function readActivityRunId(event: Record<string, unknown>): string | undefined {
  const multiAgent = readMultiAgentEnvelope(event);
  return (
    (multiAgent ? readStringField(multiAgent, ["runId"]) : undefined) ??
    readStringField(event, ["runId"])
  );
}
