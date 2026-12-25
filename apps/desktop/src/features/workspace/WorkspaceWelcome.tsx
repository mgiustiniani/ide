import type { WorkspaceInfo } from "@ide/contracts";
import { Button, WelcomeCreateFile } from "@ide/ui";
import { useId } from "react";
import { RecentWorkspaceList } from "./RecentWorkspaceList";
import { WorkspaceProjectActions, type WorkspaceProjectActionHandlers } from "./WorkspaceProjectActions";

interface Props {
  workspace: WorkspaceInfo | null;
  recent: readonly WorkspaceInfo[];
  transitioning: boolean;
  choosingFolder: boolean;
  actions: WorkspaceProjectActionHandlers;
  openRecent?: (id: string) => void;
  showRecent?: () => void;
  goToFile?: () => void;
  createFile?: (name: string) => Promise<void>;
  fileLocation: string;
}

export function WorkspaceWelcome(props: Props) {
  const title = useId();
  const active = useId();
  const library = useId();
  const unavailable = props.transitioning || props.choosingFolder;
  const openRecent = props.openRecent;
  return (
    <section className="welcome-page" data-testid="welcome-page" aria-labelledby={title}>
      <div className="mx-auto grid max-w-4xl gap-5">
        <h2 id={title}>Workspace</h2>
        <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr))]">
          <section aria-labelledby={active} className="grid content-start gap-3 rounded-lg border border-[var(--border-default)] bg-[var(--surface-panel)] p-4">
            <h3 id={active} className="text-sm font-semibold">Current workspace</h3>
            {props.workspace && (
              <strong className="min-w-0 text-base [overflow-wrap:anywhere]" title={props.workspace.rootPath}>
                {props.workspace.name}
              </strong>
            )}
            {props.goToFile && <div><Button onClick={props.goToFile} disabled={unavailable}>Go to File</Button></div>}
            {props.createFile && (
              <fieldset disabled={unavailable} className="min-w-0">
                <WelcomeCreateFile create={props.createFile} targetLabel={props.fileLocation} />
              </fieldset>
            )}
          </section>
          <section aria-labelledby={library} className="grid content-start gap-3 rounded-lg border border-[var(--border-default)] bg-[var(--surface-panel)] p-4">
            <h3 id={library} className="text-sm font-semibold">Open or create a project</h3>
            <WorkspaceProjectActions actions={props.actions} disabled={unavailable} />
            {props.choosingFolder && <p role="status">Choosing a folder…</p>}
            {props.transitioning && <p role="status">Opening workspace…</p>}
            {openRecent && props.recent.length > 0 && (
              <RecentWorkspaceList workspaces={props.recent.slice(0, 3)} disabled={unavailable}
                open={workspace => openRecent(workspace.id)} />
            )}
            {props.showRecent && <div><Button variant="ghost" onClick={props.showRecent} disabled={unavailable}>Recent Workspaces</Button></div>}
          </section>
        </div>
      </div>
    </section>
  );
}
