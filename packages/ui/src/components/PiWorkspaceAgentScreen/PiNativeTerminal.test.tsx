import { act, render } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  instance: null as any,
  keyHandler: null as ((event: KeyboardEvent) => boolean) | null,
  dataHandler: null as ((data: string) => void) | null,
  resizeHandler: null as ((size: { cols: number; rows: number }) => void) | null,
  marker: "",
}));

vi.mock("@xterm/xterm", () => ({
  Terminal: vi.fn(() => {
    let node: HTMLElement | null = null;
    const instance = {
      options: { disableStdin: false },
      loadAddon: vi.fn(),
      open: vi.fn((host: HTMLElement) => {
        if (!harness.marker) return;
        node = document.createElement("span");
        node.textContent = harness.marker;
        host.appendChild(node);
      }),
      write: vi.fn(),
      reset: vi.fn(),
      dispose: vi.fn(() => node?.remove()),
      attachCustomKeyEventHandler: vi.fn((handler: (event: KeyboardEvent) => boolean) => {
        harness.keyHandler = handler;
      }),
      onData: vi.fn((handler: (data: string) => void) => {
        harness.dataHandler = handler;
        return { dispose: vi.fn() };
      }),
      onResize: vi.fn((handler: (size: { cols: number; rows: number }) => void) => {
        harness.resizeHandler = handler;
        return { dispose: vi.fn() };
      }),
    };
    harness.instance = instance;
    return instance;
  }),
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: vi.fn(() => ({ fit: vi.fn() })),
}));

import { PiNativeTerminal } from "./PiNativeTerminal";

describe("PiNativeTerminal", () => {
  beforeEach(() => {
    harness.instance = null;
    harness.keyHandler = null;
    harness.dataHandler = null;
    harness.resizeHandler = null;
    harness.marker = "";
  });

  it("forwards xterm data, paste, ANSI transport, and exact modified Enter sequences", () => {
    let feedListener: ((event: any) => void) | null = null;
    const unsubscribe = vi.fn();
    const onData = vi.fn();
    const onResize = vi.fn();
    render(
      <PiNativeTerminal
        feed={{
          subscribe(listener) {
            feedListener = listener;
            return unsubscribe;
          },
        }}
        isRunning
        onData={onData}
        onResize={onResize}
      />,
    );

    expect(harness.instance.open).toHaveBeenCalled();
    act(() => harness.dataHandler?.("pasted text\u001b[31m"));
    expect(onData).toHaveBeenCalledWith("pasted text\u001b[31m");

    const shiftEnter = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true });
    const altEnter = new KeyboardEvent("keydown", { key: "Enter", altKey: true });
    expect(harness.keyHandler?.(shiftEnter)).toBe(false);
    expect(harness.keyHandler?.(altEnter)).toBe(false);
    expect(onData).toHaveBeenNthCalledWith(2, "\u001b[13;2u");
    expect(onData).toHaveBeenNthCalledWith(3, "\u001b[13;3u");

    act(() => harness.resizeHandler?.({ cols: 91, rows: 41 }));
    expect(onResize).toHaveBeenCalledWith(91, 41);

    const bytes = new Uint8Array([0x1b, 0x5b, 0x32, 0x4a]);
    act(() => {
      feedListener?.({
        kind: "reset",
        workspaceId: "workspace-a",
        processGeneration: 1,
        sequence: 1,
        data: bytes,
      });
    });
    expect(harness.instance.reset).toHaveBeenCalledOnce();
    expect(harness.instance.write).toHaveBeenCalledWith(bytes);
  });

  it("disables stdin for a stopped process without synthesizing terminal content", () => {
    const feed = { subscribe: vi.fn(() => vi.fn()) };
    const { rerender } = render(
      <PiNativeTerminal feed={feed} isRunning onData={vi.fn()} onResize={vi.fn()} />,
    );
    expect(harness.instance.options.disableStdin).toBe(false);
    expect(harness.instance.write).not.toHaveBeenCalled();

    rerender(
      <PiNativeTerminal feed={feed} isRunning={false} onData={vi.fn()} onResize={vi.fn()} />,
    );
    expect(harness.instance.options.disableStdin).toBe(true);
    expect(harness.instance.write).not.toHaveBeenCalled();
  });

  it("retains the last accepted PTY size through a transient one-row viewport", () => {
    const onResize = vi.fn();
    render(<PiNativeTerminal feed={{ subscribe: () => () => {} }} isRunning
      onData={vi.fn()} onResize={onResize} />);

    act(() => harness.resizeHandler?.({ cols: 90, rows: 35 }));
    act(() => {
      harness.resizeHandler?.({ cols: 90, rows: 1 });
      harness.resizeHandler?.({ cols: 1, rows: 35 });
      harness.resizeHandler?.({ cols: 501, rows: 35 });
    });
    expect(onResize).toHaveBeenCalledExactlyOnceWith(90, 35);
    act(() => harness.resizeHandler?.({ cols: 72, rows: 26 }));
    expect(onResize).toHaveBeenNthCalledWith(2, 72, 26);
  });

  it("removes the prior feed's terminal before a changed view is painted", () => {
    const observations: string[] = [];
    const Probe = () => {
      useLayoutEffect(() => {
        const host = document.querySelector<HTMLElement>('[data-pi-native-terminal="true"]');
        observations.push(host && getComputedStyle(host).visibility !== "hidden" ? host.textContent ?? "" : "");
      });
      return null;
    };
    const firstFeed = { subscribe: vi.fn(() => vi.fn()) };
    const nextFeed = { subscribe: vi.fn(() => vi.fn()) };
    const view = (feed: typeof firstFeed) => <>
      <PiNativeTerminal feed={feed} isRunning onData={vi.fn()} onResize={vi.fn()} />
      <Probe />
    </>;
    harness.marker = "workspace-a-private-output";
    const rendered = render(view(firstFeed));
    expect(document.body.textContent).toContain("workspace-a-private-output");
    harness.marker = "workspace-b-output";
    rendered.rerender(view(nextFeed));
    expect(observations.at(-1)).not.toContain("workspace-a-private-output");
  });
});
