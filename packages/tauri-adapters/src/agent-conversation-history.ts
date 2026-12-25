import type { AgentConversationHistory, StoredAgentConversation, StoredAgentMessage } from "@ide/contracts";

export function conversationId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value);
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

function summary(value: unknown): value is StoredAgentConversation {
  const entry = record(value);
  return !!entry && conversationId(entry.id) && typeof entry.title === "string" && entry.title.length > 0 &&
    entry.title.length <= 256 && typeof entry.updatedAt === "number" && Number.isSafeInteger(entry.updatedAt) &&
    entry.updatedAt >= 0 && entry.updatedAt <= 253_402_300_799;
}

function message(value: unknown): value is StoredAgentMessage {
  const entry = record(value);
  return !!entry && (entry.role === "user" || entry.role === "assistant") &&
    typeof entry.text === "string" && entry.text.length > 0 && entry.text.length <= 4096;
}

export function readConversationHistory(value: unknown, id?: string): AgentConversationHistory {
  const data = record(value);
  if (data?.kind === "list" && id === undefined && typeof data.hasMore === "boolean" &&
      Array.isArray(data.conversations) && data.conversations.length <= 20 && data.conversations.every(summary) &&
      new Set(data.conversations.map(entry => entry.id)).size === data.conversations.length) {
    return { kind: "list", conversations: data.conversations, hasMore: data.hasMore };
  }
  if (data?.kind === "conversation" && summary(data.conversation) && data.conversation.id === id &&
      typeof data.partial === "boolean" && Array.isArray(data.messages) && data.messages.length <= 40 && data.messages.every(message)) {
    return { kind: "conversation", conversation: data.conversation, messages: data.messages, partial: data.partial };
  }
  throw new Error("Invalid or stale agent conversation history.");
}
