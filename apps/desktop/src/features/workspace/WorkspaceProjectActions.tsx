import { Button } from "@ide/ui";

export interface WorkspaceProjectActionHandlers {
  openFolder?: () => void;
  newProject?: () => void;
  cloneRepository?: () => void;
}

export function WorkspaceProjectActions({ actions, disabled }: {
  actions: WorkspaceProjectActionHandlers;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {actions.openFolder && <Button type="button" onClick={actions.openFolder} disabled={disabled}>Open Folder…</Button>}
      {actions.newProject && <Button type="button" variant="secondary" onClick={actions.newProject} disabled={disabled}>New Project…</Button>}
      {actions.cloneRepository && <Button type="button" variant="secondary" onClick={actions.cloneRepository} disabled={disabled}>Clone Repository…</Button>}
    </div>
  );
}
