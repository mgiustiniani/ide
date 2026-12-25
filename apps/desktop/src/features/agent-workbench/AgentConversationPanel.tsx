import { useLayoutEffect, useRef, useState } from "react";
import type { AgentConversationHistory as History, AgentFollowUp, AgentTurnResult } from "@ide/contracts";
import { Button } from "@ide/ui";
import type { AgentHarnessLaunchPort } from "@ide/web-core/ports";
import { AgentConversationFollowUp, type AgentConversationDraft } from "./AgentConversationFollowUp";
import { ConversationList, ConversationTranscript } from "./AgentSavedConversations";

interface Props {
  label: string;
  provider: AgentHarnessLaunchPort;
  read?(conversationId?: string): Promise<History>;
  canStart: boolean;
  canFollowUp: boolean;
  send?(followUp: AgentFollowUp): Promise<AgentTurnResult>;
}

const emptyDraft: AgentConversationDraft = { text: "", requiresReview: false };

/** Composes the conversation actions supplied by the selected harness. */
export function AgentConversationPanel({ label, provider, read, canStart, canFollowUp, send }: Props) {
  const [newDraft, setNewDraft] = useState<number>();
  const [drafts, setDrafts] = useState<ReadonlyMap<string | null, AgentConversationDraft>>(() => new Map());
  const [result, setResult] = useState<History>();
  const [pending, setPending] = useState(false);
  const [turnPending, setTurnPending] = useState(false);
  const [error, setError] = useState<string>();
  const request = useRef(0);
  const conversation = result?.kind === "conversation" ? result : undefined;
  const conversationId = conversation?.conversation.id ?? null;
  const creating = newDraft !== undefined && !conversation;
  const showComposer = creating ? canStart : canFollowUp && !!conversation;
  const navigationDisabled = pending || turnPending;
  useLayoutEffect(() => {
    setResult(undefined);
    setNewDraft(undefined);
    setDrafts(new Map());
    setError(undefined);
    setPending(false);
    setTurnPending(false);
    return () => { request.current += 1; };
  }, [provider]);

  function updateDraft(change: (draft: AgentConversationDraft) => AgentConversationDraft) {
    setDrafts(current => {
      const previous = current.get(conversationId) ?? emptyDraft;
      const next = change(previous);
      if (previous.text === next.text && previous.requiresReview === next.requiresReview) return current;
      const updated = new Map(current);
      if (next.text) updated.set(conversationId, next);
      else updated.delete(conversationId);
      return updated;
    });
  }

  async function load(id?: string) {
    if (!read || navigationDisabled) return;
    const attempt = ++request.current;
    setNewDraft(undefined);
    setPending(true);
    setError(undefined);
    try {
      const history = await read(id);
      if (request.current === attempt) setResult(history);
    } catch (failure) {
      if (request.current === attempt) setError(failure instanceof Error ? failure.message : "Could not read conversation history.");
    } finally {
      if (request.current === attempt) setPending(false);
    }
  }

  function close() {
    if (turnPending) return;
    request.current += 1;
    setNewDraft(undefined);
    setResult(undefined);
    setError(undefined);
    setPending(false);
  }

  function start() {
    if (navigationDisabled) return;
    close();
    setNewDraft(request.current);
  }

  async function refreshConversation(id: string) {
    if (!read) return false;
    const attempt = request.current;
    try {
      const history = await read(id);
      if (request.current !== attempt || history.kind !== "conversation" || history.conversation.id !== id) return false;
      setResult(history);
      return true;
    } catch { return false; }
  }

  return <section aria-label={`${label} ${read ? "conversation history" : "conversations"}`} className="max-h-[35vh] shrink-0 space-y-2 overflow-auto border-b border-[var(--border-default)] p-2 text-xs">
    <div className="flex flex-wrap gap-2">
      {read && <Button type="button" variant="secondary" size="sm" disabled={navigationDisabled} onClick={() => void load()}>
        {result?.kind === "conversation" ? "Back to conversations" : result ? "Refresh conversations" : `Show ${label} conversations`}
      </Button>}
      {canStart && send && !creating && <Button type="button" variant="secondary" size="sm" disabled={navigationDisabled}
        onClick={start}>New read-only {label} conversation</Button>}
      {(creating || result || pending || error) && <Button type="button" variant="secondary" size="sm"
        disabled={turnPending} onClick={close}>{read ? "Close history" : "Close conversation"}</Button>}
    </div>
    {pending && <p role="status">Reading conversation history…</p>}
    {error && <p role="alert">{error}</p>}
    {!pending && result?.kind === "list" && <ConversationList history={result} open={id => void load(id)} />}
    {!pending && conversation && <ConversationTranscript history={conversation} />}
    {!pending && showComposer && send && <AgentConversationFollowUp
      key={newDraft ?? conversationId} label={label} conversationId={conversationId}
      draft={drafts.get(conversationId) ?? emptyDraft} updateDraft={updateDraft}
      send={send} refresh={read ? refreshConversation : undefined} onTurnPendingChange={setTurnPending} />}
  </section>;
}
