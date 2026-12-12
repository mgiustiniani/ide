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
});
