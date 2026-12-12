import { act, renderHook, waitFor } from "@testing-library/react";
import type {
  DetachedAgentNavigationPort,
  DetachedAgentNavigationRequest,
} from "@ide/web-core/ports";
import { expect, it, vi } from "vitest";
import { useDetachedAgentNavigation } from "./useDetachedAgentNavigation";

const request = {
  workspaceId: "a",
  path: "src/Main.java",
  startLine: 3,
  endLine: 4,
  remainingMs: 30_000,
};

function setup(initialWorkspace = "a") {
  let listener: (id: string) => void = () => {};
  let context = {
    workspaceId: initialWorkspace as string | null,
    generation: 1,
    isSwitching: false,
    isMetadataLoading: false,
  };
  const port: DetachedAgentNavigationPort = {
    request: vi.fn(),
    subscribe: vi.fn(async (next) => {
      listener = next;
      return () => {};
    }),
    claim: vi.fn(async () => request),
    validate: vi.fn(async () => {}),
    complete: vi.fn(async () => {}),
  };
  const validateRange = vi.fn(async () => true);
  const navigate = vi.fn(
    async (
      _request: DetachedAgentNavigationRequest,
      current: () => boolean,
      _signal: AbortSignal,
      beforeReveal: () => Promise<boolean>,
    ) => current() && (await beforeReveal()),
  );
  const switchWorkspace = vi.fn(async (workspaceId: string) => {
    context = { ...context, workspaceId, generation: context.generation + 1 };
  });
  const props = () => ({
    port,
    workspaceId: context.workspaceId,
    generation: context.generation,
    ready: true,
    getContext: () => context,
    switchWorkspace,
    validateRange,
    navigate,
  });
  const view = renderHook((input: ReturnType<typeof props>) => useDetachedAgentNavigation(input), {
    initialProps: props(),
  });
  return {
    port,
    view,
    validateRange,
    navigate,
    switchWorkspace,
    props,
    setContext: (next: typeof context) => {
      context = next;
    },
    emit: async (id = "1") => {
      await waitFor(() => expect(port.subscribe).toHaveBeenCalled());
      await act(async () => listener(id));
    },
  };
}

it("opens an authorized range in the existing workspace", async () => {
  const h = setup();
  await h.emit();
  await waitFor(() => expect(h.port.complete).toHaveBeenCalledWith("1", "opened"));
  expect(h.switchWorkspace).not.toHaveBeenCalled();
  expect(h.port.validate).toHaveBeenCalledWith("1");
  expect(h.validateRange).toHaveBeenCalledWith(request);
  expect(h.navigate).toHaveBeenCalledOnce();
});

it("uses the workspace controller before opening a range in another project", async () => {
  const h = setup("b");
  await h.emit();
  h.view.rerender(h.props());
  await waitFor(() => expect(h.port.complete).toHaveBeenCalledWith("1", "opened"));
  expect(h.switchWorkspace).toHaveBeenCalledWith("a");
  expect(h.navigate).toHaveBeenCalledOnce();
});

it("reports a blocked workspace change without opening or saving a buffer", async () => {
  const h = setup("b");
  h.switchWorkspace.mockRejectedValueOnce(
    new Error("Save modified files before switching workspaces."),
  );
  await h.emit();
  await waitFor(() => expect(h.port.complete).toHaveBeenCalledWith("1", "blocked"));
  expect(h.validateRange).not.toHaveBeenCalled();
  expect(h.navigate).not.toHaveBeenCalled();
});

it("retires an in-flight request after the workspace changes", async () => {
  const h = setup();
  let resolve!: () => void;
  vi.mocked(h.port.validate).mockReturnValueOnce(
    new Promise<void>((done) => {
      resolve = done;
    }),
  );
  await h.emit();
  await waitFor(() => expect(h.port.validate).toHaveBeenCalled());
  h.setContext({ workspaceId: "b", generation: 2, isSwitching: false, isMetadataLoading: false });
  h.view.rerender(h.props());
  await act(async () => resolve());
  await waitFor(() => expect(h.port.complete).toHaveBeenCalledWith("1", "unavailable"));
  expect(h.navigate).not.toHaveBeenCalled();
});

it("does not report success when the detached authority expires before reveal", async () => {
  const h = setup();
  vi.mocked(h.port.validate)
    .mockResolvedValueOnce()
    .mockRejectedValueOnce(new Error("attachment changed"));
  await h.emit();
  await waitFor(() => expect(h.port.complete).toHaveBeenCalledWith("1", "unavailable"));
  expect(h.navigate).toHaveBeenCalledOnce();
  expect(h.port.validate).toHaveBeenCalledTimes(2);
});

it("does not revive a request when the original workspace is reopened", async () => {
  const h = setup();
  let resolve!: (value: boolean) => void;
  h.validateRange.mockReturnValueOnce(
    new Promise<boolean>((done) => {
      resolve = done;
    }),
  );
  await h.emit();
  await waitFor(() => expect(h.validateRange).toHaveBeenCalled());
  h.setContext({ workspaceId: "b", generation: 2, isSwitching: false, isMetadataLoading: false });
  h.view.rerender(h.props());
  h.setContext({ workspaceId: "a", generation: 3, isSwitching: false, isMetadataLoading: false });
  h.view.rerender(h.props());
  await act(async () => resolve(true));
  await waitFor(() => expect(h.port.complete).toHaveBeenCalledWith("1", "unavailable"));
  expect(h.navigate).not.toHaveBeenCalled();
});

it("does not navigate after the main window unmounts during validation", async () => {
  const h = setup();
  let resolve!: () => void;
  vi.mocked(h.port.validate).mockReturnValueOnce(
    new Promise<void>((done) => {
      resolve = done;
    }),
  );
  await h.emit();
  await waitFor(() => expect(h.port.validate).toHaveBeenCalled());
  h.view.unmount();
  await act(async () => resolve());
  expect(h.navigate).not.toHaveBeenCalled();
  expect(h.port.complete).toHaveBeenCalledWith("1", "unavailable");
});

it("does not open a range after the request expires during a workspace switch", async () => {
  const h = setup("b");
  let resolve!: () => void;
  h.switchWorkspace.mockReturnValueOnce(
    new Promise<void>((done) => {
      resolve = done;
    }),
  );
  vi.mocked(h.port.claim).mockResolvedValueOnce({ ...request, remainingMs: 100 });
  await h.emit();
  expect(h.switchWorkspace).toHaveBeenCalledOnce();
  await waitFor(() => expect(h.port.complete).toHaveBeenCalledWith("1", "unavailable"));
  await act(async () => resolve());
  expect(h.navigate).not.toHaveBeenCalled();
});

it("refuses an unsafe path before attempting a workspace change", async () => {
  const h = setup("b");
  vi.mocked(h.port.claim).mockResolvedValueOnce({ ...request, path: "../other/file" });
  await h.emit();
  await waitFor(() => expect(h.port.complete).toHaveBeenCalledWith("1", "unavailable"));
  expect(h.switchWorkspace).not.toHaveBeenCalled();
  expect(h.navigate).not.toHaveBeenCalled();
});

it("reports an invalid claim without attempting navigation", async () => {
  const h = setup();
  vi.mocked(h.port.claim).mockRejectedValueOnce(new Error("invalid claim"));
  await h.emit();
  await waitFor(() => expect(h.port.complete).toHaveBeenCalledWith("1", "unavailable"));
  expect(h.navigate).not.toHaveBeenCalled();
});
