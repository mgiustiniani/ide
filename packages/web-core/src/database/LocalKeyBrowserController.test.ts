import { describe, expect, it, vi } from "vitest";
import type { KeyValueDatabasePort } from "../ports/key-value-database-port";
import { LocalKeyBrowserController } from "./LocalKeyBrowserController";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const flush = async () => { for (let index = 0; index < 5; index++) await Promise.resolve(); };
function setup() {
  const port: KeyValueDatabasePort = {
    open: vi.fn(async ({ workspaceId, generation, sessionId, requestId }) => ({ workspaceId, generation, sessionId, requestId })),
    scan: vi.fn(async (scope) => ({ ...scope, keysBase64: ["AP94", ""], done: true })),
    inspect: vi.fn(async (scope, keyBase64) => ({ ...scope, keyBase64, keyType: "string", expiry: { state: "persistent" }, valueStatus: "available", valueBase64: "AP94" })),
    close: vi.fn(async () => {}),
  };
  const controller = new LocalKeyBrowserController(port);
  controller.setContext({ workspaceId: "one", generation: 1 });
  return { controller, port };
}

describe("local key browser authority", () => {
  it("requires trust and retains binary key identity through a complete scan and restart", async () => {
    const { controller, port } = setup();
    await controller.connect(6379);
    expect(port.open).not.toHaveBeenCalled();
    controller.setTrusted(true);
    await controller.connect(6379);
    await controller.scan(false);
    expect(controller.getSnapshot()).toMatchObject({ status: "ready", keysBase64: ["AP94", ""], done: true });
    await controller.scan(false);
    expect(port.scan).toHaveBeenCalledOnce();
    await controller.scan(true);
    expect(port.scan).toHaveBeenCalledTimes(2);
    controller.dispose();
    await flush();
    expect(port.close).toHaveBeenCalledOnce();
  });

  it("refuses to connect if a secure session identity cannot be created", async () => {
    const { controller, port } = setup();
    const random = vi.spyOn(crypto, "randomUUID").mockImplementationOnce(() => { throw new Error("unavailable"); });
    controller.setTrusted(true);
    await controller.connect(6379);
    expect(port.open).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ status: "disconnected", error: expect.stringContaining("secure") });
    random.mockRestore();
  });

  it("keeps an applied pattern with its cursor and rejects invalid changes without losing the page", async () => {
    const { controller, port } = setup();
    vi.mocked(port.scan).mockImplementation(async (scope, _restart, pattern) => ({ ...scope, pattern, keysBase64: ["aGVsbG8="], done: false }));
    controller.setTrusted(true);
    await controller.connect(6379);
    controller.setPattern("he*");
    await controller.scan(false);
    expect(port.scan).toHaveBeenLastCalledWith(expect.anything(), false, "he*");
    controller.setPattern("other*");
    await controller.scan(false);
    expect(port.scan).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ pattern: "other*", appliedPattern: "he*", keysBase64: ["aGVsbG8="] });
    await controller.scan(true);
    expect(port.scan).toHaveBeenLastCalledWith(expect.anything(), true, "other*");
    controller.setPattern("é".repeat(129));
    await controller.scan(true);
    expect(port.scan).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot()).toMatchObject({ appliedPattern: "other*", keysBase64: ["aGVsbG8="],
      error: expect.stringContaining("256 UTF-8 bytes") });
  });

  it("does not present a filtered page when the provider omits its applied pattern", async () => {
    const { controller, port } = setup();
    controller.setTrusted(true);
    await controller.connect(6379);
    controller.setPattern("he*");
    await controller.scan(false);
    await flush();
    expect(controller.getSnapshot()).toMatchObject({ status: "disconnected", hasPage: false,
      error: expect.stringContaining("Could not read the key page") });
    expect(port.close).toHaveBeenCalledOnce();
  });

  it("retires an opening connection when trust changes, including a late provider response", async () => {
    const { controller, port } = setup();
    const opened = deferred<Awaited<ReturnType<KeyValueDatabasePort["open"]>>>();
    let request!: Parameters<KeyValueDatabasePort["open"]>[0];
    vi.mocked(port.open).mockImplementationOnce((value) => { request = value; return opened.promise; });
    controller.setTrusted(true);
    const pending = controller.connect(6379);
    controller.setTrusted(false);
    controller.setTrusted(true);
    await flush();
    expect(port.close).toHaveBeenCalledOnce();
    opened.resolve(request);
    await pending;
    await flush();
    expect(port.close).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot()).toMatchObject({ status: "disconnected", hasPage: false });
  });

  it("does not expose a late page after changing workspace", async () => {
    const { controller, port } = setup();
    controller.setTrusted(true);
    await controller.connect(6379);
    const page = deferred<Awaited<ReturnType<KeyValueDatabasePort["scan"]>>>();
    let scope!: Parameters<KeyValueDatabasePort["scan"]>[0];
    vi.mocked(port.scan).mockImplementationOnce((value) => { scope = value; return page.promise; });
    const pending = controller.scan(false);
    controller.setContext({ workspaceId: "two", generation: 2 });
    page.resolve({ ...scope, keysBase64: ["YQ=="], done: true });
    await pending;
    await flush();
    expect(controller.getSnapshot()).toMatchObject({ context: { workspaceId: "two", generation: 2 },
      trusted: false, status: "disconnected", keysBase64: [] });
    expect(port.close).toHaveBeenCalledOnce();
  });

  it("reports failed cleanup and blocks another connection until a retry succeeds", async () => {
    const { controller, port } = setup();
    vi.mocked(port.close).mockRejectedValueOnce(new Error("unavailable")).mockResolvedValueOnce(undefined);
    controller.setTrusted(true);
    await controller.connect(6379);
    controller.disconnect();
    await flush();
    expect(controller.getSnapshot()).toMatchObject({ cleanupPending: true, cleanupFailed: true });
    await controller.connect(6379);
    expect(port.open).toHaveBeenCalledOnce();
    controller.retryCleanup();
    await flush();
    expect(controller.getSnapshot()).toMatchObject({ cleanupPending: false, cleanupFailed: false });
    await controller.connect(6379);
    expect(port.open).toHaveBeenCalledTimes(2);
    controller.dispose();
    await flush();
  });

  it("blocks a reentrant reconnect until a failed open is retired", async () => {
    const { controller, port } = setup();
    const closed = deferred<void>();
    vi.mocked(port.open).mockRejectedValueOnce(new Error("open failed"));
    vi.mocked(port.close).mockImplementationOnce(() => closed.promise);
    controller.setTrusted(true);
    let retried = false;
    const unsubscribe = controller.subscribe(() => {
      const state = controller.getSnapshot();
      if (!retried && state.status === "disconnected" && state.error) {
        retried = true;
        void controller.connect(6379);
      }
    });
    await controller.connect(6379);
    await flush();
    expect(retried).toBe(true);
    expect(port.open).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({ status: "disconnected", cleanupPending: true });
    closed.resolve();
    await flush();
    await controller.connect(6379);
    expect(port.open).toHaveBeenCalledTimes(2);
    controller.dispose();
    unsubscribe();
    await flush();
  });

  it("blocks reconnect after failed open until failed cleanup is retried", async () => {
    const { controller, port } = setup();
    vi.mocked(port.open).mockRejectedValueOnce(new Error("open failed"));
    vi.mocked(port.close).mockRejectedValueOnce(new Error("cleanup failed")).mockResolvedValueOnce(undefined);
    controller.setTrusted(true);
    await controller.connect(6379);
    await flush();
    expect(controller.getSnapshot()).toMatchObject({ status: "disconnected", cleanupPending: true, cleanupFailed: true });
    await controller.connect(6379);
    expect(port.open).toHaveBeenCalledOnce();
    controller.retryCleanup();
    await flush();
    await controller.connect(6379);
    expect(port.open).toHaveBeenCalledTimes(2);
    controller.dispose();
    await flush();
  });

  it("does not hand off a connection if trust is withdrawn while publishing", async () => {
    const { controller, port } = setup();
    controller.setTrusted(true);
    const unsubscribe = controller.subscribe(() => {
      if (controller.getSnapshot().status === "connecting") controller.setTrusted(false);
    });
    await controller.connect(6379);
    await flush();
    expect(port.open).not.toHaveBeenCalled();
    expect(port.close).toHaveBeenCalledOnce();
    unsubscribe();
  });

  it("rejects malformed or uncorrelated pages and disconnects", async () => {
    const { controller, port } = setup();
    controller.setTrusted(true);
    await controller.connect(6379);
    vi.mocked(port.scan).mockImplementationOnce(async (scope) => ({ ...scope, keysBase64: ["YR=="], done: true }));
    await controller.scan(false);
    await flush();
    expect(controller.getSnapshot()).toMatchObject({ status: "disconnected", keysBase64: [], error: expect.stringContaining("Could not read") });
    expect(port.close).toHaveBeenCalledOnce();
  });

  it("only inspects a key on the current page and drops a late value after trust is revoked", async () => {
    const { controller, port } = setup();
    controller.setTrusted(true);
    await controller.connect(6379);
    await controller.scan(false);
    await controller.inspect("YQ==");
    expect(port.inspect).not.toHaveBeenCalled();
    const pending = deferred<Awaited<ReturnType<KeyValueDatabasePort["inspect"]>>>();
    let scope!: Parameters<KeyValueDatabasePort["inspect"]>[0];
    vi.mocked(port.inspect).mockImplementationOnce((value) => { scope = value; return pending.promise; });
    const operation = controller.inspect("AP94");
    controller.setTrusted(false);
    pending.resolve({ ...scope, keyBase64: "AP94", keyType: "string", expiry: { state: "persistent" }, valueStatus: "available", valueBase64: "c2VjcmV0" });
    await operation;
    expect(controller.getSnapshot()).toMatchObject({ status: "disconnected", inspection: null, keysBase64: [] });
  });

  it("rejects invalid inspection data and retires the session", async () => {
    const { controller, port } = setup();
    controller.setTrusted(true);
    await controller.connect(6379);
    await controller.scan(false);
    vi.mocked(port.inspect).mockImplementationOnce(async (scope, keyBase64) => ({ ...scope, keyBase64,
      keyType: "string", expiry: { state: "persistent" }, valueStatus: "available", valueBase64: "YR==" }));
    await controller.inspect("AP94");
    await flush();
    expect(controller.getSnapshot()).toMatchObject({ status: "disconnected", inspection: null, error: expect.stringContaining("Could not inspect") });
    expect(port.close).toHaveBeenCalledOnce();
  });

  it("retains an independent copy of the expiry and the validated collection sample", async () => {
    const { controller, port } = setup();
    controller.setTrusted(true);
    await controller.connect(6379);
    await controller.scan(false);
    const expiry = { state: "expires" as const, milliseconds: "20" };
    const entries: [string, string][] = [["AP94", "YQ=="]];
    vi.mocked(port.inspect).mockImplementationOnce(async (scope, keyBase64) => ({ ...scope, keyBase64,
      keyType: "hash", expiry, valueStatus: "sampled", valueBase64: null,
      collectionSample: { kind: "hash", entries, limited: false } }));
    await controller.inspect("AP94");
    expiry.milliseconds = "999";
    entries[0][1] = "changed";
    expect(controller.getSnapshot().inspection?.expiry).toEqual({ state: "expires", milliseconds: "20" });
    expect(controller.getSnapshot().inspection?.collectionSample?.entries).toEqual([["AP94", "YQ=="]]);
  });
});
