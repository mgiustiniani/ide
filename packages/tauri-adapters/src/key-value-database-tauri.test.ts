import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TauriKeyValueDatabaseAdapter } from "./key-value-database-tauri";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const native = vi.mocked(invoke);
const session = { workspaceId: "one", generation: 1, sessionId: "0123456789abcdef0123456789abcdef", requestId: "open" };
const open = { ...session, trusted: true, port: 6379 };

beforeEach(() => native.mockReset());

describe("local key-value database adapter", () => {
  it("passes a bounded pattern as one value and refuses invalid UTF-8 or oversized input", async () => {
    const adapter = new TauriKeyValueDatabaseAdapter();
    native.mockResolvedValueOnce({ ...session, keysBase64: [], done: false, pattern: "é*\r\nSET" });
    await adapter.scan(session, true, "é*\r\nSET");
    expect(native).toHaveBeenCalledWith("scan_local_key_value_database", {
      request: { session, restart: true, pattern: "é*\r\nSET" },
    });
    await expect(adapter.scan(session, true, "é".repeat(129))).rejects.toThrow("Invalid key scan");
    await expect(adapter.scan(session, true, "\ud800")).rejects.toThrow("Invalid key scan");
    expect(native).toHaveBeenCalledTimes(1);
  });

  it("preserves a UTF-8 BOM and accepts exactly 256 encoded bytes", async () => {
    const adapter = new TauriKeyValueDatabaseAdapter();
    const pattern = "\ufeff" + "é".repeat(126) + "x";
    native.mockResolvedValueOnce({ ...session, keysBase64: [], done: false, pattern });
    await adapter.scan(session, true, pattern);
    expect(native).toHaveBeenCalledWith("scan_local_key_value_database", {
      request: { session, restart: true, pattern },
    });
  });

  it("refuses a filtered page when the host does not attest the requested pattern", async () => {
    const adapter = new TauriKeyValueDatabaseAdapter();
    native.mockResolvedValueOnce({ ...session, keysBase64: [], done: false });
    await expect(adapter.scan(session, true, "he*")).rejects.toThrow("Invalid key browser response");
    native.mockResolvedValueOnce({ ...session, keysBase64: [], done: false, pattern: "other*" });
    await expect(adapter.scan(session, true, "he*")).rejects.toThrow("Invalid key browser response");
  });

  it("correlates a local connection and preserves binary keys", async () => {
    native.mockResolvedValueOnce(session).mockResolvedValueOnce({ ...session, requestId: "scan",
      keysBase64: ["AP94", ""], done: true }).mockResolvedValueOnce(undefined);
    const adapter = new TauriKeyValueDatabaseAdapter();
    expect(await adapter.open(open)).toEqual(session);
    const scan = { ...session, requestId: "scan" };
    expect(await adapter.scan(scan, false)).toEqual({ ...scan, keysBase64: ["AP94", ""], done: true });
    await adapter.close(scan);
    expect(native.mock.calls.map(([command]) => command)).toEqual([
      "open_local_key_value_database", "scan_local_key_value_database", "close_local_key_value_database",
    ]);
    expect(native).toHaveBeenLastCalledWith("close_local_key_value_database", { request: scan });
  });

  it.each([{ trusted: false }, { port: 0 }, { port: 65536 }, { sessionId: "bad" }])(
    "refuses invalid connection authority before invoking native code: %j", async (patch) => {
      await expect(new TauriKeyValueDatabaseAdapter().open({ ...open, ...patch })).rejects.toThrow();
      expect(native).not.toHaveBeenCalled();
    },
  );

  it("closes the reserved identity if a connection reply is lost or uncorrelated", async () => {
    native.mockResolvedValueOnce({ ...session, generation: 2 }).mockResolvedValueOnce(undefined);
    await expect(new TauriKeyValueDatabaseAdapter().open(open)).rejects.toThrow("stale");
    expect(native).toHaveBeenLastCalledWith("close_local_key_value_database", { request: session });
  });

  it("reports a failed connection cleanup", async () => {
    native.mockRejectedValueOnce(new Error("transport failed")).mockRejectedValueOnce(new Error("cleanup failed"));
    await expect(new TauriKeyValueDatabaseAdapter().open(open)).rejects.toThrow("could not be closed");
  });

  it("preserves a binary value and exact expiry while correlating the selected key", async () => {
    const result = { ...session, keyBase64: "AP94", keyType: "string", expiry: { state: "expires", milliseconds: "9223372036854775807" }, valueStatus: "available", valueBase64: "AP94" };
    native.mockResolvedValueOnce(result);
    expect(await new TauriKeyValueDatabaseAdapter().inspect(session, "AP94")).toEqual(result);
    expect(native).toHaveBeenCalledWith("inspect_local_key_value_database", { request: { session, keyBase64: "AP94" } });
  });

  it.each([
    { keyType: "none", expiry: { state: "missing" }, valueStatus: "missing" },
    { keyType: "list", expiry: { state: "persistent" }, valueStatus: "unsupported" },
  ])("retains non-string and missing key observations: %j", async (observation) => {
    const result = { ...session, keyBase64: "", valueBase64: null, ...observation };
    native.mockResolvedValueOnce(result);
    expect(await new TauriKeyValueDatabaseAdapter().inspect(session, "")).toEqual(result);
  });

  it.each([
    ["list", "list", ["AP94", ""]],
    ["set", "set", ["YQ=="]],
    ["hash", "hash", [["AP94", "Yg=="]]],
    ["zset", "sortedSet", [["Yg==", "-1.25"], ["YQ==", "inf"]]],
  ])("retains the bounded sample and binary parts of a %s", async (keyType, kind, entries) => {
    const result = { ...session, keyBase64: "", keyType, expiry: { state: "persistent" },
      valueBase64: null, valueStatus: "sampled", collectionSample: { kind, entries, limited: false } };
    native.mockResolvedValueOnce(result);
    expect(await new TauriKeyValueDatabaseAdapter().inspect(session, "")).toEqual(result);
  });

  it.each([
    { kind: "list", entries: [""], limited: true },
    { kind: "list", entries: Array(17).fill(""), limited: false },
    { kind: "list", entries: ["YR=="], limited: false },
    { kind: "list", entries: Array(9).fill("YWFh".repeat(2730)), limited: false },
    { kind: "hash", entries: [["YQ==", "Yg=="]], limited: false },
  ])("rejects an invalid or mismatched collection sample", async (collectionSample) => {
    native.mockResolvedValueOnce({ ...session, keyBase64: "", keyType: "list", expiry: { state: "persistent" },
      valueBase64: null, valueStatus: "sampled", collectionSample });
    await expect(new TauriKeyValueDatabaseAdapter().inspect(session, "")).rejects.toThrow();
  });

  it("rejects a sorted-set sample with a malformed score", async () => {
    native.mockResolvedValueOnce({ ...session, keyBase64: "", keyType: "zset", expiry: { state: "persistent" },
      valueBase64: null, valueStatus: "sampled", collectionSample: { kind: "sortedSet", entries: [["YQ==", "NaN"]], limited: false } });
    await expect(new TauriKeyValueDatabaseAdapter().inspect(session, "")).rejects.toThrow();
  });

  it.each([
    { keyBase64: "YQ==" }, { generation: 2 }, { keyType: "list" }, { valueBase64: "YR==" },
    { expiry: { state: "expires", milliseconds: "-3" } }, { expiry: { state: "expires", milliseconds: "9223372036854775808" } }, { valueStatus: "missing" },
  ])("rejects malformed or stale key inspection: %j", async (patch) => {
    native.mockResolvedValueOnce({ ...session, keyBase64: "AP94", keyType: "string", expiry: { state: "persistent" }, valueStatus: "available", valueBase64: "YQ==", ...patch });
    await expect(new TauriKeyValueDatabaseAdapter().inspect(session, "AP94")).rejects.toThrow();
  });

  it.each([
    { workspaceId: "other" }, { generation: 2 }, { sessionId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    { requestId: "old" }, { keysBase64: ["invalid!"] }, { keysBase64: ["YR=="] },
    { keysBase64: Array(257).fill("") }, { done: "yes" }, { pattern: "wrong*" },
  ])("rejects malformed or stale scan pages: %j", async (patch) => {
    native.mockResolvedValueOnce({ ...session, keysBase64: ["YQ=="], done: false, ...patch });
    await expect(new TauriKeyValueDatabaseAdapter().scan(session, false)).rejects.toThrow();
  });
});
