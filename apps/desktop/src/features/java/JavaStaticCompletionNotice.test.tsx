import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { JavaStaticCompletionResult } from "@ide/contracts";
import { JavaStaticCompletionNotice } from "./JavaStaticCompletionNotice";

const ready: JavaStaticCompletionResult = {
  status: "ready", incomplete: true,
  items: [{ label: "pending", detail: "String pending()", start: 5, end: 8 }],
};

function frame(notice: Parameters<typeof JavaStaticCompletionNotice>[0]["notice"]) {
  return <>
    <button type="button">Another workbench control</button>
    <JavaStaticCompletionNotice notice={notice} select={vi.fn()} dismiss={vi.fn()} />
  </>;
}

it("focuses the first proposal when focus remains in the completion notice", () => {
  const { rerender } = render(frame({ status: "loading" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  rerender(frame(ready));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "String pending()" }));
});

it("preserves focus that moved elsewhere while the provider was working", () => {
  const { rerender } = render(frame({ status: "loading" }));
  const other = screen.getByRole("button", { name: "Another workbench control" });
  other.focus();
  rerender(frame(ready));
  expect(document.activeElement).toBe(other);
});
