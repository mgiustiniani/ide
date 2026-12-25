import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DesktopToolWindows, type DesktopToolWindow } from "./DesktopToolWindows";

it("preserves retained tool contents and remounts tools that are only shown when selected", () => {
  const tools: DesktopToolWindow[] = [
    { tab: { id: "request", label: "Request" }, content: <input aria-label="Request draft" /> },
    { tab: { id: "data", label: "Data" }, content: <input aria-label="Data filter" />, retainWhenInactive: true },
  ];
  const activate = vi.fn();
  const { rerender } = render(<DesktopToolWindows tools={tools} activeId="data" activate={activate} />);
  const filter = screen.getByRole<HTMLInputElement>("textbox", { name: "Data filter" });
  fireEvent.change(filter, { target: { value: "users" } });
  fireEvent.click(screen.getByRole("tab", { name: "Request" }));
  expect(activate).toHaveBeenCalledExactlyOnceWith("request");

  rerender(<DesktopToolWindows tools={tools} activeId="request" activate={activate} />);
  expect(screen.queryByRole("textbox", { name: "Data filter" })).toBeNull();
  const draft = screen.getByRole<HTMLInputElement>("textbox", { name: "Request draft" });
  fireEvent.change(draft, { target: { value: "GET /status" } });

  rerender(<DesktopToolWindows tools={tools} activeId="data" activate={activate} />);
  expect(screen.getByRole("textbox", { name: "Data filter" })).toBe(filter);
  expect(filter.value).toBe("users");
  expect(draft.isConnected).toBe(false);
  rerender(<DesktopToolWindows tools={tools} activeId="request" activate={activate} />);
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Request draft" }).value).toBe("");
});

it("keeps opened tools hidden through collapse and defers unopened tools", () => {
  const data = vi.fn((visible: boolean) => <input aria-label="Data draft" data-shown={visible} />);
  const tools: DesktopToolWindow[] = [
    { tab: { id: "terminal", label: "Terminal" }, content: <p>Terminal view</p> },
    { tab: { id: "data", label: "Data" }, content: data, retainWhenInactive: true },
  ];
  const activate = vi.fn();
  const view = (activeId: string, visible: boolean) => (
    <DesktopToolWindows tools={tools} activeId={activeId} activate={activate} visible={visible} />
  );
  const { rerender } = render(view("terminal", true));
  expect(data).not.toHaveBeenCalled();
  rerender(view("terminal", false));
  expect(screen.queryByText("Terminal view")).toBeNull();
  rerender(view("data", true));
  const draft = screen.getByRole<HTMLInputElement>("textbox", { name: "Data draft" });
  fireEvent.change(draft, { target: { value: "SELECT name FROM notes" } });
  rerender(view("data", false));
  expect(screen.queryByRole("textbox", { name: "Data draft" })).toBeNull();
  expect(draft.isConnected).toBe(true);
  expect(draft.getAttribute("data-shown")).toBe("false");
  rerender(view("data", true));
  expect(screen.getByRole("textbox", { name: "Data draft" })).toBe(draft);
  expect(draft.value).toBe("SELECT name FROM notes");
  expect(draft.getAttribute("data-shown")).toBe("true");
});
