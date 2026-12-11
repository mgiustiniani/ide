import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { KotlinWorkspaceSymbol, KotlinWorkspaceSymbolResult } from "@ide/contracts";
import { KotlinWorkspaceSymbolsPanel } from "./KotlinWorkspaceSymbolsPanel";

const symbols: KotlinWorkspaceSymbol[] = ["First", "Second", "Third"].map(name => ({
  id: name,
  name,
  kind: "class",
  contentSha256: "a".repeat(64),
  location: {
    path: `app/src/main/kotlin/${name}.kt`,
    range: { start: { line: 0, character: 6 }, end: { line: 0, character: 6 + name.length } },
  },
  sourceSet: { buildModelProviderId: "gradle-effective-v1", moduleId: ":app", sourceSetId: "main", sourceSetKind: "main" },
}));
const response: KotlinWorkspaceSymbolResult = {
  requestId: "symbols", complete: true, truncated: false, total: symbols.length, omittedSourceSets: [], unownedFiles: 0, symbols,
};

async function findResults(open: (symbol: KotlinWorkspaceSymbol, signal: AbortSignal) => Promise<void>) {
  const search = vi.fn(async () => response);
  const user = userEvent.setup();
  render(<KotlinWorkspaceSymbolsPanel focusSearch search={search} open={open} recover={vi.fn()} />);
  const input = screen.getByRole("searchbox", { name: "Kotlin symbol name" });
  expect(document.activeElement).toBe(input);
  await user.keyboard("Symbol{Enter}");
  const first = await screen.findByRole("button", { name: /^First\b/ });
  const second = screen.getByRole("button", { name: /^Second\b/ });
  const third = screen.getByRole("button", { name: /^Third\b/ });
  return { user, input, search, first, second, third };
}

it("traverses the returned Kotlin declarations and opens the focused result with Enter", async () => {
  const open = vi.fn(async (_symbol: KotlinWorkspaceSymbol, _signal: AbortSignal) => undefined);
  const { user, input, search, first, second, third } = await findResults(open);
  await user.keyboard("{ArrowDown}");
  expect(document.activeElement).toBe(first);
  await user.keyboard("{End}");
  expect(document.activeElement).toBe(third);
  await user.keyboard("{ArrowUp}");
  expect(document.activeElement).toBe(second);
  await user.keyboard("{Home}{ArrowUp}");
  expect(document.activeElement).toBe(input);
  await user.keyboard("{ArrowUp}");
  expect(document.activeElement).toBe(third);
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(input);
  expect(input).toHaveProperty("value", "Symbol");
  await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
  expect(open).toHaveBeenCalledExactlyOnceWith(symbols[1], expect.any(AbortSignal));
  expect(search).toHaveBeenCalledExactlyOnceWith("Symbol", expect.any(AbortSignal));
});

it("cancels a superseded declaration without showing its late failure", async () => {
  let rejectFirst!: (error: Error) => void;
  const firstOpen = new Promise<void>((_resolve, reject) => { rejectFirst = reject; });
  const open = vi.fn<(_symbol: KotlinWorkspaceSymbol, _signal: AbortSignal) => Promise<void>>()
    .mockImplementationOnce(() => firstOpen)
    .mockImplementationOnce(async () => { throw new Error("The second file changed."); });
  const { user, first, second } = await findResults(open);
  await user.click(first);
  const firstSignal = open.mock.calls[0][1];
  await user.click(second);
  expect(firstSignal.aborted).toBe(true);
  await screen.findByText("The second file changed.");
  await act(async () => rejectFirst(new Error("An older request failed.")));
  expect(screen.queryByText("An older request failed.")).toBeNull();
  expect(screen.getByRole("alert").textContent).toBe("The second file changed.");
});
