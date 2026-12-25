import { Button } from "../ui/Button";
import { WelcomeCreateFile } from "./WelcomeCreateFile";

export interface WelcomePageProps {
  /** Called with a validated basename. The application owns file creation. */
  onCreateNewFile?: (name: string) => void | Promise<void>;
  createFileTargetLabel?: string;
  onGoToFile?: () => void;
  onOpenFolder?: () => void;
  onOpenRecentWorkspaces?: () => void;
  onOpenRecent?: () => void;
  recentFiles?: { name: string; path: string }[];
  onRecentFileClick?: (path: string) => void;
}

export function WelcomePage({
  onCreateNewFile,
  createFileTargetLabel,
  onGoToFile,
  onOpenFolder,
  onOpenRecentWorkspaces,
  onOpenRecent,
  recentFiles,
  onRecentFileClick,
}: WelcomePageProps): JSX.Element {
  return (
    <section className="welcome-page" data-testid="welcome-page" aria-labelledby="empty-editor-title">
      <div className="welcome-page-content">
        <h2 id="empty-editor-title">No document open</h2>
        <p>Select a file from the explorer to begin editing.</p>
        {(onGoToFile || onOpenFolder || onOpenRecentWorkspaces || onOpenRecent) && (
          <div className="welcome-actions">
            {onGoToFile && <Button type="button" onClick={onGoToFile}>Go to File</Button>}
            {onOpenFolder && (
              <Button type="button" variant="secondary" onClick={onOpenFolder}>Open Folder…</Button>
            )}
            {onOpenRecentWorkspaces && (
              <Button type="button" variant="secondary" onClick={onOpenRecentWorkspaces}>Recent Workspaces</Button>
            )}
            {onOpenRecent && <Button type="button" variant="secondary" onClick={onOpenRecent}>Browse…</Button>}
          </div>
        )}
        {onCreateNewFile && (
          <WelcomeCreateFile create={onCreateNewFile} targetLabel={createFileTargetLabel} />
        )}
        {onRecentFileClick && Boolean(recentFiles?.length) && (
          <div className="welcome-recent">
            <h3>Open Recent</h3>
            <ul>
              {recentFiles?.map((file) => (
                <li key={file.path}>
                  <Button type="button" variant="ghost" onClick={() => onRecentFileClick(file.path)}>
                    <span>{file.name}</span> <small>{file.path}</small>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
