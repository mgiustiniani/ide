import { describe, expect, it, vi } from "vitest";
import type { MongoMetadataAuthorization, MongoMetadataRequest, MongoMetadataResult } from "@ide/contracts";
import type { MongoMetadataPort } from "../ports/mongodb-metadata-port";
import { LocalMongoMetadataController } from "./LocalMongoMetadataController";

const handle = "1234567890abcdef1234567890abcdef";
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const flush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };
function setup() {
  const port: MongoMetadataPort = {
    prepare: vi.fn(async (request) => ({ ...request, handle })),
    execute: vi.fn(async (authorization) => ({ ...authorization, names: ["admin", "dati"] })),
    cancel: vi.fn(async () => true),
    retryCleanup: vi.fn(async () => "settled" as const),
  };
  const controller = new LocalMongoMetadataController(port);
  controller.setContext({ workspaceId: "one", generation: 1, authorityRevision: 7 });
  return { port, controller };
}

describe("local MongoDB metadata presentation", () => {
  it("retires a pending index catalog when the collection operation changes", async () => {
    const { port, controller } = setup();
    const response = deferred<MongoMetadataResult>();
    vi.mocked(port.execute)
      .mockImplementationOnce(async authorization => ({ ...authorization, names: ["local"] }))
      .mockImplementationOnce(async authorization => ({ ...authorization, names: ["records"] }))
      .mockImplementationOnce(() => response.promise);
    controller.setTrusted(true);
    await controller.browse(27017);
    controller.selectDatabase("local");
    controller.setTrusted(true);
    await controller.browse(27017);
    controller.selectCollection("records");
    controller.inspectIndexes();
    controller.setTrusted(true);
    const pending = controller.browse(27017);
    await flush();
    const [indexes] = vi.mocked(port.execute).mock.calls[2];
    expect(indexes.operation).toBe("listIndexes");

    controller.setLookup(null);
    await flush();
    expect(port.cancel).toHaveBeenCalledWith(indexes);
    expect(controller.getSnapshot()).toMatchObject({ trusted: false, indexCatalog: null });
    response.resolve({ ...indexes, indexes: [{ name: "_id_", keys: [{ field: "_id", kind: 1 }], options: "{}" }] });
    await pending;
    expect(controller.getSnapshot()).toMatchObject({ indexCatalog: null, operation: undefined, sample: null });
  });

  it("requires fresh consent for a changed ID and retires the previous lookup", async () => {
    const { port, controller } = setup();
    const response = deferred<MongoMetadataResult>();
    vi.mocked(port.execute)
      .mockImplementationOnce(async authorization => ({ ...authorization, names: ["local"] }))
      .mockImplementationOnce(async authorization => ({ ...authorization, names: ["records"] }))
      .mockImplementationOnce(() => response.promise)
      .mockImplementationOnce(async authorization => ({ ...authorization, documents: ['{"_id":"replacement"}'], hasMore: false }));
    controller.setTrusted(true);
    await controller.browse(27017);
    controller.selectDatabase("local");
    controller.setTrusted(true);
    await controller.browse(27017);
    controller.selectCollection("records");
    controller.setLookup({ kind: "integer", value: "-0" });
    controller.setTrusted(true);
    await controller.browse(27017);
    expect(port.prepare).toHaveBeenCalledTimes(2);

    controller.setLookup({ kind: "string", value: "original" });
    controller.setTrusted(true);
    const pending = controller.browse(27017);
    await flush();
    const [original] = vi.mocked(port.execute).mock.calls[2];
    controller.setLookup({ kind: "string", value: "replacement" });
    await flush();
    expect(port.cancel).toHaveBeenCalledWith(original);
    expect(controller.getSnapshot()).toMatchObject({ trusted: false, sample: null });
    await controller.browse(27017);
    expect(port.prepare).toHaveBeenCalledTimes(3);
    controller.setTrusted(true);
    await controller.browse(27017);
    response.resolve({ ...original, documents: ['{"_id":"original"}'], hasMore: false });
    await pending;
    expect(controller.getSnapshot().sample?.documents).toEqual(['{"_id":"replacement"}']);
  });

  it("retires an in-flight sample when the workspace changes", async () => {
    const { port, controller } = setup();
    const response = deferred<MongoMetadataResult>();
    vi.mocked(port.execute)
      .mockImplementationOnce(async (authorization) => ({ ...authorization, names: ["local"] }))
      .mockImplementationOnce(async (authorization) => ({ ...authorization, names: ["records"] }))
      .mockImplementationOnce(() => response.promise);
    controller.setTrusted(true);
    await controller.browse(27017);
    controller.selectDatabase("local");
    controller.setTrusted(true);
    await controller.browse(27017);
    controller.selectCollection("unknown");
    expect(controller.getSnapshot().collection).toBeNull();
    controller.selectCollection("records");
    expect(controller.getSnapshot().trusted).toBe(false);
    await controller.browse(27017);
    controller.setTrusted(true);
    await controller.browse(27018);
    expect(port.prepare).toHaveBeenCalledTimes(2);
    const pending = controller.browse(27017);
    await flush();
    const [authorization] = vi.mocked(port.execute).mock.calls[2];
    expect(authorization).toMatchObject({ database: "local", collection: "records", port: 27017 });
    controller.setContext({ workspaceId: "two", generation: 2, authorityRevision: 8 });
    response.resolve({ ...authorization, documents: ['{"_id":1}'], hasMore: false });
    await pending;
    await flush();
    expect(port.cancel).toHaveBeenCalledWith(authorization);
    expect(controller.getSnapshot()).toMatchObject({ trusted: false, collection: null, sample: null });
  });

  it("requires consent and presents only a correlated bounded response", async () => {
    const { port, controller } = setup();
    await controller.browse(27017);
    expect(port.prepare).not.toHaveBeenCalled();
    controller.setTrusted(true);
    await controller.browse(0);
    expect(port.prepare).not.toHaveBeenCalled();
    await controller.browse(27017);
    expect(port.prepare).toHaveBeenCalledOnce();
    expect(port.execute).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({ status: "idle", hasResult: true, names: ["admin", "dati"] });
  });

  it("binds a fresh collection request to a listed database at the same endpoint", async () => {
    const { port, controller } = setup();
    controller.setTrusted(true);
    await controller.browse(27017);
    controller.selectDatabase("unlisted");
    expect(controller.getSnapshot().database).toBeNull();
    controller.selectDatabase("dati");
    await controller.browse(27017);
    controller.setTrusted(true);
    await controller.browse(27018);
    expect(port.prepare).toHaveBeenCalledOnce();
    vi.mocked(port.execute).mockImplementationOnce(async (authorization) => ({ ...authorization, names: ["records"] }));
    await controller.browse(27017);
    expect(port.prepare).toHaveBeenLastCalledWith(expect.objectContaining({ database: "dati", port: 27017 }));
    expect(controller.getSnapshot()).toMatchObject({ database: "dati", collectionNames: ["records"], names: ["admin", "dati"] });
    controller.selectDatabase(null);
    expect(controller.getSnapshot()).toMatchObject({ database: null, collectionNames: null, trusted: false, names: ["admin", "dati"] });
    controller.resetEndpoint();
    expect(controller.getSnapshot()).toMatchObject({ names: [], trusted: false });
  });

  it("rejects collection names correlated to a different database", async () => {
    const { port, controller } = setup();
    controller.setTrusted(true);
    await controller.browse(27017);
    controller.selectDatabase("dati");
    controller.setTrusted(true);
    vi.mocked(port.execute).mockImplementationOnce(async (authorization) => ({ ...authorization, database: "admin", names: ["wrong"] }));
    await controller.browse(27017); await flush();
    expect(controller.getSnapshot()).toMatchObject({
      database: "dati", collectionNames: null, trusted: false, error: "Could not read local MongoDB collection names.",
    });
    expect(port.cancel).toHaveBeenCalledOnce();
  });

  it("rejects invalid workspace authority before asking the provider", async () => {
    const { port, controller } = setup();
    for (const context of [
      { workspaceId: "", generation: 1, authorityRevision: 7 }, { workspaceId: "one", generation: 0, authorityRevision: 7 },
      { workspaceId: "one", generation: Number.MAX_SAFE_INTEGER + 1, authorityRevision: 7 },
      { workspaceId: "\ud800", generation: 1, authorityRevision: 7 },
    ]) {
      controller.setContext(context);
      controller.setTrusted(true);
      await controller.browse(27017);
    }
    expect(port.prepare).not.toHaveBeenCalled();
    expect(controller.getSnapshot().context).toBeNull();
  });

  it("cancels a late preparation without executing after an away-and-back workspace change", async () => {
    const { port, controller } = setup();
    const prepared = deferred<MongoMetadataAuthorization>();
    let request!: MongoMetadataRequest;
    vi.mocked(port.prepare).mockImplementationOnce((value) => { request = value; return prepared.promise; });
    controller.setTrusted(true);
    const browsing = controller.browse(27017);
    controller.setContext({ workspaceId: "two", generation: 2, authorityRevision: 7 });
    controller.setContext({ workspaceId: "one", generation: 1, authorityRevision: 7 });
    controller.setTrusted(true);
    await controller.browse(27017);
    expect(port.prepare).toHaveBeenCalledOnce();
    prepared.resolve({ ...request, handle });
    await browsing; await flush();
    expect(port.execute).not.toHaveBeenCalled();
    expect(port.cancel).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({ status: "idle", hasResult: false, names: [] });
  });

  it("does not equate cancellation acknowledgement with worker cleanup", async () => {
    const { port, controller } = setup();
    const response = deferred<MongoMetadataResult>();
    let authorization!: MongoMetadataAuthorization;
    vi.mocked(port.execute).mockImplementationOnce((value) => { authorization = value; return response.promise; });
    vi.mocked(port.retryCleanup).mockResolvedValueOnce("cancelling").mockResolvedValue("settled");
    controller.setTrusted(true);
    const browsing = controller.browse(27017);
    await flush();
    controller.cancel();
    await flush();
    expect(controller.getSnapshot()).toMatchObject({ status: "cleanup", names: [], hasResult: false });
    await controller.browse(27017);
    expect(port.prepare).toHaveBeenCalledOnce();
    response.resolve({ ...authorization, names: ["late"] });
    await browsing; await flush();
    expect(controller.getSnapshot()).toMatchObject({ status: "idle", names: [], hasResult: false });
    expect(port.retryCleanup).toHaveBeenCalledTimes(2);
  });

  it("keeps a newer result when an already-settled old response arrives late", async () => {
    const { port, controller } = setup();
    const response = deferred<MongoMetadataResult>();
    let old!: MongoMetadataAuthorization;
    vi.mocked(port.execute).mockImplementationOnce((value) => { old = value; return response.promise; });
    controller.setTrusted(true);
    const first = controller.browse(27017);
    await flush();
    controller.cancel(); await flush();
    expect(controller.getSnapshot().status).toBe("idle");
    await controller.browse(27017);
    expect(controller.getSnapshot().names).toEqual(["admin", "dati"]);
    response.resolve({ ...old, names: ["late"] });
    await first; await flush();
    expect(controller.getSnapshot()).toMatchObject({ status: "idle", names: ["admin", "dati"], hasResult: true });
  });

  it("blocks retry after uncertain cleanup and permits it only after confirmation", async () => {
    const { port, controller } = setup();
    vi.mocked(port.execute).mockRejectedValueOnce(new Error("transport"));
    vi.mocked(port.cancel).mockRejectedValueOnce(new Error("transport"));
    controller.setTrusted(true);
    await controller.browse(27017); await flush();
    expect(controller.getSnapshot()).toMatchObject({ status: "cleanup", hasResult: false });
    await controller.browse(27017);
    expect(port.prepare).toHaveBeenCalledOnce();
    controller.retryCleanup(); await flush();
    expect(controller.getSnapshot().status).toBe("idle");
    await controller.browse(27017);
    expect(port.prepare).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot().names).toEqual(["admin", "dati"]);
  });

  it("keeps cleanup pending until the provider confirms the retained worker is gone", async () => {
    const { port, controller } = setup();
    vi.mocked(port.execute).mockRejectedValueOnce(new Error("cleanup pending"));
    vi.mocked(port.retryCleanup).mockResolvedValueOnce("cleanupPending").mockResolvedValueOnce("cleanupPending").mockResolvedValue("settled");
    controller.setTrusted(true);
    await controller.browse(27017); await flush();
    expect(controller.getSnapshot().status).toBe("cleanup");
    controller.retryCleanup(); await flush();
    expect(controller.getSnapshot().status).toBe("cleanup");
    await controller.browse(27017);
    expect(port.prepare).toHaveBeenCalledOnce();
    controller.retryCleanup(); await flush();
    expect(controller.getSnapshot().status).toBe("idle");
  });

  it("retries cancellation when the provider still reports an active request", async () => {
    const { port, controller } = setup();
    const response = deferred<MongoMetadataResult>();
    vi.mocked(port.execute).mockImplementationOnce(() => response.promise);
    vi.mocked(port.cancel).mockResolvedValueOnce(false).mockResolvedValue(true);
    vi.mocked(port.retryCleanup).mockResolvedValueOnce("running").mockResolvedValue("settled");
    controller.setTrusted(true);
    void controller.browse(27017);
    await flush();
    controller.cancel(); await flush();
    expect(controller.getSnapshot().status).toBe("cleanup");
    controller.retryCleanup(); await flush();
    expect(port.cancel).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot().status).toBe("idle");
  });

  it("refuses malformed results and retires the authorization", async () => {
    const { port, controller } = setup();
    vi.mocked(port.execute).mockImplementationOnce(async (authorization) => ({ ...authorization, names: ["same", "same"] }));
    controller.setTrusted(true);
    await controller.browse(27017); await flush();
    expect(controller.getSnapshot()).toMatchObject({ status: "idle", names: [], hasResult: false, error: expect.stringContaining("Could not read") });
    expect(port.cancel).toHaveBeenCalledOnce();
  });

  it("does not execute after a reentrant cancellation while publishing the reading state", async () => {
    const { port, controller } = setup();
    controller.setTrusted(true);
    controller.subscribe(() => { if (controller.getSnapshot().status === "reading") controller.cancel(); });
    await controller.browse(27017); await flush();
    expect(port.execute).not.toHaveBeenCalled();
    expect(port.cancel).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({ status: "idle", names: [], hasResult: false });
  });

  it("rejects an authorization for a different request before execution", async () => {
    const { port, controller } = setup();
    vi.mocked(port.prepare).mockImplementationOnce(async (request) => ({ ...request, requestId: "wrong", handle }));
    controller.setTrusted(true);
    await controller.browse(27017);
    expect(port.execute).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ status: "idle", error: expect.stringContaining("Could not prepare") });
  });

  it("keeps request authority stable if a provider tries to mutate its arguments", async () => {
    const { port, controller } = setup();
    vi.mocked(port.prepare).mockImplementationOnce(async (request) => {
      try { request.generation = 99; } catch { /* Immutable authority is expected. */ }
      return { ...request, handle };
    });
    vi.mocked(port.execute).mockImplementationOnce(async (authorization) => {
      try { authorization.workspaceId = "other"; } catch { /* Immutable authority is expected. */ }
      return { ...authorization, names: ["safe"] };
    });
    controller.setTrusted(true);
    await controller.browse(27017);
    expect(controller.getSnapshot()).toMatchObject({ context: { workspaceId: "one", generation: 1, authorityRevision: 7 }, names: ["safe"] });
  });
});
