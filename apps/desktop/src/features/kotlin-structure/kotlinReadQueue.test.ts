import { expect, it, vi } from "vitest";
import { readWhileKotlinEditorCurrent } from "./kotlinDraftOverlay";
import { createKotlinReadQueue } from "./kotlinReadQueue";

it("drops running and queued reads from a replaced compiler and runs fresh work in order", async () => {
  const queue = createKotlinReadQueue();
  const oldCompiler = queue.captureCompiler();
  let finish!: (value: string) => void;
  const provider = new Promise<string>(resolve => { finish = resolve; });
  const running = vi.fn(() => provider);
  const scheduled = vi.fn(async () => "old completion");
  const fresh = vi.fn(async () => "new completion");
  const oldResult = queue.run(running);
  const oldScheduled = queue.run(scheduled);
  const oldAssertions = Promise.all([
    expect(oldResult).rejects.toThrow("The Kotlin compiler changed."),
    expect(oldScheduled).rejects.toThrow("no longer current"),
  ]);
  await Promise.resolve();
  expect(running).toHaveBeenCalledOnce();

  queue.compilerChanged();
  expect(oldCompiler()).toBe(false);
  const freshResult = queue.run(fresh);
  expect(fresh).not.toHaveBeenCalled();
  finish("obsolete diagnostics");

  await oldAssertions;
  expect(scheduled).not.toHaveBeenCalled();
  await expect(freshResult).resolves.toBe("new completion");
});

it("checks a queued preview's source authority after the active diagnostics complete", async () => {
  const queue = createKotlinReadQueue();
  let finishDiagnostics!: () => void;
  const diagnostics = queue.run(() => new Promise<void>(resolve => { finishDiagnostics = resolve; }));
  let current = true;
  const preview = vi.fn(async () => "plan");
  const obsolete = queue.run(preview, () => current);
  const refused = expect(obsolete).rejects.toThrow("no longer current");
  await Promise.resolve();
  expect(preview).not.toHaveBeenCalled();

  current = false;
  finishDiagnostics();
  await diagnostics;
  await refused;
  expect(preview).not.toHaveBeenCalled();
  await expect(queue.run(preview, () => true)).resolves.toBe("plan");
});

it("waits for interrupted diagnostics before dispatching an edit and preserves its transaction result", async () => {
  const queue = createKotlinReadQueue();
  let releaseDiagnostics!: () => void;
  const cancelled = vi.fn();
  const scope = new AbortController();
  const diagnostics = queue.runBackground(async signal => {
    signal.addEventListener("abort", cancelled);
    await new Promise<void>(resolve => { releaseDiagnostics = resolve; });
  }, () => true, scope.signal);
  const retired = expect(diagnostics).rejects.toThrow("no longer current");
  await Promise.resolve();
  const mutate = vi.fn(async () => {
    queue.compilerChanged();
    return "transaction";
  });
  const transaction = queue.runMutation(mutate, () => true);
  expect(cancelled).toHaveBeenCalledOnce();
  expect(mutate).not.toHaveBeenCalled();
  scope.abort();
  releaseDiagnostics();
  await expect(transaction).resolves.toBe("transaction");
  await retired;
  expect(mutate).toHaveBeenCalledOnce();
});

it("cancels background diagnostics, waits for cleanup, then retries after foreground reads", async () => {
  const queue = createKotlinReadQueue();
  const events: string[] = [];
  let release!: () => void;
  const cleanup = new Promise<void>(resolve => { release = resolve; });
  let attempts = 0;
  const diagnostics = queue.runBackground(async signal => {
    events.push(`diagnostics ${++attempts}`);
    if (attempts === 1) {
      signal.addEventListener("abort", () => { events.push("cancel"); });
      await cleanup;
    }
    return "diagnostics";
  }, () => true);
  await Promise.resolve();
  const completion = queue.run(async () => { events.push("completion"); });
  const signature = queue.run(async () => { events.push("signature"); });
  expect(events).toEqual(["diagnostics 1", "cancel"]);
  release();
  await Promise.all([completion, signature]);
  await expect(diagnostics).resolves.toBe("diagnostics");
  expect(events).toEqual(["diagnostics 1", "cancel", "completion", "signature", "diagnostics 2"]);
});

