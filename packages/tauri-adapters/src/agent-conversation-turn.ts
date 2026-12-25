import { Channel } from "@tauri-apps/api/core";
import { agentTurnInputProblem } from "@ide/contracts";
import type { AgentFollowUp, AgentTurnOutcome, AgentTurnResult, WorkspaceTerminalContext } from "@ide/contracts";
import { conversationId } from "./agent-conversation-history";
import { invokeTauri } from "./errors";

const MAX_REPLY = 64 * 1024;
const invalid = "Invalid or stale agent turn. Check the saved conversation before sending again.";

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(invalid);
  return value as Record<string, unknown>;
}

function readOutcome(payload: unknown, conversation: string | null, accepted?: string): AgentTurnOutcome {
  const outcome = record(payload);
  if (outcome.status === "notSent" && accepted === undefined) return { status: "notSent" };
  if (!conversation || !conversationId(outcome.turnId) || (accepted !== undefined && outcome.turnId !== accepted)) throw new Error(invalid);
  if (outcome.status === "interrupted" || outcome.status === "failed") return { status: outcome.status, turnId: outcome.turnId };
  if (outcome.status === "completed" && typeof outcome.text === "string" && outcome.text.length <= MAX_REPLY &&
      typeof outcome.truncated === "boolean") return { status: "completed", turnId: outcome.turnId, text: outcome.text, truncated: outcome.truncated };
  throw new Error(invalid);
}

export async function sendConversationTurn(context: WorkspaceTerminalContext, authorityRevision: number, harness: string,
  discoveryId: string, followUp: AgentFollowUp): Promise<AgentTurnResult> {
  const selected = followUp.conversationId;
  const startConversation = selected === null;
  if (followUp.signal.aborted) return { conversationId: selected, outcome: { status: "notSent" } };
  const problem = agentTurnInputProblem(followUp.text);
  if (problem) throw new Error(problem);
  if ((!startConversation && !conversationId(selected)) || !followUp.text.trim()) throw new Error("Enter a message of up to 8 KiB.");
  const requestId = crypto.randomUUID();
  const identity = { scope: { context, authorityRevision, harness, discoveryId, trusted: true,
    conversationId: followUp.conversationId }, requestId };
  let registered = false;
  let complete = false;
  let invalidEvent = false;
  let created: string | undefined;
  let accepted: string | undefined;
  let streamed = 0;
  let stopping: Promise<unknown> | undefined;
  const stop = () => {
    if (!complete && registered && !stopping && (followUp.signal.aborted || invalidEvent)) {
      stopping = invokeTauri("stop_agent_conversation_turn", { identity }).catch(() => undefined);
    }
  };
  const progress = new Channel<unknown>((payload) => {
    if (complete) return;
    try {
      const event = record(payload);
      if (event.kind === "registered" && !registered) { registered = true; stop(); return; }
      if (!registered) throw new Error(invalid);
      if (event.kind === "created" && startConversation && created === undefined && conversationId(event.conversationId)) {
        created = event.conversationId;
        return;
      }
      if ((startConversation && !created) || !conversationId(event.turnId)) throw new Error(invalid);
      if (event.kind === "accepted" && accepted === undefined) {
        accepted = event.turnId;
        followUp.progress({ kind: "accepted", turnId: accepted });
      } else if (event.kind === "delta" && event.turnId === accepted && typeof event.text === "string") {
        streamed += event.text.length;
        if (streamed > MAX_REPLY) throw new Error(invalid);
        followUp.progress({ kind: "delta", turnId: event.turnId, text: event.text });
      } else { throw new Error(invalid); }
    } catch { invalidEvent = true; stop(); }
  });
  followUp.signal.addEventListener("abort", stop);
  try {
    const request = { identity, text: followUp.text, ...(startConversation ? { startConversation } : {}) };
    const response = record(await invokeTauri("send_agent_conversation_turn", { request, progress }));
    const conversation = created ?? selected;
    if (invalidEvent || response.requestId !== requestId || response.conversationId !== conversation) throw new Error(invalid);
    return { conversationId: conversation, outcome: readOutcome(response.outcome, conversation, accepted) };
  } finally {
    complete = true;
    followUp.signal.removeEventListener("abort", stop);
    await stopping;
  }
}
