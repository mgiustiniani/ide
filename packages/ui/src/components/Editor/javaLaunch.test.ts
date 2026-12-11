import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import { expect, it, vi } from "vitest";
import { registerJavaLaunch } from "./javaLaunch";
import type { JavaEditorLaunch } from "./Editor";
function setup(languageId: "java" | "kotlin" = "java", testAtCursor?: JavaEditorLaunch["testAtCursor"], available = true) {
  const filePath = languageId === "java" ? "src/Runner.java" : "src/Launcher.kt";
  let version = 3,
    disposed = false;
  let cursor: { lineNumber: number; column: number } | null = { lineNumber: 7, column: 12 };
  const actions = new Map<string, Monaco.editor.IActionDescriptor>();
  const model = {
    getVersionId: () => version,
    getValue: () => "class Secondary {}",
    isDisposed: () => disposed,
  } as unknown as Monaco.editor.ITextModel;
  let currentModel: Monaco.editor.ITextModel | null = model;
  const remove = vi.fn();
  const modelChanges = new Set<() => void>();
  const cursorChanges = new Set<(event: { position: NonNullable<typeof cursor> }) => void>();
  const subscribe = <T>(listeners: Set<T>, listener: T) => {
    listeners.add(listener);
    return { dispose: () => { listeners.delete(listener); } };
  };
  const editor = {
    getModel: () => currentModel,
    getPosition: () => cursor,
    getRawOptions: () => ({}),
    onDidChangeModel: (listener: () => void) => subscribe(modelChanges, listener),
    onDidChangeCursorPosition: (listener: (event: { position: NonNullable<typeof cursor> }) => void) =>
      subscribe(cursorChanges, listener),
    getAction: (id: string) => {
      const action = actions.get(id);
      return action ? { isSupported: () => true, run: () => action.run(editor) } : null;
    },
    addAction: (a: Monaco.editor.IActionDescriptor) => {
      actions.set(a.id, a);
      return { dispose: remove };
    },
  } as unknown as Monaco.editor.IStandaloneCodeEditor;
  let launch: JavaEditorLaunch | undefined = {
    context: { workspaceId: "one", generation: 1 },
    available,
    run: vi.fn(async () => {}),
    testAtCursor,
  };
  const onStatus = vi.fn();
  const onCommandsChange = vi.fn<NonNullable<Parameters<typeof registerJavaLaunch>[0]["onCommandsChange"]>>();
  const registration = registerJavaLaunch({
    editor,
    model,
    filePath,
    languageId,
    launch,
    getCurrentLaunch: () => launch,
    onStatus,
    onCommandsChange,
  });
  return {
    testAction: (operation: "run" | "debug" | "coverage") => actions.get(`ide.${languageId}.${operation}-test-from-cursor`),
    invoke: (operation = "run", mode = "file") =>
      actions.get(`ide.${languageId}.${operation}-main-from-${mode}`)!.run(editor),
    getAction: (operation = "run", mode = "file") =>
      actions.get(`ide.${languageId}.${operation}-main-from-${mode}`)!,
    getLaunch: () => launch!,
    setLaunch: (l: JavaEditorLaunch | undefined) => {
      launch = l;
    },
    edit: () => {
      version++;
    },
    disposeModel: () => {
      disposed = true;
    },
    replaceModel: () => {
      currentModel = null;
      modelChanges.forEach(listener => listener());
    },
    restoreModel: () => {
      currentModel = model;
      modelChanges.forEach(listener => listener());
    },
    moveCursor: (value: typeof cursor) => {
      cursor = value;
      if (value) cursorChanges.forEach(listener => listener({ position: value }));
    },
    observerCount: () => modelChanges.size + cursorChanges.size,
    registration,
    onStatus,
    onCommandsChange,
    remove,
  };
}
it("registers a Java-only file action and sends an immutable source identity", async () => {
  const h = setup();
  expect(h.getAction()).toMatchObject({
    id: "ide.java.run-main-from-file",
    label: "Run main from this file…",
    precondition: "editorLangId == java && !editorReadonly",
  });
  await h.invoke();
  expect(h.getLaunch().run).toHaveBeenCalledWith(
    { path: "src/Runner.java", text: "class Secondary {}", version: 3 },
    expect.any(Function),
    "run",
  );
});
it("uses the current application callback after a harmless React rerender", async () => {
  const h = setup(),
    previous = h.getLaunch();
  const next = { ...previous, run: vi.fn(async () => {}) };
  h.setLaunch(next);
  await h.invoke();
  expect(previous.run).not.toHaveBeenCalled();
  expect(next.run).toHaveBeenCalledOnce();
});
it.each(["workspace", "generation", "unavailable", "missing", "model", "disposed"])(
  "does not launch with a stale %s",
  async (change) => {
    const h = setup();
    const launch = h.getLaunch();
    if (change === "workspace")
      h.setLaunch({ ...launch, context: { ...launch.context, workspaceId: "two" } });
    if (change === "generation")
      h.setLaunch({ ...launch, context: { ...launch.context, generation: 2 } });
    if (change === "unavailable") h.setLaunch({ ...launch, available: false });
    if (change === "missing") h.setLaunch(undefined);
    if (change === "model") h.replaceModel();
    if (change === "disposed") h.disposeModel();
    await h.invoke();
    expect(launch.run).not.toHaveBeenCalled();
    expect(h.onStatus).toHaveBeenCalledWith(expect.stringMatching(/stale/));
  },
);
it("revokes a captured source frame when its text version changes", async () => {
  const h = setup();
  await h.invoke();
  const verify = vi.mocked(h.getLaunch().run).mock.calls[0][1];
  expect(verify()).toBe(true);
  h.edit();
  expect(verify()).toBe(false);
});
it("disposes its action and revokes an already captured frame", async () => {
  const h = setup();
  await h.invoke();
  const launch = h.getLaunch();
  const verify = vi.mocked(launch.run).mock.calls[0][1];
  h.registration.dispose();
  expect(h.remove).toHaveBeenCalledTimes(4);
  expect(verify()).toBe(false);
  await h.invoke();
  expect(launch.run).toHaveBeenCalledOnce();
});

