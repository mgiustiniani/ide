import type { WorkspaceInfo } from "@ide/contracts";
import { Button, ModalDialog } from "@ide/ui";
import { useId, useRef, useState } from "react";
import { RecentWorkspaceList } from "./RecentWorkspaceList";
import { WorkspaceProjectActions, type WorkspaceProjectActionHandlers } from "./WorkspaceProjectActions";

interface RecentWorkspacesDialogProps {
  workspaces: readonly WorkspaceInfo[];
  workspaceName?: string;
  actions?: WorkspaceProjectActionHandlers;
  onSwitch: (workspaceId: string) => Promise<void>;
  onClose: () => void;
}

export function RecentWorkspacesDialog({
  workspaces, workspaceName, actions, onSwitch, onClose,
}: RecentWorkspacesDialogProps) {
  const title = useId();
  const description = useId();
  const switching = useRef(false);
  const [pending, setPending] = useState<WorkspaceInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function select(workspace: WorkspaceInfo) {
    if (switching.current) return;
    switching.current = true;
    setPending(workspace);
    setError(null);
    try {
      await onSwitch(workspace.id);
      onClose();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : reason;
      setError(typeof message === "string" && message.trim() ? message : "Unable to open the selected workspace.");
    } finally {
      switching.current = false;
      setPending(null);
    }
  }

  const dismiss = () => {
    if (!switching.current) onClose();
  };

  return (
    <ModalDialog labelledBy={title} describedBy={description} initialFocusSelector="button:enabled" onDismiss={dismiss}>
      <h2 id={title} className="text-lg font-semibold">{actions ? "Workspaces" : "Recent Workspaces"}</h2>
      <p id={description} className="mt-1 text-sm text-[var(--text-secondary)]">
        {actions && workspaceName ? `Current workspace: ${workspaceName}` : "Choose a previously opened workspace."}
      </p>
      {actions && <div className="mt-4"><WorkspaceProjectActions actions={actions} disabled={pending !== null} /></div>}
      {workspaces.length > 0 && <div className="my-4">
        {actions && <h3 className="mb-2 text-sm font-semibold">Recently opened</h3>}
        <RecentWorkspaceList workspaces={workspaces} disabled={pending !== null} open={workspace => void select(workspace)} />
      </div>}
      {pending && <p role="status" className="mb-3 text-sm">Opening {pending.name}…</p>}
      {error && <p role="alert" className="mb-3 text-sm text-[var(--danger-text)]">{error}</p>}
      <div className="mt-4 flex justify-end">
        <Button type="button" variant="secondary" disabled={pending !== null} onClick={dismiss}>
          Cancel
        </Button>
      </div>
    </ModalDialog>
  );
}
