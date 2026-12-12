import { describe, expect, it } from "vitest";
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
});