it.each(["current", "obsolete"] as const)("yields a %s manual diagnostic check to navigation", async state => {
  const queue = createKotlinReadQueue();
  const scope = new AbortController();
  let release!: () => void;
  let firstSignal!: AbortSignal;
  const task = vi.fn(async (_signal: AbortSignal) => "current diagnostics").mockImplementationOnce(async signal => {
    firstSignal = signal;
    await new Promise<void>(resolve => { release = resolve; });
    return "obsolete diagnostics";
  });
  const diagnostics = queue.runManualDiagnostics(task, () => true, scope.signal);
  const checked = state === "current" ? expect(diagnostics).resolves.toBe("current diagnostics")
    : expect(diagnostics).rejects.toThrow("no longer current");
  await Promise.resolve();
  const typing = vi.fn(async () => "completion");
  const completion = queue.runCursor("typing", typing, () => true, scope.signal);
  expect(firstSignal.aborted).toBe(false);
  const navigate = vi.fn(async () => "definition");
  const definition = queue.run(navigate);
  expect(firstSignal.aborted).toBe(true);
  expect(navigate).not.toHaveBeenCalled();
  if (state === "obsolete") scope.abort();
  const completed = state === "current" ? expect(completion).resolves.toBeNull()
    : expect(completion).rejects.toThrow("no longer current");
  release();
  await expect(definition).resolves.toBe("definition");
  await completed;
  await checked;
  expect(typing).not.toHaveBeenCalled();
  expect(task).toHaveBeenCalledTimes(state === "current" ? 2 : 1);
  if (state === "current") {
    expect(task.mock.calls[1][0]).not.toBe(firstSignal);
    expect(task.mock.invocationCallOrder[1]).toBeGreaterThan(navigate.mock.invocationCallOrder[0]);
  }
});

it("orders automatic analysis, hover, typing assistance and explicit commands without overlapping workers", async () => {
  const queue = createKotlinReadQueue();
  const scope = new AbortController().signal;
  const events: string[] = [];
  let releaseDiagnostics!: () => void;
  let releaseHover!: () => void;
  let releaseTyping!: () => void;
  let hoverStarted!: () => void;
  let typingStarted!: () => void;
  const started = new Promise<void>(resolve => { hoverStarted = resolve; });
  const startedTyping = new Promise<void>(resolve => { typingStarted = resolve; });
  let attempts = 0;
  const diagnostics = queue.runBackground(async signal => {
    events.push(`diagnostics ${++attempts}`);
    if (attempts === 1) {
      signal.addEventListener("abort", () => { events.push("cancel diagnostics"); });
      await new Promise<void>(resolve => { releaseDiagnostics = resolve; });
    }
    return "diagnostics";
  }, () => true);
  await Promise.resolve();
  const hover = queue.runCursor("hover", async signal => {
    events.push("hover");
    signal.addEventListener("abort", () => { events.push("cancel hover"); });
    hoverStarted();
    await new Promise<void>(resolve => { releaseHover = resolve; });
    return "obsolete hover";
  }, () => true, scope);
  expect(events).toEqual(["diagnostics 1", "cancel diagnostics"]);
  releaseDiagnostics();
  await started;
  const queuedHover = vi.fn(async () => "obsolete queued hover");
  const queued = queue.runCursor("hover", queuedHover, () => true, scope);
  const completion = queue.runCursor("typing", async signal => {
    events.push("completion");
    signal.addEventListener("abort", () => { events.push("cancel completion"); });
    typingStarted();
    await new Promise<void>(resolve => { releaseTyping = resolve; });
    return "obsolete completion";
  }, () => true, scope);
  expect(events).toEqual(["diagnostics 1", "cancel diagnostics", "hover", "cancel hover"]);
  releaseHover();
  await expect(hover).resolves.toBeNull();
  await expect(queued).resolves.toBeNull();
  await startedTyping;
  const definition = queue.run(async () => { events.push("definition"); });
  expect(events).toEqual(["diagnostics 1", "cancel diagnostics", "hover", "cancel hover", "completion", "cancel completion"]);
  releaseTyping();
  await expect(completion).resolves.toBeNull();
  await definition;
  await expect(diagnostics).resolves.toBe("diagnostics");
  expect(queuedHover).not.toHaveBeenCalled();
  expect(events).toEqual(["diagnostics 1", "cancel diagnostics", "hover", "cancel hover", "completion",
    "cancel completion", "definition", "diagnostics 2"]);
});

it("does not run queued diagnostics ahead of editing commands or retry an obsolete background read", async () => {
  const queue = createKotlinReadQueue();
  const scope = new AbortController();
  const task = vi.fn(async (_signal: AbortSignal) => "obsolete diagnostics");
  const diagnostics = queue.runBackground(task, () => true, scope.signal);
  const quickFix = queue.run(async () => {
    expect(task).not.toHaveBeenCalled();
    scope.abort();
    return "quick fix";
  });
  await expect(quickFix).resolves.toBe("quick fix");
  await expect(diagnostics).rejects.toThrow("no longer current");
  expect(task).not.toHaveBeenCalled();
});

