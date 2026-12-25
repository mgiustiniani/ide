import { useMemo, useSyncExternalStore } from "react";
import type { AgentHarnessLaunchPort } from "@ide/web-core/ports";
import { AgentConversationPanel } from "./AgentConversationPanel";
import { AgentConversationSources } from "./agentConversationSources";

interface Props {
  launcher: AgentHarnessLaunchPort;
  workspaceId: string;
  generation: number;
  authorityRevision: number;
  isWorkspaceCurrent(): boolean;
}

export function AgentHarnessConversations({ launcher, workspaceId, generation, authorityRevision, isWorkspaceCurrent }: Props) {
  const sources = useMemo(() => new AgentConversationSources(launcher, workspaceId, generation), [launcher, workspaceId, generation]);
  const conversations = useSyncExternalStore(sources.subscribe, sources.getSnapshot);
  const readHistory = launcher.readConversationHistory;
  const sendTurn = launcher.sendConversationTurn;
  return conversations.map(source => {
    const { harness } = source;
    const currentSnapshot = () => {
      if (!isWorkspaceCurrent()) throw new Error("This workspace is no longer active.");
      return sources.currentSnapshot(source);
    };
    return <AgentConversationPanel key={source.key} label={harness.label} provider={launcher}
      canStart={harness.conversationStart === true} canFollowUp={harness.conversationFollowUp === true}
      read={harness.conversationHistory && readHistory
        ? async conversationId => readHistory.call(launcher, harness.id, authorityRevision, currentSnapshot(), conversationId)
        : undefined}
      send={(harness.conversationStart || harness.conversationFollowUp) && sendTurn
        ? async followUp => sendTurn.call(launcher, harness.id, authorityRevision, currentSnapshot(), followUp)
        : undefined} />;
  });
}
