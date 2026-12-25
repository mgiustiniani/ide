import { useLayoutEffect, useRef, useState } from "react";
import { JAVA_CLEANUP_MAX_FILES } from "@ide/contracts";
import { JavaCleanupFileSearch, type JavaCleanupFileSearchPort } from "./JavaCleanupFileSearch";
import type { JavaCleanupAction, RefactorKitChangeIntent, RefactoringTarget } from "@ide/contracts";

type SearchSession = { index?: number; generation: number; project: string; trigger: HTMLButtonElement };

function fillCleanupRows(actions: JavaCleanupAction[], paths: string[]): JavaCleanupAction[] {
  const remaining = [...paths];
  const rows = actions.map((action) => {
    if (action.path) return action;
    const path = remaining.shift();
    return path === undefined ? action : { ...action, path };
  });
  return [...rows, ...remaining.map((path): JavaCleanupAction => ({ operation: "organize-imports", path }))];
}

/** Explicit saved-file selection. RefactorKit owns cleanup analysis and edits. */
export function JavaBatchCleanupFields({ target, intent, disabled, onChange, onTarget, searchFiles, workspaceGeneration = 0, projectPath = "" }: {
  searchFiles?: JavaCleanupFileSearchPort;
  workspaceGeneration?: number;
  projectPath?: string;
  target: RefactoringTarget;
  intent: RefactorKitChangeIntent | undefined;
  disabled: boolean;
  onChange(intent: RefactorKitChangeIntent): void;
  onTarget(target: RefactoringTarget): void;
}) {
  const [searchSession, setSearchSession] = useState<SearchSession>();
  const firstPathInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { setSearchSession(undefined); }, [workspaceGeneration, projectPath, disabled]);
  const closeSearch = (focus?: HTMLElement | null) => {
    (focus ?? searchSession?.trigger)?.focus();
    setSearchSession(undefined);
  };
  const openSearch = (trigger: HTMLButtonElement, index?: number) => {
    setSearchSession({ index, generation: workspaceGeneration, project: projectPath, trigger });
  };
  const actions: JavaCleanupAction[] = intent?.operation === "batch-cleanup" ? intent.actions : [
    { operation: "organize-imports", path: target.path },
    { operation: "organize-imports", path: "" },
  ];
  const change = (next: JavaCleanupAction[]) => {
    setSearchSession(undefined);
    if (next[0].path !== target.path)
      onTarget({ kind: "file", path: next[0].path, identity: next[0].path });
    onChange({ operation: "batch-cleanup", actions: next });
  };
  const availableSlots = JAVA_CLEANUP_MAX_FILES - actions.filter((action) => action.path).length;
  const addSelectedPaths = (paths: string[]) => {
    if (paths.length === 0 || paths.length > availableSlots || new Set(paths).size !== paths.length ||
        paths.some((path) => actions.some((action) => action.path === path))) return;
    change(fillCleanupRows(actions, paths));
    closeSearch(paths.length === availableSlots ? firstPathInput.current : undefined);
  };
  return (
    <fieldset disabled={disabled} className="col-span-2 space-y-2" aria-label="Java cleanup files">
      <legend className="font-medium">Java cleanup files</legend>
      <p className="text-xs text-[var(--text-secondary)]">Select 2–{JAVA_CLEANUP_MAX_FILES} distinct saved Java files in the synchronized project. Choose one action per file and review the batch before applying it.</p>
      {actions.map((action, index) => (
        <div key={index} className="flex gap-2">
          <input disabled={disabled} aria-label={`Cleanup file ${index + 1}`} value={action.path} placeholder="Workspace-relative Java source path"
            ref={index === 0 ? firstPathInput : undefined}
            className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-background)] px-2 py-1 text-[var(--text-primary)] disabled:text-[var(--text-muted)]"
            onChange={(event) => change(actions.map((item, row) => row === index ? { ...item, path: event.target.value } : item))} />
          {searchFiles ? <button type="button" disabled={disabled} aria-label={`Find cleanup file ${index + 1}`}
            onClick={(event) => openSearch(event.currentTarget, index)}>Find file</button> : null}
          <select disabled={disabled} aria-label={`Cleanup action ${index + 1}`} value={action.operation}
            className="rounded border border-[var(--border-default)] bg-[var(--surface-background)] px-2 py-1 text-[var(--text-primary)] disabled:text-[var(--text-muted)]"
            onChange={(event) => change(actions.map((item, row) => row === index ? { ...item, operation: event.target.value as JavaCleanupAction["operation"] } : item))}>
            <option value="organize-imports">Organize imports</option>
            <option value="format-file">Format file</option>
          </select>
          <button type="button" disabled={disabled || actions.length <= 2} aria-label={`Remove cleanup file ${index + 1}`}
            onClick={() => change(actions.filter((_, row) => row !== index))}>Remove</button>
        </div>
      ))}
      {!disabled && searchFiles && searchSession && searchSession.generation === workspaceGeneration && searchSession.project === projectPath ? (
        <JavaCleanupFileSearch key={`${workspaceGeneration}:${projectPath}:${searchSession.index}`} search={searchFiles}
          generation={workspaceGeneration} projectPath={projectPath}
          selectedPaths={actions.filter((_, row) => row !== searchSession.index).map((action) => action.path)}
          onClose={() => closeSearch()}
          selection={searchSession.index === undefined ? { kind: "multiple", availableSlots, choose: addSelectedPaths }
            : { kind: "single", choose: (path) => {
              change(actions.map((action, row) => row === searchSession.index ? { ...action, path } : action));
              closeSearch();
            } }} />
      ) : null}
      <div className="flex flex-wrap gap-3">
        {searchFiles && <button type="button" disabled={disabled || availableSlots === 0}
          onClick={(event) => openSearch(event.currentTarget)}>Find cleanup files</button>}
        <button type="button" disabled={disabled || actions.length >= JAVA_CLEANUP_MAX_FILES}
          onClick={() => change([...actions, { operation: "organize-imports", path: "" }])}>Add cleanup file</button>
      </div>
    </fieldset>
  );
}
