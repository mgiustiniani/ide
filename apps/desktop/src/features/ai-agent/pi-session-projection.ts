import type { PiAgentSessionMessage } from "@ide/contracts";
import type { AiAgentResponseMessage } from "@ide/ui";
import { isRecord, readStringField } from "./pi-record-fields";

type AiAgentMessage = AiAgentResponseMessage;

const SESSION_MESSAGE_MAX_LENGTH = 4000;
const SESSION_MESSAGE_JSON_MAX_LENGTH = 800;
const SESSION_MESSAGE_TEXT_PARTS_MAX = 8;

function truncateSessionMessageText(
  value: string,
  maxLength = SESSION_MESSAGE_MAX_LENGTH,
): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function stringifyCompactSessionValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") {
    return truncateSessionMessageText(value, SESSION_MESSAGE_MAX_LENGTH);
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);

  try {
    return truncateSessionMessageText(JSON.stringify(value), SESSION_MESSAGE_JSON_MAX_LENGTH);
  } catch {
    return undefined;
  }
}

function readPiSessionMessageTextPart(value: unknown): string | undefined {
  if (typeof value === "string") {
    return truncateSessionMessageText(value);
  }

  if (!isRecord(value)) return undefined;

  const directText = readStringField(value, [
    "text",
    "content",
    "input_text",
    "output_text",
    "message",
  ]);
  if (directText) return truncateSessionMessageText(directText);

  const nestedText = value.text;
  if (isRecord(nestedText)) {
    return readPiSessionMessageTextPart(nestedText);
  }

  return undefined;
}

function readPiSessionMessageContent(message: PiAgentSessionMessage): string | undefined {
  const content = message.content;

  if (typeof content === "string") {
    return truncateSessionMessageText(content);
  }

  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const item of content) {
      const part = readPiSessionMessageTextPart(item);
      if (part) parts.push(part);
      if (parts.length >= SESSION_MESSAGE_TEXT_PARTS_MAX) break;
    }

    if (parts.length > 0) {
      return truncateSessionMessageText(parts.join("\n"));
    }

    return stringifyCompactSessionValue(content);
  }

  const directText = readStringField(message, ["text", "message", "output", "stdout", "stderr"]);
  if (directText) return truncateSessionMessageText(directText);

  return stringifyCompactSessionValue(content ?? message);
}

function mapPiSessionMessageRole(message: PiAgentSessionMessage): AiAgentMessage["role"] {
  const role = typeof message.role === "string" ? message.role.toLowerCase().trim() : "";

  if (role === "user" || role === "human") return "user";
  if (role === "assistant" || role === "ai" || role === "model") return "assistant";
  if (role === "tool" || role === "function") return "tool";
  if (role === "system" || role === "developer") return "system";

  if (typeof message.toolCallId === "string" || typeof message.tool_call_id === "string") {
    return "tool";
  }

  return "system";
}

function readPiSessionMessageTimestamp(message: PiAgentSessionMessage): string | undefined {
  const timestamp = readStringField(message, ["createdAt", "created_at", "timestamp", "time"]);
  if (timestamp) return timestamp;

  const createdAt = message.createdAt ?? message.created_at ?? message.timestamp ?? message.time;
  if (typeof createdAt === "number" && Number.isFinite(createdAt)) {
    const millis = createdAt > 10_000_000_000 ? createdAt : createdAt * 1000;
    return new Date(millis).toLocaleTimeString();
  }

  return undefined;
}

export function convertPiSessionMessagesToAiAgentMessages(
  sessionMessages: readonly PiAgentSessionMessage[],
): AiAgentMessage[] {
  return sessionMessages.flatMap((message, index): AiAgentMessage[] => {
    if (!isRecord(message)) return [];

    const content = readPiSessionMessageContent(message);
    if (!content) return [];

    return [
      {
        id:
          readStringField(message, ["id", "messageId", "message_id", "uuid"]) ??
          `pi-session-${index}`,
        role: mapPiSessionMessageRole(message),
        content,
        createdAt: readPiSessionMessageTimestamp(message),
      },
    ];
  });
}

export function getLatestAiAgentAssistantResponse(messages: readonly AiAgentMessage[]): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === "assistant") return message.content;
  }

  return null;
}
