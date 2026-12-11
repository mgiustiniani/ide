import { changedSavedJvmBuildInput, jvmBuildInputsChanged, type SavedBuildInputEditors } from "../jvmProjectBuildInputs";

type StyleEditors = SavedBuildInputEditors & { contents: Record<string, string> };

function isEditorConfig(path: string): boolean {
  return path === ".editorconfig" || path.endsWith("/.editorconfig");
}

export function recordKotlinStyleChanges(revisions: Map<string, number>, before: StyleEditors, after: StyleEditors): void {
  if (before.tabs === after.tabs && before.contents === after.contents && before.lastSavedContents === after.lastSavedContents) return;
  const paths = new Set([...before.tabs, ...after.tabs].map(tab => tab.filePath).filter(isEditorConfig));
  for (const path of paths) {
    const matches = (file: string) => file === path;
    if (jvmBuildInputsChanged(before, after, matches) || changedSavedJvmBuildInput(before, after, matches)) {
      revisions.set(path, (revisions.get(path) ?? 0) + 1);
    }
  }
}

export function captureKotlinStyleInputs(
  source: string,
  project: string,
  revisions: ReadonlyMap<string, number>,
  readEditor: () => Pick<StyleEditors, "tabs">,
) {
  const root = project && project !== "." ? `${project}/` : "";
  const paths = new Map<string, number | undefined>();
  const parts = source.split("/");
  parts.pop();
  for (let depth = parts.length; depth >= 0; depth--) {
    const path = [...parts.slice(0, depth), ".editorconfig"].join("/");
    if (!path.startsWith(root)) break;
    paths.set(path, revisions.get(path));
  }
  const dirtyPath = () => readEditor().tabs.find(tab =>
    paths.has(tab.filePath) && (tab.isDirty || tab.isNew))?.filePath;
  return {
    paths: [...paths.keys()],
    dirtyPath,
    isCurrent: () => !dirtyPath() && [...paths].every(([path, revision]) => revisions.get(path) === revision),
  };
}

export function kotlinStyleDraftMessage(path: string): string {
  return `Save or discard changes to ${path} before formatting Kotlin or organizing imports.`;
}