it("does not cancel active diagnostics for a cursor request that has already been cancelled", async () => {
  const queue = createKotlinReadQueue();
  const scope = new AbortController();
  const interrupted = vi.fn();
  let finish!: () => void;
  const background = vi.fn(async (_signal: AbortSignal) => {}).mockImplementationOnce(async signal => {
    signal.addEventListener("abort", interrupted, { once: true });
    await new Promise<void>(resolve => { finish = resolve; });
  });
  const diagnostics = queue.runBackground(background, () => true);
  await Promise.resolve();
  scope.abort();
  const task = vi.fn(async () => "obsolete completion");
  const cancelled = expect(queue.runCursor("typing", task, () => true, scope.signal))
    .rejects.toThrow("no longer current");
  finish();
  await cancelled;
  await diagnostics;
  expect(task).not.toHaveBeenCalled();
  expect(interrupted).not.toHaveBeenCalled();
  expect(background).toHaveBeenCalledOnce();
});

it.each(["cancelled", "stale source", "current"] as const)(
  "orders a waiting hover against %s typing assistance",
  async state => {
    const queue = createKotlinReadQueue();
    let finish!: () => void;
    const active = queue.run(() => new Promise<void>(resolve => { finish = resolve; }));
    await Promise.resolve();
    const hover = vi.fn(async () => "hover");
    const hovered = queue.runCursor("hover", hover, () => true, new AbortController().signal);
    const scope = new AbortController();
    let sourceIsCurrent = true;
    const typing = vi.fn(async () => "completion");
    const completion = queue.runCursor("typing", typing, () => sourceIsCurrent, scope.signal);
    const outcome = state === "current"
      ? expect(completion).resolves.toBe("completion")
      : expect(completion).rejects.toThrow("no longer current");
    if (state === "cancelled") scope.abort();
    if (state === "stale source") sourceIsCurrent = false;
    finish();
    await active;
    await outcome;
    await expect(hovered).resolves.toBe(state === "current" ? null : "hover");
    expect(typing).toHaveBeenCalledTimes(state === "current" ? 1 : 0);
  },
);

it("cancels signature help when the captured Java buffer changes and waits for native cleanup", async () => {
  const queue = createKotlinReadQueue();
  const scope = new AbortController();
  let javaText = "String";
  const captured = javaText;
  const isCurrent = () => javaText === captured;
  let editorChanged!: () => void;
  const unsubscribe = vi.fn();
  let finish!: (value: string) => void;
  let nativeSignal!: AbortSignal;
  const obsolete = readWhileKotlinEditorCurrent(listener => {
    editorChanged = listener;
    return unsubscribe;
  }, isCurrent, scope.signal, signal => queue.run(() => {
    nativeSignal = signal;
    return new Promise<string>(resolve => { finish = resolve; });
  }, () => !signal.aborted && isCurrent()));
  await Promise.resolve();
  editorChanged();
  expect(nativeSignal.aborted).toBe(false);

  javaText = "CharSequence";
  editorChanged();
  expect(nativeSignal.aborted).toBe(true);
  expect(scope.signal.aborted).toBe(false);
  const freshRead = vi.fn(async () => javaText);
  const fresh = queue.run(freshRead);
  await Promise.resolve();
  expect(freshRead).not.toHaveBeenCalled();

  finish("String");
  await expect(obsolete).resolves.toBeNull();
  expect(unsubscribe).toHaveBeenCalledOnce();
  await expect(fresh).resolves.toBe("CharSequence");
});

it("cancels a superseded draft navigation and keeps its replacement behind native cleanup", async () => {
  const queue = createKotlinReadQueue();
  const first = new AbortController();
  const cancelled = vi.fn();
  let finish!: (value: string) => void;
  const subscribe = () => () => {};
  const previous = readWhileKotlinEditorCurrent(subscribe, () => true, first.signal, signal =>
    queue.run(() => {
      signal.addEventListener("abort", cancelled, { once: true });
      return new Promise<string>(resolve => { finish = resolve; });
    }, () => !signal.aborted));
  await Promise.resolve();

  first.abort();
  const navigate = vi.fn(async () => "current declaration");
  const replacement = queue.run(navigate);
  expect(cancelled).toHaveBeenCalledOnce();
  expect(navigate).not.toHaveBeenCalled();

  finish("superseded declaration");
  await expect(previous).resolves.toBeNull();
  await expect(replacement).resolves.toBe("current declaration");
});
