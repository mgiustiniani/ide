import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { KotlinSearchLocation } from "./KotlinSearchResultLink";
import { useKotlinUsageNavigation } from "./useKotlinUsageNavigation";

it("steps from the latest request and selects only a successfully opened result", async () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } };
  const locations: KotlinSearchLocation[] = ["First.kt", "Second.kt"].map(path => ({ path, range }));
  const finish: Array<(opened: boolean) => void> = [];
  const open = vi.fn((_location: KotlinSearchLocation) => new Promise<boolean>(resolve => finish.push(resolve)));
  const current = () => true;
  const hook = renderHook(({ results }) => useKotlinUsageNavigation(results, {
    enabled: true, isCurrent: current, open,
  }), { initialProps: { results: locations } });

  const first = hook.result.current.step(1);
  const second = hook.result.current.step(1);
  expect(open.mock.calls).toEqual([[locations[0]], [locations[1]]]);
  expect(hook.result.current.currentIndex).toBe(-1);
  await act(async () => { finish[1](true); await second; });
  expect(hook.result.current.currentIndex).toBe(1);
  await act(async () => { finish[0](true); await first; });
  expect(hook.result.current.currentIndex).toBe(1);

  const wrapped = hook.result.current.step(1);
  expect(open).toHaveBeenLastCalledWith(locations[0]);
  await act(async () => { finish[2](false); await wrapped; });
  expect(hook.result.current.currentIndex).toBe(1);

  hook.rerender({ results: [...locations] });
  expect(hook.result.current.currentIndex).toBe(-1);
});

it("leaves F4 available to dialogs and unrelated workbench controls", async () => {
  const location = { path: "Main.kt", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } };
  const results = [location];
  const open = vi.fn(async () => true);
  const isCurrent = () => true;
  function Fixture({ dialog }: { dialog: boolean }) {
    useKotlinUsageNavigation(results, { enabled: true, isCurrent, open });
    return <>
      <div className="monaco-editor"><textarea aria-label="Code" /></div>
      <button type="button">Other panel</button>
      {dialog && <div role="dialog" aria-label="Settings" />}
    </>;
  }
  const view = render(<Fixture dialog={false} />);
  const editor = screen.getByRole("textbox", { name: "Code" });
  expect(fireEvent.keyDown(screen.getByRole("button", { name: "Other panel" }), { key: "F4" })).toBe(true);
  expect(fireEvent.keyDown(editor, { key: "F4", altKey: true })).toBe(true);
  view.rerender(<Fixture dialog />);
  expect(fireEvent.keyDown(editor, { key: "F4" })).toBe(true);
  expect(open).not.toHaveBeenCalled();
  view.rerender(<Fixture dialog={false} />);
  await act(async () => {
    expect(fireEvent.keyDown(editor, { key: "F4" })).toBe(false);
  });
  expect(open).toHaveBeenCalledWith(location);
});
