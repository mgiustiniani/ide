import { useId, useLayoutEffect, useRef, useState } from "react";
import { agentTurnInputProblem } from "@ide/contracts";
import type { AgentFollowUp, AgentTurnResult } from "@ide/contracts";
import { Button } from "@ide/ui";

export interface AgentConversationDraft {
  text: string;
  requiresReview: boolean;
}

interface Props {
  label: string;
  conversationId: string | null;
  draft: AgentConversationDraft;
  updateDraft(change: (draft: AgentConversationDraft) => AgentConversationDraft): void;
  send(followUp: AgentFollowUp): Promise<AgentTurnResult>;
  refresh?(conversationId: string): Promise<boolean>;
  onTurnPendingChange(pending: boolean): void;
}

export function AgentConversationFollowUp({
  label, conversationId, draft, updateDraft, send, refresh, onTurnPendingChange,
}: Props) {
  const creating = conversationId === null;
  const active = useRef<AbortController | null>(null);
  const [reply, setReply] = useState("");
  const [status, setStatus] = useState<string>();
  const [error, setError] = useState<string>();
  const [phase, setPhase] = useState<"idle" | "sending" | "stopping" | "finished" | "refresh-required">("idle");
  const problemId = useId();
  const inputProblem = agentTurnInputProblem(draft.text);
  const pending = phase === "sending" || phase === "stopping";
  const canSend = phase === "idle" && !draft.requiresReview && !inputProblem && !!draft.text.trim();
  const discardDraft = () => updateDraft(() => ({ text: "", requiresReview: false }));
  useLayoutEffect(() => () => {
    const operation = active.current;
    active.current = null;
    if (operation) {
      operation.abort();
      onTurnPendingChange(false);
    }
  }, [onTurnPendingChange]);

  async function submit() {
    if (active.current || !canSend) return;
    const operation = new AbortController();
    active.current = operation;
    onTurnPendingChange(true);
    setPhase("sending");
    setReply("");
    setError(undefined);
    setStatus(`Sending to the configured ${label} model…`);
    try {
      const { conversationId: returnedId, outcome } = await send({ conversationId, text: draft.text, signal: operation.signal, progress: event => {
        if (active.current !== operation) return;
        if (event.kind === "accepted") { discardDraft(); setStatus(`${label} is replying…`); }
        else setReply(text => text + event.text);
      } });
      if (active.current !== operation) return;
      if (outcome.status === "notSent") {
        setStatus(creating && returnedId ? `Message kept in the editor. ${label} opened a conversation before Stop.` : "Message kept in the editor.");
        setPhase("idle");
        return;
      }
      discardDraft();
      if (outcome.status === "completed") setReply(outcome.text);
      const refreshed = refresh && returnedId !== null && await refresh(returnedId);
      if (active.current !== operation) return;
      if (refreshed) setReply("");
      setPhase(refreshed ? "idle" : refresh ? "refresh-required" : "finished");
      setStatus(outcome.status === "interrupted" ? `${label} confirmed the turn stopped.` :
        outcome.status === "failed" ? `${label} reported that the turn failed.` :
          outcome.truncated ? `${label} finished. The reply preview reached its size limit.` : `${label} finished the turn.`);
    } catch (failure) {
      if (active.current !== operation) return;
      updateDraft(current => ({ ...current, requiresReview: Boolean(current.text) }));
      setStatus(undefined);
      setError(failure instanceof Error ? failure.message : `Could not confirm the ${label} turn.`);
      setPhase("refresh-required");
    } finally {
      if (active.current === operation) {
        active.current = null;
        onTurnPendingChange(false);
      }
    }
  }

  function stop() {
    active.current?.abort();
    setPhase("stopping");
    setStatus(`Waiting for ${label} to confirm the stop…`);
  }

  return <form aria-label={creating ? `New ${label} conversation` : `${label} follow-up`} className="space-y-2 border-t border-[var(--border-default)] pt-2"
    onSubmit={event => { event.preventDefault(); void submit(); }}>
    {phase !== "finished" && <>
      <label className="block space-y-1">
        <span>{creating ? "First message" : "Follow-up message"}</span>
        <textarea className="block min-h-16 w-full ide-field p-2 text-sm"
          aria-invalid={inputProblem ? true : undefined} aria-describedby={inputProblem ? problemId : undefined}
          value={draft.text} disabled={pending}
          onChange={event => {
            const text = event.currentTarget.value;
            updateDraft(current => ({ ...current, text }));
          }} />
      </label>
      {inputProblem && <p id={problemId} role="status">{inputProblem}</p>}
      <p className="text-[var(--text-secondary)]">{creating
        ? `${label} starts a conversation with the configured model when you send. Workspace access is read-only.`
        : `${label} uses the configured model and saves the turn in this conversation. Workspace access is read-only.`}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={!canSend}>
          {creating ? "Send first message" : "Send read-only follow-up"}
        </Button>
        {draft.text && !pending && <Button type="button" size="sm" variant="secondary" onClick={discardDraft}>
          Discard draft
        </Button>}
        {draft.requiresReview && phase === "idle" && <Button type="button" size="sm" variant="secondary"
          onClick={() => updateDraft(current => ({ ...current, requiresReview: false }))}>
          Enable retry
        </Button>}
        {pending && <Button type="button" size="sm" variant="secondary"
          disabled={phase === "stopping"} onClick={stop}>Stop {label} turn</Button>}
      </div>
    </>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {draft.requiresReview && phase === "idle" && <p>{refresh
      ? "Check saved messages before retrying an unconfirmed send."
      : "Check the message with the agent before retrying an unconfirmed send."}</p>}
    {phase === "refresh-required" && <p>{!refresh
      ? "Check the message with the agent before sending again."
      : creating ? "Check conversation history for the message before sending again."
        : "Reopen this conversation to check its saved messages before sending again."}</p>}
    {reply && <p aria-label={`Live ${label} reply`} className="whitespace-pre-wrap break-words rounded border border-[var(--border-default)] p-2">{reply}</p>}
  </form>;
}
