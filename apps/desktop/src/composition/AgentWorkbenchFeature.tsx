import { useCallback, useMemo } from "react";
import type { WorkspaceInfo } from "@ide/contracts";
import { TauriEditorOpenRangeAdapter, TauriLocalModelPresetPersistence } from "@ide/tauri-adapters";
import type { PiWorkspaceAgentPort } from "@ide/web-core/ports";
import type { WorkspaceTerminalController } from "@ide/web-core/terminal/WorkspaceTerminalController";
import { WorkspaceTerminalHarnessLauncher } from "@ide/web-core/terminal/WorkspaceTerminalHarnessLauncher";
import { WorkspaceTerminalHarnessSessions } from "@ide/web-core/terminal/WorkspaceTerminalHarnessSessions";
import { AgentWorkbench } from "../features/agent-workbench/AgentWorkbench";
import { LocalModelPresetStore } from "../features/agent-workbench/localModelPresets";
import type { useDocumentNavigationController } from "../features/document/useDocumentNavigationController";
import { PiWorkspaceAgentActivity } from "../features/pi-workspace-agent/PiWorkspaceAgentActivity";
import { usePiSourceNavigation } from "../features/pi-workspace-agent/usePiSourceNavigation";
import type { WorkspaceContextSnapshot } from "../features/workspace/useWorkspaceController";
import { createDesktopChangesReview } from "./createDesktopChangesReview";

const localModelProfiles = new LocalModelPresetStore(new TauriLocalModelPresetPersistence());

interface Props {
  dockOpen: boolean;
  terminal: WorkspaceTerminalController;
  pi: PiWorkspaceAgentPort;
  workspace: WorkspaceInfo | null;
  scope: WorkspaceContextSnapshot;
  getWorkspaceContext(): WorkspaceContextSnapshot;
  openTerminal(): void;
  openFile: Parameters<typeof useDocumentNavigationController>[0]["openFileProgrammatically"];
  navigate: ReturnType<typeof useDocumentNavigationController>["navigateToLocation"];
}

/** Connects installed desktop providers to the shared workbench and editor. */
export function AgentWorkbenchFeature({
  dockOpen, terminal, pi, workspace, scope, getWorkspaceContext, openTerminal, openFile, navigate,
}: Props) {
  const launcher = useMemo(() => new WorkspaceTerminalHarnessLauncher(terminal), [terminal]);
  const sessions = useMemo(() => new WorkspaceTerminalHarnessSessions(terminal), [terminal]);
  const { workspaceId, generation, isSwitching, isMetadataLoading } = scope;
  const enabled = !isSwitching && !isMetadataLoading;
  const isWorkspaceCurrent = useCallback(() => {
    const current = getWorkspaceContext();
    return enabled && current.workspaceId === workspaceId && current.generation === generation &&
      !current.isSwitching && !current.isMetadataLoading;
  }, [enabled, generation, getWorkspaceContext, workspaceId]);
  const isPiWorkspaceCurrent = useCallback(() =>
    dockOpen && workspace?.id === workspaceId && isWorkspaceCurrent(),
    [dockOpen, workspace?.id, workspaceId, isWorkspaceCurrent]);
  const rangePort = useMemo(() => new TauriEditorOpenRangeAdapter(workspace?.rootPath), [workspace?.rootPath]);
  const source = usePiSourceNavigation({ rangePort, isWorkspaceCurrent: isPiWorkspaceCurrent, openFile, navigate });

  return <AgentWorkbench launcher={launcher} sessions={sessions} localModelProfiles={localModelProfiles} workspaceId={workspaceId}
    workspaceAuthorityRevision={workspace?.id === workspaceId ? workspace?.authorityRevision : undefined}
    generation={generation} enabled={enabled} isWorkspaceCurrent={isWorkspaceCurrent} openTerminal={openTerminal}>
    {dockOpen && <PiWorkspaceAgentActivity port={pi} createChangesReview={createDesktopChangesReview}
      workspace={workspace} workspaceGeneration={generation}
      onOpenWorkspaceFile={source.openChangedFile} onOpenRange={source.openRange} />}
  </AgentWorkbench>;
}
