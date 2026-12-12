import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TauriKeyValueDatabaseAdapter } from "./key-value-database-tauri";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const native = vi.mocked(invoke);
const session = { workspaceId: "one", generation: 1, sessionId: "0123456789abcdef0123456789abcdef", requestId: "open" };
const open = { ...session, trusted: true, port: 6379 };

beforeEach(() => native.mockReset());

describe("local key-value database adapter", () => {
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
    { keyBase64: "YQ==" }, { generation: 2 }, { keyType: "list" }, { valueBase64: "YR==" },
    { expiry: { state: "expires", milliseconds: "-3" } }, { expiry: { state: "expires", milliseconds: "9223372036854775808" } }, { valueStatus: "missing" },
  ])("rejects malformed or stale key inspection: %j", async (patch) => {
    native.mockResolvedValueOnce({ ...session, keyBase64: "AP94", keyType: "string", expiry: { state: "persistent" }, valueStatus: "available", valueBase64: "YQ==", ...patch });
    await expect(new TauriKeyValueDatabaseAdapter().inspect(session, "AP94")).rejects.toThrow();
  });

  it.each([
    { workspaceId: "other" }, { generation: 2 }, { sessionId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    { requestId: "old" }, { keysBase64: ["invalid!"] }, { keysBase64: ["YR=="] },
    { keysBase64: Array(257).fill("") }, { done: "yes" },
  ])("rejects malformed or stale scan pages: %j", async (patch) => {
    native.mockResolvedValueOnce({ ...session, keysBase64: ["YQ=="], done: false, ...patch });
    await expect(new TauriKeyValueDatabaseAdapter().scan(session, false)).rejects.toThrow();
  });
});
