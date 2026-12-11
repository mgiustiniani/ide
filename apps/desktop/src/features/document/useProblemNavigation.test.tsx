import { act, render, renderHook } from "@testing-library/react";
import type { ProblemItem } from "@ide/ui";
import { expect, it, vi } from "vitest";
import { stepProblem, useProblemNavigation } from "./useProblemNavigation";

const problem = (filePath: string, line: number, character = 0): ProblemItem => ({
  filePath, provider: "Kotlin compiler", severity: "error", message: "Unresolved reference",
  range: { start: { line, character }, end: { line, character: character + 4 } },
});
const first = problem("src/A.kt", 2);
const second = problem("src/A.kt", 5);
const third = problem("src/B.kt", 1);
const items = [third, second, first];

it("follows the cursor in source order across files and wraps", () => {
  expect(stepProblem(items, 1, { path: "src/A.kt", position: { line: 4, character: 1 } })).toBe(second);
  expect(stepProblem(items, -1, { path: "src/A.kt", position: { line: 4, character: 1 } })).toBe(first);
  expect(stepProblem(items, 1, { path: "src/A.kt", position: second.range.end }, second)).toBe(third);
  expect(stepProblem(items, 1, { path: "src/B.kt", position: third.range.end }, third)).toBe(first);
  expect(stepProblem(items, -1, { path: "src/A.kt", position: first.range.end }, first)).toBe(third);
  expect(stepProblem([], 1)).toBeUndefined();
});

it("visits a location once when multiple providers report it and handles touching ranges", () => {
  const touching = problem(first.filePath, first.range.start.line, first.range.end.character);
  const duplicate = { ...first, provider: "Another compiler" };
  const cursor = { path: first.filePath, position: first.range.end };
  expect(stepProblem([first, duplicate, touching], 1, cursor, first)).toBe(touching);
  expect(stepProblem([first, duplicate, touching], -1, { ...cursor, position: touching.range.end }, touching)).toBe(first);
});

it("handles the editor and Problems keys, defers to dialogs, and ignores repeated or modified presses", async () => {
  const navigate = vi.fn(async () => true);
  renderHook(() => useProblemNavigation({ scope: "workspace:1", items, getCursor: () => undefined, navigate }));
  const { getByTestId, rerender } = render(<>
    <div className="monaco-editor"><textarea data-testid="editor" /></div>
    <div data-testid="problems-scroll-region"><button data-testid="problem" /></div>
    <input data-testid="input" />
  </>);
  const press = async (target: string, init?: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { key: "F8", bubbles: true, cancelable: true, ...init });
    await act(async () => { getByTestId(target).dispatchEvent(event); });
    return event.defaultPrevented;
  };
  expect(await press("editor")).toBe(true);
  expect(await press("problem", { shiftKey: true })).toBe(true);
  expect(await press("input")).toBe(false);
  expect(await press("editor", { ctrlKey: true })).toBe(false);
  expect(await press("editor", { repeat: true })).toBe(false);
  rerender(<>
    <div className="monaco-editor"><textarea data-testid="editor" /></div>
    <div role="dialog" />
  </>);
  expect(await press("editor")).toBe(false);
  expect(navigate.mock.calls).toEqual([[first], [third]]);
});
