import { describe, expect, it, vi } from "vitest";
import { matchesJvmDraftBases } from "./kotlinSavedSource";

describe("saved JVM draft bases", () => {
  it("checks more open files than the native read capacity without losing authority", async () => {
    let active = 0;
    let peak = 0;
    const documents = Array.from({ length: 6 }, (_, index) => ({
      path: `File${index}.java`, savedBase: `saved ${index}`,
    }));
    const load = async (path: string) => {
      active += 1;
      peak = Math.max(peak, active);
      try {
        if (active > 4) throw new Error("Editor file I/O is busy; retry.");
        await new Promise((resolve) => setTimeout(resolve, 5));
        return { filePath: path, content: documents.find((item) => item.path === path)!.savedBase };
      } finally {
        active -= 1;
      }
    };
    expect(await matchesJvmDraftBases(load, documents)).toBe(true);
    expect(peak).toBeLessThanOrEqual(2);
  });

  it("refuses changed, missing and unreadable bases", async () => {
    const load = async (path: string) => {
      if (path === "unreadable") throw new Error("busy");
      return { filePath: path, content: "saved" };
    };
    for (const document of [
      { path: "changed", savedBase: "different" },
      { path: "missing", savedBase: undefined },
      { path: "unreadable", savedBase: "saved" },
    ]) expect(await matchesJvmDraftBases(load, [document])).toBe(false);
    expect(await matchesJvmDraftBases(load, [
      { path: "first", savedBase: "saved" },
      { path: "second", savedBase: "saved" },
      { path: "third", savedBase: "different" },
    ])).toBe(false);
    expect(await matchesJvmDraftBases(async () => ({ filePath: "other", content: "saved" }), [
      { path: "expected", savedBase: "saved" },
    ])).toBe(false);
  });

  it("keeps simultaneous draft checks within the shared native read capacity", async () => {
    let active = 0;
    const load = async (path: string) => {
      active += 1;
      try {
        if (active > 4) throw new Error("Editor file I/O is busy; retry.");
        await new Promise((resolve) => setTimeout(resolve, 5));
        return { filePath: path, content: "saved" };
      } finally {
        active -= 1;
      }
    };
    const requests = Array.from({ length: 3 }, (_, request) =>
      Array.from({ length: 2 }, (_, file) => ({ path: `${request}-${file}.java`, savedBase: "saved" })));
    expect(await Promise.all(requests.map((documents) => matchesJvmDraftBases(load, documents))))
      .toEqual([true, true, true]);
  });

  it("does not start queued reads for an obsolete request", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const loaded: string[] = [];
    const load = async (path: string) => {
      loaded.push(path);
      if (path.startsWith("active")) await gate;
      return { filePath: path, content: "saved" };
    };
    const active = matchesJvmDraftBases(load, [
      { path: "active-1", savedBase: "saved" }, { path: "active-2", savedBase: "saved" },
    ]);
    let current = true;
    const obsolete = matchesJvmDraftBases(load, [
      { path: "obsolete", savedBase: "saved" },
    ], () => current);
    current = false;
    release();
    expect(await active).toBe(true);
    expect(await obsolete).toBe(false);
    expect(loaded).toEqual(["active-1", "active-2"]);
    expect(await matchesJvmDraftBases(load, [{ path: "next", savedBase: "saved" }])).toBe(true);
  });

  it("does not accept a matching base after its request becomes obsolete", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let current = true;
    const check = matchesJvmDraftBases(async (path) => {
      await gate;
      return { filePath: path, content: "saved" };
    }, [{ path: "source", savedBase: "saved" }], () => current);
    current = false;
    release();
    expect(await check).toBe(false);
  });

  it("detects a file change while its base check is waiting", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const blocker = matchesJvmDraftBases(async (path) => {
      await gate;
      return { filePath: path, content: "saved" };
    }, [{ path: "hold-1", savedBase: "saved" }, { path: "hold-2", savedBase: "saved" }]);
    let disk = "saved";
    const check = matchesJvmDraftBases(async (path) => ({ filePath: path, content: disk }), [
      { path: "source", savedBase: "saved" },
    ]);
    disk = "external change";
    release();
    expect(await blocker).toBe(true);
    expect(await check).toBe(false);
  });

  it("finishes a canceled queued check without waiting for active reads", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const blocker = matchesJvmDraftBases(async (path) => {
      await gate;
      return { filePath: path, content: "saved" };
    }, [{ path: "hold-1", savedBase: "saved" }, { path: "hold-2", savedBase: "saved" }]);
    const cancellation = new AbortController();
    const load = vi.fn(async (path: string) => ({ filePath: path, content: "saved" }));
    const queued = matchesJvmDraftBases(load, [{ path: "queued", savedBase: "saved" }],
      () => true, cancellation.signal);
    cancellation.abort();
    const result = await Promise.race([queued, new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 50))]);
    release();
    await blocker;
    expect(result).toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(await matchesJvmDraftBases(load, [{ path: "later", savedBase: "saved" }],
      () => true, cancellation.signal)).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it("keeps a slot until an already-started canceled read finishes", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started: string[] = [];
    const load = async (path: string) => {
      started.push(path);
      if (path.startsWith("active")) await gate;
      return { filePath: path, content: "saved" };
    };
    const cancellation = new AbortController();
    const active = matchesJvmDraftBases(load, [
      { path: "active-1", savedBase: "saved" }, { path: "active-2", savedBase: "saved" },
    ], () => true, cancellation.signal);
    await Promise.resolve();
    expect(started).toEqual(["active-1", "active-2"]);
    const next = matchesJvmDraftBases(load, [{ path: "next", savedBase: "saved" }]);
    cancellation.abort();
    await Promise.resolve();
    expect(started).toEqual(["active-1", "active-2"]);
    release();
    expect(await active).toBe(false);
    expect(await next).toBe(true);
    expect(started).toContain("next");
  });

  it("reclaims canceled queue capacity without disturbing active reads", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const load = vi.fn(async (path: string) => {
      if (path.startsWith("active")) await gate;
      return { filePath: path, content: "saved" };
    });
    const active = matchesJvmDraftBases(load, [
      { path: "active-1", savedBase: "saved" }, { path: "active-2", savedBase: "saved" },
    ]);
    const cancellations = Array.from({ length: 64 }, () => new AbortController());
    const queued = cancellations.map((cancellation, index) => matchesJvmDraftBases(load,
      [{ path: `queued-${index}`, savedBase: "saved" }], () => true, cancellation.signal));
    cancellations.forEach((cancellation) => cancellation.abort());
    const canceled = await Promise.race([Promise.all(queued),
      new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), 50))]);
    const next = matchesJvmDraftBases(load, [{ path: "next", savedBase: "saved" }]);
    release();
    expect(await active).toBe(true);
    expect(await next).toBe(true);
    expect(canceled).toEqual(Array(64).fill(false));
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("removes the cancellation listener after a queued read is admitted", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const blocker = matchesJvmDraftBases(async (path) => {
      await gate;
      return { filePath: path, content: "saved" };
    }, [{ path: "hold-1", savedBase: "saved" }, { path: "hold-2", savedBase: "saved" }]);
    const cancellation = new AbortController();
    const removed = vi.spyOn(cancellation.signal, "removeEventListener");
    const queued = matchesJvmDraftBases(async (path) => ({ filePath: path, content: "saved" }),
      [{ path: "queued", savedBase: "saved" }], () => true, cancellation.signal);
    release();
    expect(await blocker).toBe(true);
    expect(await queued).toBe(true);
    expect(removed).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  it("refuses excess queued work and releases capacity after a read failure", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const load = async (path: string) => {
      await gate;
      if (path === "failure") throw new Error("unreadable");
      return { filePath: path, content: "saved" };
    };
    const checks = Array.from({ length: 34 }, (_, index) => matchesJvmDraftBases(load, [
      { path: `${index}-1`, savedBase: "saved" }, { path: `${index}-2`, savedBase: "saved" },
    ]));
    release();
    const results = await Promise.all(checks);
    expect(results.filter(Boolean)).toHaveLength(33);
    expect(results.filter((result) => !result)).toHaveLength(1);
    expect(await matchesJvmDraftBases(load, [{ path: "failure", savedBase: "saved" }])).toBe(false);
    expect(await matchesJvmDraftBases(load, [{ path: "after", savedBase: "saved" }])).toBe(true);
  });
});