it("registers Debug separately and preserves its execution intent", async () => {
  const h = setup();
  expect(h.getAction("debug")).toMatchObject({
    id: "ide.java.debug-main-from-file",
    label: "Debug main from this file…",
  });
  await h.invoke("debug");
  expect(h.getLaunch().run).toHaveBeenCalledWith(
    { path: "src/Runner.java", text: "class Secondary {}", version: 3 },
    expect.any(Function),
    "debug",
  );
});

it.each(["run", "debug"])("passes an exact UTF-16 position for %s at cursor", async (operation) => {
  const h = setup();
  await h.invoke(operation, "cursor");
  expect(h.getLaunch().run).toHaveBeenCalledWith(
    {
      path: "src/Runner.java",
      text: "class Secondary {}",
      version: 3,
      position: { line: 6, character: 11 },
    },
    expect.any(Function),
    operation,
  );
  const current = vi.mocked(h.getLaunch().run).mock.calls[0][1];
  expect(current()).toBe(true);
  h.moveCursor({ lineNumber: 8, column: 1 });
  expect(current()).toBe(false);
});
it("does not create a cursor request when the editor has no position", async () => {
  const h = setup();
  h.moveCursor(null);
  await h.invoke("run", "cursor");
  expect(h.getLaunch().run).not.toHaveBeenCalled();
});

it("registers Kotlin source actions with the exact editor path and cursor", async () => {
  const h = setup("kotlin");
  expect(h.getAction("debug", "cursor")).toMatchObject({
    id: "ide.kotlin.debug-main-from-cursor",
    precondition: "editorLangId == kotlin && !editorReadonly",
  });
  await h.invoke("debug", "cursor");
  expect(h.getLaunch().run).toHaveBeenCalledWith(
    expect.objectContaining({ path: "src/Launcher.kt", position: { line: 6, character: 11 } }),
    expect.any(Function),
    "debug",
    expect.any(Function),
  );
});

it.each(["file", "cursor"])("keeps a selected Kotlin main from %s under observation during preparation", async mode => {
  const h = setup("kotlin");
  await h.invoke("debug", mode);
  const [, discoveryIsCurrent, , withSelection] = vi.mocked(h.getLaunch().run).mock.calls[0];
  await withSelection!(async isCurrent => {
    h.setLaunch(undefined);
    h.registration.dispose();
    expect(discoveryIsCurrent()).toBe(false);
    expect(isCurrent()).toBe(true);
    h.moveCursor({ lineNumber: 8, column: 1 });
    h.moveCursor({ lineNumber: 7, column: 12 });
    expect(isCurrent()).toBe(mode === "file");
    h.replaceModel();
    h.restoreModel();
    expect(isCurrent()).toBe(false);
  });
  expect(h.observerCount()).toBe(0);
});

it("retires a Kotlin main selection after moving the caret away and back", async () => {
  const h = setup("kotlin");
  await h.invoke("run", "cursor");
  const current = vi.mocked(h.getLaunch().run).mock.calls[0][1];
  h.moveCursor({ lineNumber: 7, column: 12 });
  expect(current()).toBe(true);
  h.moveCursor({ lineNumber: 8, column: 1 });
  h.moveCursor({ lineNumber: 7, column: 12 });
  expect(current()).toBe(false);
  h.registration.dispose();
  expect(h.observerCount()).toBe(0);
});

it("keeps a Kotlin file launch across caret movement but retires it after leaving the model", async () => {
  const h = setup("kotlin");
  await h.invoke();
  const current = vi.mocked(h.getLaunch().run).mock.calls[0][1];
  h.moveCursor({ lineNumber: 8, column: 1 });
  expect(current()).toBe(true);
  h.replaceModel();
  h.restoreModel();
  expect(current()).toBe(false);
  h.registration.dispose();
});

