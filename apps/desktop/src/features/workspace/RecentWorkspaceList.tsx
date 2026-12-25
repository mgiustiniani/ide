import type { WorkspaceInfo } from "@ide/contracts";
import { Button } from "@ide/ui";

export function RecentWorkspaceList({ workspaces, disabled, open }: {
  workspaces: readonly WorkspaceInfo[];
  disabled?: boolean;
  open(workspace: WorkspaceInfo): void;
}) {
  return (
    <ul className="grid gap-2">
      {workspaces.map(workspace => (
        <li key={workspace.id}>
          <Button type="button" variant="secondary" disabled={disabled}
            aria-label={`Open ${workspace.name}, ${workspace.rootPath}`}
            className="w-full justify-start py-2 text-left" onClick={() => open(workspace)}>
            <span className="min-w-0">
              <span className="block font-medium [overflow-wrap:anywhere]">{workspace.name}</span>
              <span className="block text-xs text-[var(--text-secondary)] [overflow-wrap:anywhere]">{workspace.rootPath}</span>
            </span>
          </Button>
        </li>
      ))}
    </ul>
  );
}
