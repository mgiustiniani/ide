import type { ApplyRefactorKitPlanResult } from "@ide/contracts";

export interface RefactorKitImportFileTree {
  refreshDirectory(path: string, isCurrent: () => boolean): Promise<void>;
  loadRoot(isCurrent: () => boolean): Promise<void>;
}

/** Reconcile the tree after a provider transaction without crossing workspace activations. */
export async function refreshImportedFiles(
  fileTree: RefactorKitImportFileTree,
  files: ApplyRefactorKitPlanResult["changedFiles"],
  isCurrent: () => boolean,
): Promise<void> {
  const parents = new Set<string>();
  let requiresRoot = false;
  for (const file of files) {
    for (const path of [file.path, file.previousPath]) {
      if (!path) continue;
      const separator = path.lastIndexOf("/");
      if (separator <= 0) requiresRoot = true;
      else parents.add(path.slice(0, separator));
    }
  }
  try {
    await Promise.all([...parents].map(path =>
      isCurrent() ? fileTree.refreshDirectory(path, isCurrent) : Promise.resolve()));
    if (requiresRoot && isCurrent()) await fileTree.loadRoot(isCurrent);
  } catch {
    if (isCurrent()) await fileTree.loadRoot(isCurrent).catch(() => undefined);
  }
}
