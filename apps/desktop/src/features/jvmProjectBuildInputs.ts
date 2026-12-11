interface BuildInputTab {
  filePath: string;
  isDirty: boolean;
  isNew?: boolean;
}

interface BuildInputEditors {
  tabs: readonly BuildInputTab[];
  contents: Record<string, string>;
}

export interface SavedBuildInputEditors {
  tabs: readonly BuildInputTab[];
  lastSavedContents: Record<string, string>;
  bufferLifetimes: ReadonlyMap<string, symbol>;
}

export function isJvmProjectBuildInput(path: string, projectPrefix: string): boolean {
  return path.startsWith(projectPrefix) &&
    /(?:^|\/)(?:pom\.xml|gradle\.properties|[^/]+\.gradle(?:\.kts)?|\.mvn\/(?:(?:maven|jvm)\.config|extensions\.xml)|gradle\/libs\.versions\.toml)$/u.test(path);
}

export function jvmProjectBuildInputMatcher(
  projectPath: string,
  context?: { schemaVersion: string; buildEvidence: readonly { path: string }[] } | null,
): (path: string) => boolean {
  const prefix = projectPath && projectPath !== "." ? `${projectPath}/` : "";
  const legacyPaths = context?.schemaVersion === "java-project-context-v1" ||
    context?.schemaVersion === "java-project-context-v2";
  const evidence = new Set(context?.buildEvidence.map(({ path }) => legacyPaths ? prefix + path : path));
  return path => evidence.has(path) || isJvmProjectBuildInput(path, prefix);
}

/** Detect a saved baseline change without treating an initial read or a discarded draft as a save. */
export function changedSavedJvmBuildInput(
  before: SavedBuildInputEditors,
  after: SavedBuildInputEditors,
  isBuildInput: (path: string) => boolean,
): string | undefined {
  if (before.lastSavedContents === after.lastSavedContents) return;
  return before.tabs.find(({ filePath, isNew }) => {
    const lifetime = before.bufferLifetimes.get(filePath);
    const previousContent = before.lastSavedContents[filePath];
    const nextContent = after.lastSavedContents[filePath];
    return nextContent !== undefined && nextContent !== previousContent &&
      (previousContent !== undefined || isNew) &&
      lifetime !== undefined && lifetime === after.bufferLifetimes.get(filePath) &&
      isBuildInput(filePath);
  })?.filePath;
}

export function hasJvmBuildDrafts(tabs: readonly BuildInputTab[], isBuildInput: (path: string) => boolean): boolean {
  return tabs.some(tab => (tab.isDirty || tab.isNew) && isBuildInput(tab.filePath));
}

/** Detect build input edits even when a later save or discard restores a clean tab. */
export function jvmBuildInputsChanged(
  before: BuildInputEditors, after: BuildInputEditors, isBuildInput: (path: string) => boolean,
): boolean {
  if (before.tabs === after.tabs && before.contents === after.contents) return false;
  const inputs = (editor: BuildInputEditors) => editor.tabs.filter(tab => isBuildInput(tab.filePath));
  const previous = inputs(before);
  const current = inputs(after);
  return previous.some(tab => {
    const next = current.find(candidate => candidate.filePath === tab.filePath);
    if (!next) return tab.isDirty || tab.isNew;
    const previousContent = before.contents[tab.filePath];
    return tab.isDirty !== next.isDirty || tab.isNew !== next.isNew ||
      (previousContent !== undefined && previousContent !== after.contents[tab.filePath]);
  }) || current.some(tab => (tab.isDirty || tab.isNew) && !previous.some(candidate => candidate.filePath === tab.filePath));
}
