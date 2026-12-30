// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoToLineDialog, parseGoToLineSpec } from "./GoToLineDialog";

afterEach(() => {
  cleanup();
});

describe("GoToLineDialog", () => {
  it("parses line and line:column specifications accurately", () => {
    expect(parseGoToLineSpec("42")).toEqual({ line: 42, column: 1 });
    expect(parseGoToLineSpec(" 18 : 5 ")).toEqual({ line: 18, column: 5 });
    expect(parseGoToLineSpec("0")).toBeNull();
    expect(parseGoToLineSpec("12:0")).toBeNull();
    expect(parseGoToLineSpec("abc")).toBeNull();
  });

  it("validates user input and submits line and column to onGoTo", () => {
    const onGoTo = vi.fn();
    const onClose = vi.fn();

    render(
      <GoToLineDialog
        filePath="src/App.java"
        currentLine={10}
        currentColumn={3}
        onGoTo={onGoTo}
        onClose={onClose}
      />,
    );

    const input = screen.getByLabelText("Line[:Column]") as HTMLInputElement;
    expect(input.value).toBe("10:3");

    fireEvent.change(input, { target: { value: "invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(screen.getByRole("alert").textContent).toContain("Enter a positive line number");
    expect(onGoTo).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "55:12" } });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(onGoTo).toHaveBeenCalledWith(55, 12);
    expect(onClose).toHaveBeenCalledOnce();
  });
});
