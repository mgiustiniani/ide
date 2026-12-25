import { useId, useState } from "react";
import type { WorkspaceClonePort, WorkspaceFolderPort } from "@ide/web-core/ports";
import { Button, Input, ModalDialog } from "@ide/ui";
import { useRepositoryClone } from "./useRepositoryClone";

export function RepositoryCloneDialog({ port, discard, activate, close }: {
  port: WorkspaceClonePort;
  discard: WorkspaceFolderPort["discard"];
  activate(selection: string): Promise<void>;
  close(): void;
}) {
  const [source, setSource] = useState("");
  const [directory, setDirectory] = useState("");
  const title = useId();
  const description = useId();
  const clone = useRepositoryClone(port, discard, activate, close);
  const dismiss = () => {
    if (!clone.operation) close();
    else if (clone.operation === "clone") void clone.cancel();
  };
  return (
    <ModalDialog labelledBy={title} describedBy={description} initialFocusSelector="input" onDismiss={dismiss}>
      <h2 id={title} className="text-lg font-semibold">Clone Repository</h2>
      <p id={description} className="mt-1 text-sm text-[var(--text-secondary)]">
        Clone a Git repository into a new folder. Use an HTTPS URL, SSH address or absolute local path.
      </p>
      {clone.checkout ? (
        <div className="my-4 grid gap-2">
          <strong>Repository cloned</strong>
          <p className="text-sm [overflow-wrap:anywhere]">{clone.checkout.path}</p>
        </div>
      ) : (
        <form className="my-4 grid gap-3" id={title + "-form"} onSubmit={event => {
          event.preventDefault();
          void clone.clone(source, directory);
        }}>
          <fieldset className="grid gap-3" disabled={Boolean(clone.operation)}>
            <label className="grid gap-1 text-sm">Repository address
              <Input value={source} maxLength={4096} required onChange={event => setSource(event.currentTarget.value)} />
            </label>
            <label className="grid gap-1 text-sm">New folder name
              <Input value={directory} maxLength={255} required onChange={event => setDirectory(event.currentTarget.value)} />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="secondary" onClick={() => void clone.choose()}>Choose Parent Folder…</Button>
              <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{clone.parent?.parentPath}</span>
            </div>
          </fieldset>
        </form>
      )}
      {clone.operation === "clone" && <p role="status" className="mb-3 text-sm">Cloning repository…</p>}
      {clone.operation === "open" && <p role="status" className="mb-3 text-sm">Opening workspace…</p>}
      {clone.error && <p role="alert" className="mb-3 text-sm text-[var(--danger-text)]">{clone.error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={dismiss}
          disabled={clone.operation === "open" || clone.operation === "choose"}>
          {clone.operation === "clone" ? "Cancel Clone" : "Close"}
        </Button>
        {clone.checkout ? <Button type="button" disabled={Boolean(clone.operation)} onClick={() => void clone.open()}>Open Workspace</Button> :
          <Button type="submit" form={title + "-form"}
            disabled={Boolean(clone.operation) || !clone.parent || !source.trim() || !directory.trim()}>Clone</Button>}
      </div>
    </ModalDialog>
  );
}
