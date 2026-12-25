import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { LocalModelHealthIndicator } from "./LocalModelHealthIndicator";

beforeEach(() => {
  window.localStorage.clear();
});

it("checks loopback Synapse-LIE only on explicit click and reports online models", async () => {
  const inspect = vi.fn(async () => ["local/qwen-coder", "local/llama-3"]);
  render(<LocalModelHealthIndicator disabled={false} inspect={inspect} />);

  expect(inspect).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Synapse-LIE loopback port"), {
    target: { value: "9400" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Check endpoint" }));
  });

  expect(inspect).toHaveBeenCalledWith(9400);
  expect(screen.getByRole("status").textContent).toContain("Online · 2 models");
  expect(screen.getByRole("status").textContent).toContain("local/qwen-coder");
});

it("reports offline endpoints honestly without faking availability", async () => {
  const inspect = vi.fn(async () => {
    throw new Error("The local model endpoint did not respond.");
  });
  render(<LocalModelHealthIndicator disabled={false} inspect={inspect} />);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Check endpoint" }));
  });

  expect(screen.getByRole("alert").textContent).toContain("Unavailable on 127.0.0.1:8000");
  expect(screen.getByRole("alert").textContent).toContain("did not respond");
});
