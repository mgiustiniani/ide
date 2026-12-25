import { describe, expect, it, vi } from "vitest";
import { LocalModelPresetStore, type LocalModelPresetPersistence } from "./localModelPresets";

const scope = { workspaceId: "workspace-a", authorityRevision: 7, harnessId: "pi-local-model" };
const profile = { port: 9410, modelId: "local/qwen", contextWindow: 8192, maxTokens: 480 };

function setup() {
  const contents = new Map<string, string>();
  const key = (scope: Parameters<LocalModelPresetPersistence["read"]>[0]) => JSON.stringify([scope.workspaceId, scope.harnessId]);
  const storage: LocalModelPresetPersistence = {
    read: vi.fn(async (scope) => contents.get(key(scope)) ?? null),
    write: vi.fn(async (scope, expected, value) => {
      if ((contents.get(key(scope)) ?? null) !== expected) throw new Error("Saved profiles changed.");
      contents.set(key(scope), value);
    }),
  };
  return { contents, storage, store: new LocalModelPresetStore(storage) };
}

describe("saved local model profiles", () => {
  it("keeps named configurations independent by workspace and harness", async () => {
    const { store, storage } = setup();
    const first = await store.save(scope, await store.read(scope), null, { name: "Qwen", profile });
    const both = await store.save(scope, first, null, { name: "Other", profile: { ...profile, port: 9420 } });
    const reopened = new LocalModelPresetStore(storage);
    expect(await reopened.read({ ...scope, authorityRevision: 8 })).toEqual(both);
    expect((await reopened.read({ ...scope, workspaceId: "workspace-b" })).presets).toEqual([]);
    expect((await reopened.read({ ...scope, harnessId: "other-harness" })).presets).toEqual([]);
    const updated = await reopened.save(scope, both, "Qwen", { name: "Renamed", profile: { ...profile, maxTokens: 512 } });
    expect(updated.presets).toMatchObject([
      { name: "Renamed", profile: { maxTokens: 512 } },
      { name: "Other", profile: { port: 9420 } },
    ]);
    expect((await reopened.remove(scope, updated, "Renamed")).presets.map(({ name }) => name)).toEqual(["Other"]);
  });

  it("refuses duplicate names, invalid budgets and stale preference writes", async () => {
    const { store, storage } = setup();
    const empty = await store.read(scope);
    const saved = await store.save(scope, empty, null, { name: "Qwen", profile });
    await expect(store.save(scope, saved, null, { name: "  qwen  ", profile })).rejects.toThrow("already exists");
    await expect(store.save(scope, saved, null, { name: "Invalid", profile: { ...profile, maxTokens: 0 } })).rejects.toThrow("valid launch");
    await expect(store.save(scope, empty, null, { name: "Other", profile })).rejects.toThrow("profiles changed");
    vi.mocked(storage.write).mockRejectedValueOnce(new Error("storage full"));
    await expect(store.remove(scope, saved, "Qwen")).rejects.toThrow("storage full");
    expect(await store.read(scope)).toEqual(saved);
  });

  it("preserves unreadable or oversized records and refuses extra fields", async () => {
    const { store, storage, contents } = setup();
    const saved = await store.save(scope, await store.read(scope), null, { name: "Qwen", profile });
    const storageKey = [...contents.keys()][0];
    for (const raw of ["{", "x".repeat(16_385), JSON.stringify({
      version: 1, presets: [{ name: "Qwen", profile: { ...profile, endpoint: "https://example.test" } }],
    })]) {
      contents.set(storageKey, raw);
      await expect(store.read(scope)).rejects.toThrow("Existing data was preserved");
      await expect(store.remove(scope, saved, "Qwen")).rejects.toThrow("profiles changed");
      expect(contents.get(storageKey)).toBe(raw);
    }
    expect(storage.write).toHaveBeenCalledTimes(4);
  });

  it("allows updating an existing profile at the per-harness limit", async () => {
    const { store } = setup();
    let snapshot = await store.read(scope);
    for (let index = 1; index <= 12; index += 1)
      snapshot = await store.save(scope, snapshot, null, { name: `Model ${index}`, profile });
    await expect(store.save(scope, snapshot, null, { name: "One more", profile })).rejects.toThrow("Remove a saved profile");
    const updated = await store.save(scope, snapshot, "Model 4", { name: "Updated", profile });
    expect(updated.presets).toHaveLength(12);
    expect(updated.presets[3].name).toBe("Updated");
  });
});
