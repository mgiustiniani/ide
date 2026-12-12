import { afterEach, describe, expect, it, vi } from "vitest";
import { scheduleRevealFrame } from "./scheduleRevealFrame";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("scheduleRevealFrame", () => {
  it("runs only once when a delayed frame follows the timer", () => {
    vi.useFakeTimers();
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frame = callback; return 1; });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const callback = vi.fn();
    scheduleRevealFrame(callback);

    vi.advanceTimersByTime(50);
    frame?.(0);
    expect(callback).toHaveBeenCalledOnce();
  });

  it("does not run either callback after cancellation", () => {
    vi.useFakeTimers();
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frame = callback; return 1; });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const callback = vi.fn();
    const cancel = scheduleRevealFrame(callback);

    cancel();
    frame?.(0);
    vi.advanceTimersByTime(50);
    expect(callback).not.toHaveBeenCalled();
  });

  it("clears the fallback after the frame runs", () => {
    vi.useFakeTimers();
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frame = callback; return 1; });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const callback = vi.fn();
    scheduleRevealFrame(callback);

    frame?.(0);
    vi.advanceTimersByTime(50);
    expect(callback).toHaveBeenCalledOnce();
  });
});