it.each(["model", "caret"] as const)("retires a Kotlin test after temporary %s changes during preparation", async change => {
  let finish!: () => void;
  const run = vi.fn<NonNullable<JavaEditorLaunch["testAtCursor"]>["run"]>(() =>
    new Promise(resolve => { finish = resolve; }));
  const h = setup("kotlin", { run, debugAvailable: true });
  const pending = h.testAction("run")!.run({} as Monaco.editor.ICodeEditor);
  const current = run.mock.calls[0][1];
  h.setLaunch(undefined);
  h.registration.dispose();
  try {
    expect(current()).toBe(true);
    if (change === "model") {
      h.replaceModel();
      h.restoreModel();
    } else {
      h.moveCursor({ lineNumber: 8, column: 1 });
      h.moveCursor({ lineNumber: 7, column: 12 });
    }
    expect(current()).toBe(false);
  } finally {
    finish();
    await pending;
  }
  expect(h.observerCount()).toBe(0);
});

it("routes a Kotlin test launch to its own cursor callback and revokes moved selections", async () => {
  const run = vi.fn<NonNullable<JavaEditorLaunch["testAtCursor"]>["run"]>(async () => {});
  const h = setup("kotlin", { run, debugAvailable: true });
  const action = h.testAction("debug");
  expect(action?.label).toBe("Debug test at cursor…");
  await action?.run({} as Monaco.editor.ICodeEditor);
  expect(h.getLaunch().run).not.toHaveBeenCalled();
  expect(run).toHaveBeenCalledWith(
    { path: "src/Launcher.kt", text: "class Secondary {}", version: 3, position: { line: 6, character: 11 } },
    expect.any(Function),
    "debug",
  );
  const current = run.mock.calls[0][1];
  expect(current()).toBe(true);
  h.setLaunch(undefined);
  h.registration.dispose();
  expect(current()).toBe(true);
  h.moveCursor({ lineNumber: 7, column: 13 });
  expect(current()).toBe(false);
});

it("offers test actions only for the available Kotlin operations", () => {
  const testAtCursor = { run: vi.fn(async () => {}), debugAvailable: false };
  expect(setup("java", testAtCursor).testAction("run")).toBeUndefined();
  expect(setup("kotlin").testAction("run")).toBeUndefined();
  const kotlin = setup("kotlin", testAtCursor);
  expect(kotlin.testAction("run")?.label).toBe("Run test at cursor…");
  expect(kotlin.testAction("debug")).toBeUndefined();
  expect(kotlin.testAction("coverage")).toBeUndefined();
});

it("publishes only the supported Kotlin launch commands and runs the same editor action", async () => {
  const run = vi.fn(async () => {});
  const h = setup("kotlin", { run, debugAvailable: true, coverageAvailable: false }, false);
  const [path, commands] = h.onCommandsChange.mock.calls[0];
  expect(path).toBe("src/Launcher.kt");
  expect(commands.map(({ label }) => label)).toEqual([
    "Run Kotlin test at cursor…", "Debug Kotlin test at cursor…",
  ]);
  expect(setup("java").onCommandsChange.mock.calls[0][1]).toEqual([]);
  await commands[1].run();
  expect(run).toHaveBeenCalledWith(
    expect.objectContaining({ path, position: { line: 6, character: 11 } }),
    expect.any(Function),
    "debug",
  );
  h.replaceModel();
  await commands[1].run();
  expect(run).toHaveBeenCalledOnce();
  h.registration.dispose();
  expect(h.onCommandsChange).toHaveBeenLastCalledWith(path, []);

  const main = setup("kotlin");
  const discover = main.onCommandsChange.mock.calls[0][1].find(command => command.label === "Run Kotlin main from this file…");
  expect(discover).toBeDefined();
  await discover?.run();
  expect(main.getLaunch().run).toHaveBeenCalledOnce();
});

it("routes test coverage to the Kotlin cursor and rechecks its availability", async () => {
  const run = vi.fn(async () => {});
  const test = { run, debugAvailable: false, coverageAvailable: true };
  const h = setup("kotlin", test);
  const action = h.testAction("coverage")!;
  expect(action.label).toBe("Run test with coverage at cursor…");
  await action.run({} as Monaco.editor.ICodeEditor);
  expect(run).toHaveBeenCalledWith(
    expect.objectContaining({ path: "src/Launcher.kt", position: { line: 6, character: 11 } }),
    expect.any(Function),
    "coverage",
  );
  h.setLaunch({ ...h.getLaunch(), testAtCursor: { ...test, coverageAvailable: false } });
  await action.run({} as Monaco.editor.ICodeEditor);
  expect(run).toHaveBeenCalledTimes(1);
});
