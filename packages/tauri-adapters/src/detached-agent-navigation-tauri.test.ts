import { beforeEach, expect, it, vi } from "vitest";
import { invokeTauri } from "./errors";
import { TauriDetachedAgentNavigationAdapter } from "./detached-agent-navigation-tauri";

const events = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: events.listen }));
vi.mock("./errors", () => ({ invokeTauri: vi.fn() }));
beforeEach(() => {
  vi.mocked(invokeTauri).mockReset();
  events.listen.mockReset();
});

it("sends the exact range and rejects fabricated success", async () => {
  const adapter = new TauriDetachedAgentNavigationAdapter();
  const range = { workspaceId: "a", path: "src/Main.java", startLine: 3, endLine: 4 };
  vi.mocked(invokeTauri).mockResolvedValueOnce("opened").mockResolvedValueOnce("unexpected");
  await expect(adapter.request(range)).resolves.toBe("opened");
  expect(invokeTauri).toHaveBeenCalledWith("request_detached_pi_navigation", range);
  await expect(adapter.request(range)).rejects.toThrow("invalid navigation result");
});

it("forwards only bounded numeric event identifiers", async () => {
  let event!: (event: { payload: unknown }) => void;
  events.listen.mockImplementation(async (_name, listener) => {
    event = listener;
    return () => {};
  });
  const listener = vi.fn();
  await new TauriDetachedAgentNavigationAdapter().subscribe(listener);
  event({ payload: "123" });
  event({ payload: "../1" });
  event({ payload: "9".repeat(21) });
  expect(listener).toHaveBeenCalledExactlyOnceWith("123");
});

it("rejects malformed or out-of-range claims", async () => {
  const adapter = new TauriDetachedAgentNavigationAdapter();
  vi.mocked(invokeTauri).mockResolvedValueOnce({
    workspaceId: "a",
    path: "f",
    startLine: 1,
    endLine: 2,
    remainingMs: 200,
  });
  await expect(adapter.claim("7")).resolves.toMatchObject({ workspaceId: "a", startLine: 1 });
  vi.mocked(invokeTauri).mockResolvedValueOnce({
    workspaceId: "a",
    path: "f",
    startLine: 2,
    endLine: 1,
    remainingMs: 200,
  });
  await expect(adapter.claim("7")).rejects.toThrow("Invalid navigation request");
});
