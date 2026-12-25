import type { AgentConversationHistory as History, StoredAgentConversation } from "@ide/contracts";

const updatedTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function ConversationList({ history, open }: {
  history: Extract<History, { kind: "list" }>;
  open(id: StoredAgentConversation["id"]): void;
}) {
  if (!history.conversations.length) return <p>No indexed conversations for this workspace.</p>;
  return <>
    <ul className="space-y-1">
      {history.conversations.map(entry => {
        const time = new Date(entry.updatedAt * 1000);
        return <li key={entry.id} className="flex flex-wrap items-baseline gap-x-2">
          <button type="button" className="min-w-0 flex-1 break-words rounded px-2 py-1 text-left hover:bg-[var(--highlight-bg)]"
            onClick={() => open(entry.id)}>{entry.title}</button>
          <time dateTime={time.toISOString()} className="text-[var(--text-secondary)]">{updatedTime.format(time)}</time>
        </li>;
      })}
    </ul>
    {history.hasMore && <p className="text-[var(--text-secondary)]">Showing the 20 most recently updated conversations.</p>}
  </>;
}

export function ConversationTranscript({ history }: { history: Extract<History, { kind: "conversation" }> }) {
  return <>
    <h4 className="break-words font-medium">{history.conversation.title}</h4>
    {history.partial && <p className="text-[var(--text-secondary)]">Some older messages or long text are omitted.</p>}
    {history.messages.length === 0 ? <p>No saved text messages.</p> :
      <ol aria-label="Saved messages" className="space-y-2">
        {history.messages.map(({ role, text }, index) => <li key={index} className="rounded border border-[var(--border-default)] p-2">
          <div className="font-medium">{role === "user" ? "You" : "Assistant"}</div>
          <p className="whitespace-pre-wrap break-words">{text}</p>
        </li>)}
      </ol>}
  </>;
}
