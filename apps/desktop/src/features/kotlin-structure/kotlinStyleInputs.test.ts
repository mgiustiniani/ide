import { expect, it } from "vitest";
import { readWhileKotlinEditorCurrent } from "./kotlinDraftOverlay";
import { captureKotlinStyleInputs, recordKotlinStyleChanges } from "./kotlinStyleInputs";

type Editors = Parameters<typeof recordKotlinStyleChanges>[1];
const lifetime = Symbol("style");

function editors(path?: string, config = { text: "indent_size = 4", saved: "indent_size = 4", isDirty: false }): Editors {
  const { text, saved, isDirty } = config;
  return {
    tabs: path ? [{ filePath: path, isDirty }] : [],
    contents: path ? { [path]: text } : {},
    lastSavedContents: path ? { [path]: saved } : {},
    bufferLifetimes: new Map(path ? [[path, lifetime]] : []),
  };
}

it("blocks an unsaved style only under the source's project and along its ancestor chain", () => {
  const draft = { text: "indent_size = 8", saved: "indent_size = 4", isDirty: true };
  const revisions = new Map<string, number>();
  const source = "project/app/src/main/kotlin/Foo.kt";
  for (const style of [".editorconfig", "project/library/.editorconfig", "project/app/src/test/.editorconfig"]) {
    const capture = captureKotlinStyleInputs(source, "project", revisions, () => editors(style, draft));
    expect(capture.dirtyPath()).toBeUndefined();
    expect(capture.isCurrent()).toBe(true);
  }
  const moduleStyle = "project/app/.editorconfig";
  const capture = captureKotlinStyleInputs(source, "project", revisions, () => editors(moduleStyle, draft));
  expect(capture.dirtyPath()).toBe(moduleStyle);
  expect(capture.isCurrent()).toBe(false);
  const script = captureKotlinStyleInputs("project/app/build.gradle.kts", ".", revisions, () => editors(".editorconfig", draft));
  expect(script.dirtyPath()).toBe(".editorconfig");
});

it("keeps a style capture stale after the changed style is saved and its tab is closed", () => {
  const path = "project/app/.editorconfig";
  const source = "project/app/src/Foo.kt";
  let state = editors();
  const revisions = new Map<string, number>();
  const setEditor = (next: Editors) => {
    recordKotlinStyleChanges(revisions, state, next);
    state = next;
  };
  const capture = () => captureKotlinStyleInputs(source, "project", revisions, () => state);
  const previous = capture();
  setEditor(editors(path));
  expect(previous.isCurrent()).toBe(true);
  setEditor(editors(path, { text: "indent_size = 8", saved: "indent_size = 4", isDirty: true }));
  expect(previous.dirtyPath()).toBe(path);
  setEditor(editors(path, { text: "indent_size = 8", saved: "indent_size = 8", isDirty: false }));
  setEditor(editors());
  expect(previous.dirtyPath()).toBeUndefined();
  expect(previous.isCurrent()).toBe(false);
  expect(capture().isCurrent()).toBe(true);
});

it("cancels formatting when a previously unopened ancestor style is created", async () => {
  let state = editors();
  const revisions = new Map<string, number>();
  const capture = captureKotlinStyleInputs("app/src/Foo.kt", ".", revisions, () => state);
  let checkEditor!: () => void;
  let finish!: () => void;
  const result = readWhileKotlinEditorCurrent(listener => {
    checkEditor = listener;
    return () => {};
  }, capture.isCurrent, new AbortController().signal, signal => new Promise(resolve => {
    finish = () => {
      expect(signal.aborted).toBe(true);
      resolve("obsolete");
    };
  }));
  const path = "app/.editorconfig";
  const next = editors(path);
  next.tabs = [{ filePath: path, isDirty: false, isNew: true }];
  recordKotlinStyleChanges(revisions, state, next);
  state = next;
  checkEditor();
  expect(capture.dirtyPath()).toBe(path);
  finish();
  await expect(result).resolves.toBeNull();
});
