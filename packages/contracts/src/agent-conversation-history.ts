export interface StoredAgentConversation {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: number;
}

export interface StoredAgentMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

/** Read a bounded summary or recent transcript without activating the agent. */
export type AgentConversationHistory =
  | { readonly kind: "list"; readonly conversations: readonly StoredAgentConversation[]; readonly hasMore: boolean }
  | { readonly kind: "conversation"; readonly conversation: StoredAgentConversation;
    readonly messages: readonly StoredAgentMessage[]; readonly partial: boolean };

export type AgentTurnProgress =
  | { readonly kind: "accepted"; readonly turnId: string }
  | { readonly kind: "delta"; readonly turnId: string; readonly text: string };

export type AgentTurnOutcome =
  | { readonly status: "notSent" }
  | { readonly status: "completed"; readonly turnId: string; readonly text: string; readonly truncated: boolean }
  | { readonly status: "interrupted"; readonly turnId: string }
  | { readonly status: "failed"; readonly turnId: string };

export interface AgentTurnResult {
  readonly conversationId: string | null;
  readonly outcome: AgentTurnOutcome;
}

export interface AgentFollowUp {
  /** Null explicitly starts a new conversation if the harness supports it. */
  readonly conversationId: string | null;
  readonly text: string;
  readonly progress: (event: AgentTurnProgress) => void;
  readonly signal: AbortSignal;
}

const AGENT_MESSAGE_BYTES = 8 * 1024;

/** Validate text before a turn enters the provider's submission lifecycle. */
export function agentTurnInputProblem(text: string): string | undefined {
  if (text.length > AGENT_MESSAGE_BYTES || new TextEncoder().encode(text).length > AGENT_MESSAGE_BYTES) {
    return "Enter a message of up to 8 KiB.";
  }
  if (text.includes("\0")) return "Remove null characters before sending this message.";
}
