import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

interface PiContent {
  type: string;
  text?: string;
  name?: string;
  id?: string;
  arguments?: { path?: string };
}
interface PiMessage {
  role: string;
  provider?: string;
  model?: string;
  content: PiContent[];
  toolName?: string;
  toolCallId?: string;
  isError?: boolean;
  stopReason?: string;
  errorMessage?: string;
  usage?: { input: number; output: number };
}

function localAssistant(message: PiMessage, modelId: string, providerId: string): boolean {
  return message.role === "assistant" && message.provider === providerId && message.model === modelId;
}

function containsText(message: PiMessage, value: string): boolean {
  return Array.isArray(message.content) && message.content.some(({ type, text }) => type === "text" && text?.includes(value));
}

function readRoundTrip(messages: PiMessage[], modelId: string, providerId: string, fixture: string, value: string) {
  const invocation = messages.findIndex((message) => localAssistant(message, modelId, providerId) && Array.isArray(message.content) &&
    message.content.some(({ type, id, name, arguments: args }) =>
      type === "toolCall" && id && name === "read" && args?.path === fixture));
  if (invocation < 0) return null;
  const call = messages[invocation].content.find((item) =>
    item.type === "toolCall" && item.id && item.name === "read" && item.arguments?.path === fixture);
  const result = messages.findIndex((message, index) => index > invocation && message.role === "toolResult" &&
    message.toolCallId === call?.id && message.toolName === "read" && !message.isError && containsText(message, value));
  if (result < 0) return null;
  const answer = messages.find((message, index) => index > result && localAssistant(message, modelId, providerId) &&
    message.stopReason === "stop" && containsText(message, value));
  const usage = answer?.usage;
  return usage && usage.input > 0 && usage.output > 0 ? usage : null;
}

async function findPiResult(sessionDirectory: string, modelId: string, providerId: string, select: (messages: PiMessage[]) =>
  { input: number; output: number } | null) {
  for (const entry of await readdir(sessionDirectory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
    const source = await readFile(path.join(entry.parentPath, entry.name), "utf8");
    const messages = source.split("\n").slice(0, -1).filter(Boolean).map((line) => JSON.parse(line) as {
      type: string; message?: PiMessage;
    }).flatMap((row) => row.type === "message" && row.message ? [row.message] : []);
    const last = messages.at(-1);
    if (last && localAssistant(last, modelId, providerId) &&
      (last.stopReason === "error" || last.stopReason === "length")) {
      const reason = last.errorMessage ?? `${last.stopReason} after ${last.usage?.output ?? 0} output tokens`;
      throw new Error(`The selected model stopped before completing the request: ${reason}`);
    }
    const usage = select(messages);
    if (usage) return usage;
  }
  return null;
}

/** Find the correlated read and final model reply in the isolated Pi session. */
export function observedPiRead(sessionDirectory: string, modelId: string, fixture: string, value: string, providerId = "synapse-lie") {
  return findPiResult(sessionDirectory, modelId, providerId, (messages) => readRoundTrip(messages, modelId, providerId, fixture, value));
}

export function observedPiReply(sessionDirectory: string, modelId: string, value: string) {
  return findPiResult(sessionDirectory, modelId, "synapse-lie", (messages) => {
    const reply = messages.find((message) => localAssistant(message, modelId, "synapse-lie") &&
      message.stopReason === "stop" && containsText(message, value));
    const usage = reply?.usage;
    return usage && usage.input > 0 && usage.output > 0 ? usage : null;
  });
}
