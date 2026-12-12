import { readChangedFilesDetail } from "./pi-activity-changed-files";
import { readActivityAgentId } from "./pi-activity-context";
import { isRecord, readStringField } from "./pi-record-fields";

const ACTIVITY_DETAIL_MAX_LENGTH = 360;
const ACTIVITY_DETAIL_PART_MAX_LENGTH = 180;

function truncateActivityDetail(
  value: string,
  maxLength = ACTIVITY_DETAIL_MAX_LENGTH,
): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function stringifyActivityDetail(
  value: unknown,
  maxLength = ACTIVITY_DETAIL_MAX_LENGTH,
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return truncateActivityDetail(value, maxLength);
  if (typeof value === "number" || typeof value === "boolean") return String(value);

  try {
    return truncateActivityDetail(JSON.stringify(value), maxLength);
  } catch {
    return undefined;
  }
}

function readMessageDetail(event: Record<string, unknown>): string | undefined {
  const message = event.message;

  if (typeof message === "string") {
    return stringifyActivityDetail(message, ACTIVITY_DETAIL_PART_MAX_LENGTH);
  }

  if (isRecord(message)) {
    const role = readStringField(message, ["role"]);
    const content = readStringField(message, ["content", "text", "delta"]);
    if (content) {
      const detail = role ? `${role}: ${content}` : content;
      return stringifyActivityDetail(detail, ACTIVITY_DETAIL_PART_MAX_LENGTH);
    }
    if (role) return `role: ${role}`;
  }

  const role = readStringField(event, ["role"]);
  const content = readStringField(event, ["content", "text", "delta"]);
  if (content) {
    const detail = role ? `${role}: ${content}` : content;
    return stringifyActivityDetail(detail, ACTIVITY_DETAIL_PART_MAX_LENGTH);
  }

  return undefined;
}

function readContentText(value: unknown): string | undefined {
  if (typeof value === "string") {
    return stringifyActivityDetail(value, ACTIVITY_DETAIL_PART_MAX_LENGTH);
  }

  if (!isRecord(value)) return undefined;

  const directText = readStringField(value, ["text", "message", "output", "stdout", "stderr"]);
  if (directText) {
    return stringifyActivityDetail(directText, ACTIVITY_DETAIL_PART_MAX_LENGTH);
  }

  const content = value.content;
  if (typeof content === "string") {
    return stringifyActivityDetail(content, ACTIVITY_DETAIL_PART_MAX_LENGTH);
  }

  if (!Array.isArray(content)) return undefined;

  const parts: string[] = [];
  for (const item of content) {
    if (typeof item === "string" && item.trim()) {
      parts.push(item.trim());
    } else if (isRecord(item)) {
      const text = readStringField(item, ["text", "content"]);
      if (text) parts.push(text);
    }

    if (parts.length >= 3) break;
  }

  return parts.length > 0
    ? stringifyActivityDetail(parts.join("\n"), ACTIVITY_DETAIL_PART_MAX_LENGTH)
    : undefined;
}

function summarizePayload(label: string, value: unknown): string | undefined {
  const changedFiles = readChangedFilesDetail(value);
  if (changedFiles) return changedFiles;

  const content =
    readContentText(value) ?? stringifyActivityDetail(value, ACTIVITY_DETAIL_PART_MAX_LENGTH);
  return content ? `${label}: ${content}` : undefined;
}

function summarizeActivityPayload(event: Record<string, unknown>): string | undefined {
  if (event.args !== undefined) {
    return summarizePayload("args", event.args);
  }

  if (event.partialResult !== undefined) {
    return summarizePayload("partial", event.partialResult);
  }

  if (event.result !== undefined) {
    return summarizePayload("result", event.result);
  }

  return readChangedFilesDetail(event);
}

export function composeActivityDetail(event: Record<string, unknown>): string | undefined {
  const primary =
    stringifyActivityDetail(event.preview) ??
    stringifyActivityDetail(event.detail) ??
    readMessageDetail(event) ??
    stringifyActivityDetail(event.error) ??
    stringifyActivityDetail(event.text) ??
    summarizeActivityPayload(event);

  const agentId = readActivityAgentId(event);
  if (!agentId) return primary;

  const agentDetail = `agent: ${agentId}`;
  if (!primary) return agentDetail;
  if (primary.includes(agentDetail)) return primary;
  return truncateActivityDetail(`${primary} · ${agentDetail}`);
}
