// ---------------------------------------------------------------------------
// @ide/web-core – WorkspacePort
// ---------------------------------------------------------------------------
// Port interface for workspace metadata and user workspace registry access.
// Concrete adapters implement this interface.

import type { WorkspaceInfo, WorkspaceRegistry } from "@ide/contracts";

export interface WorkspaceFolderPort {
  /** Show the platform folder chooser and return an opaque, temporary selection. */
  choose(): Promise<string | null>;

  /** Activate the folder chosen by that exact chooser invocation. */
  activate(selectionId: string): Promise<WorkspaceInfo>;

  /** Retire an unconsumed selection without opening the folder. */
  discard(selectionId: string): Promise<void>;
}

export interface WorkspaceCloneParent {
  selectionId: string;
  parentPath: string;
}

export interface ClonedWorkspace {
  selectionId: string;
  path: string;
}

export interface WorkspaceClonePort {
  available(): Promise<boolean>;
  chooseParent(): Promise<WorkspaceCloneParent | null>;
  clone(selectionId: string, source: string, directoryName: string): Promise<ClonedWorkspace>;
  cancel(selectionId: string): Promise<void>;
}

export interface WorkspacePort {
  /** Present on hosts that can select and authorize a local folder. */
  folders?: WorkspaceFolderPort;
  repositoryClone?: WorkspaceClonePort;

  /** Ensure the current workspace has a `.ide` marker and is registered for the user. */
  ensureCurrentWorkspace(): Promise<WorkspaceInfo>;

  /** Return the user-level workspace registry known to the adapter. */
  listWorkspaces(): Promise<WorkspaceRegistry>;

  /** Switch the active workspace by registered workspace ID. */
  switchWorkspace(workspaceId: string): Promise<WorkspaceInfo>;
}
