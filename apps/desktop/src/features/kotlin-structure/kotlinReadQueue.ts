const priority = { background: 0, hover: 1, typing: 2, manualDiagnostics: 3, explicit: 4 } as const;
type ReadPriority = typeof priority[keyof typeof priority];

/** Serialize operations that share RefactorKit's Kotlin analysis session. */
export function createKotlinReadQueue() {
  let compilerRevision = 0;
  let tail = Promise.resolve();
  const pending = new Set<{ level: ReadPriority; isCurrent: () => boolean }>();
  let interruptible: { cancellation: AbortController; priority: ReadPriority } | undefined;
  const deferred = Symbol();

  const captureCompiler = () => {
    const revision = compilerRevision;
    return () => revision === compilerRevision;
  };

  function higherPriorityPending(level: ReadPriority) {
    for (const waiting of pending) {
      if (waiting.level > level && waiting.isCurrent()) return true;
    }
    return false;
  }

  function reserve(level: ReadPriority, isCurrent: () => boolean) {
    if (!isCurrent()) throw new Error("The Kotlin analysis request is no longer current.");
    const reservation = { level, isCurrent };
    pending.add(reservation);
    if (interruptible && interruptible.priority < level) interruptible.cancellation.abort();
    return () => { pending.delete(reservation); };
  }

  function enqueue<Result>(task: () => Promise<Result>, compilerIsCurrent: () => boolean,
    isCurrent?: () => boolean, verifyCompilerAfter = true) {
    const request = tail.then(async () => {
      if (!compilerIsCurrent() || (isCurrent && !isCurrent())) {
        throw new Error("The Kotlin analysis request is no longer current.");
      }
      const result = await task();
      if (verifyCompilerAfter && !compilerIsCurrent()) {
        throw new Error("The Kotlin compiler changed. Repeat the request with the current compiler.");
      }
      return result;
    });
    tail = request.then(() => undefined, () => undefined);
    return request;
  }

  async function schedule<Result>(
    level: ReadPriority,
    task: () => Promise<Result>,
    isCurrent?: () => boolean,
    verifyCompilerAfter = true,
  ): Promise<Result> {
    const compilerIsCurrent = captureCompiler();
    const release = reserve(level, () => compilerIsCurrent() && (isCurrent?.() ?? true));
    try {
      return await enqueue(task, compilerIsCurrent, isCurrent, verifyCompilerAfter);
    } finally {
      release();
    }
  }

  async function runDiagnostics<Result>(level: ReadPriority, task: (signal: AbortSignal) => Promise<Result>,
    isCurrent: () => boolean, scopeSignal?: AbortSignal): Promise<Result> {
    const compilerIsCurrent = captureCompiler();
    const current = () => !scopeSignal?.aborted && isCurrent();
    const release = reserve(level, () => compilerIsCurrent() && current());
    try {
      // Keep the session serialized through cancellation and retry only under the original authority.
      for (;;) {
        const result = await enqueue(
          () => higherPriorityPending(level)
            ? Promise.resolve(deferred) : runInterruptible(level, task, deferred, scopeSignal),
          compilerIsCurrent, current,
        );
        if (result !== deferred) return result;
      }
    } finally {
      release();
    }
  }

  async function runInterruptible<Result, Interrupted>(
    level: ReadPriority,
    task: (signal: AbortSignal) => Promise<Result>,
    interrupted: Interrupted,
    scopeSignal?: AbortSignal,
  ): Promise<Result | Interrupted> {
    if (scopeSignal?.aborted) return interrupted;
    const cancellation = new AbortController();
    interruptible = { cancellation, priority: level };
    const abort = () => cancellation.abort();
    scopeSignal?.addEventListener("abort", abort, { once: true });
    try {
      const result = await task(cancellation.signal);
      return cancellation.signal.aborted ? interrupted : result;
    } catch (error) {
      if (cancellation.signal.aborted) return interrupted;
      throw error;
    } finally {
      scopeSignal?.removeEventListener("abort", abort);
      interruptible = undefined;
    }
  }

  return {
    captureCompiler,
    compilerChanged() {
      compilerRevision += 1;
      interruptible?.cancellation.abort();
      return compilerRevision;
    },
    run<Result>(task: () => Promise<Result>, isCurrent?: () => boolean): Promise<Result> {
      return schedule(priority.explicit, task, isCurrent);
    },
    runMutation<Result>(task: () => Promise<Result>, isCurrent: () => boolean): Promise<Result> {
      // The caller must reconcile a committed edit even if the compiler changes after dispatch.
      return schedule(priority.explicit, task, isCurrent, false);
    },
    runCursor<Result>(kind: "hover" | "typing", task: (signal: AbortSignal) => Promise<Result>, isCurrent: () => boolean,
      scopeSignal: AbortSignal): Promise<Result | null> {
      const level = priority[kind];
      return schedule(
        level,
        () => higherPriorityPending(level) ? Promise.resolve(null) : runInterruptible(level, task, null, scopeSignal),
        () => !scopeSignal.aborted && isCurrent(),
      );
    },
    runManualDiagnostics<Result>(task: (signal: AbortSignal) => Promise<Result>, isCurrent: () => boolean,
      scopeSignal: AbortSignal): Promise<Result> {
      return runDiagnostics(priority.manualDiagnostics, task, isCurrent, scopeSignal);
    },
    runBackground<Result>(task: (signal: AbortSignal) => Promise<Result>, isCurrent: () => boolean,
      scopeSignal?: AbortSignal): Promise<Result> {
      return runDiagnostics(priority.background, task, isCurrent, scopeSignal);
    },
  };
}
