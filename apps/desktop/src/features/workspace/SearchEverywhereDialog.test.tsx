import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { JavaWorkspaceSymbolsResponse, KotlinWorkspaceSymbolResult, WorkspaceFileSearchResult } from "@ide/contracts";
import { KotlinCompilerSettingsRequiredError, KotlinProjectJdkRequiredError } from "@ide/contracts";
import type { CommandPaletteCommand } from "@ide/ui";
import type { JavaProjectTextSearchSnapshot } from "../refactorkit-java-project-model/useJavaProjectTextSearchController";
import { SearchEverywhereDialog } from "./SearchEverywhereDialog";

const files: WorkspaceFileSearchResult = {
  files: [{ name: "Widget.java", path: "app/src/main/java/example/Widget.java" }],
  truncated: false,
  partial: false,
};

const symbols: JavaWorkspaceSymbolsResponse = {
  ok: true,
  requestId: "symbols-1",
  result: {
    provider: "jdt.ls",
    providerVersion: "1",
    workspaceId: "workspace-one",
    generation: 7,
    symbols: [
      {
        name: "Widget",
        kind: "class",
        path: "app/src/main/java/example/Widget.java",
        containerName: "example",
        range: {
          start: { line: 3, character: 4 },
          end: { line: 3, character: 10 },
        },
      },
    ],
    isTruncated: false,
  },
};

const text: JavaProjectTextSearchSnapshot = {
  matches: [
    {
      path: "app/src/main/java/example/Widget.java",
      line: 4,
      column: 5,
      snippet: "class Widget {}",
    },
  ],
  scannedFiles: 1,
  skippedFiles: 0,
  searchedDraftFiles: 0,
  skippedDraftFiles: 0,
  truncated: false,
  hasSearched: true,
  isBusy: false,
  error: null,
};

const kotlinResult: KotlinWorkspaceSymbolResult = {
  requestId: "kotlin-1",
  complete: false,
  truncated: false,
  total: 1,
  unownedFiles: 0,
  omittedSourceSets: [{
    buildModelProviderId: "maven-effective-v1", moduleId: "app", sourceSetId: "test",
    sourceSetKind: "test", code: "kotlin.compilerErrors",
  }],
  symbols: [{
    id: "widget",
    name: "Widget",
    kind: "class",
    location: {
      path: "app/src/main/kotlin/example/Widget.kt",
      range: { start: { line: 2, character: 15 }, end: { line: 2, character: 21 } },
    },
    contentSha256: "a".repeat(64),
    sourceSet: { buildModelProviderId: "maven-effective-v1", moduleId: "app", sourceSetId: "main", sourceSetKind: "main" },
  }],
};

function renderSearch(
  overrides: Partial<React.ComponentProps<typeof SearchEverywhereDialog>> = {},
) {
  const commands: CommandPaletteCommand[] = [
    { id: "widget.command", label: "Widget command", category: "Workbench", run: vi.fn() },
  ];
  const onOpenFile = vi.fn(async () => undefined);
  const onNavigate = vi.fn(async () => undefined);
  const onClose = vi.fn();
  const view = render(
    <SearchEverywhereDialog
      commands={commands}
      enabled
      javaSymbolSearchAvailable
      onClose={onClose}
      onNavigate={onNavigate}
      onOpen={vi.fn()}
      onOpenFile={onOpenFile}
      open
      searchFiles={vi.fn(async () => files)}
      searchJavaSymbols={vi.fn(async () => symbols)}
      searchProjectText={vi.fn(async () => text)}
      workspaceGeneration={7}
      {...overrides}
    />,
  );
  return { ...view, onClose, onNavigate, onOpenFile, commands };
}

describe("SearchEverywhereDialog", () => {
  it("adds partial Kotlin results on explicit request and opens them through the verified source", async () => {
    const kotlinSymbols = {
      search: vi.fn(async (_query: string, _signal: AbortSignal) => kotlinResult),
      open: vi.fn(async () => undefined),
      recover: vi.fn(),
    };
    const { onClose, onNavigate } = renderSearch({ kotlinSymbols });
    const input = screen.getByRole("combobox", { name: /Java and Kotlin symbols/ });
    fireEvent.change(input, { target: { value: "  Widget  " } });
    await screen.findByRole("option", { name: /Java symbol: Widget/ });
    expect(kotlinSymbols.search).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Search Kotlin Symbols" }));
    const symbol = await screen.findByRole("option", { name: /Kotlin symbol: Widget.*MAIN.*Widget\.kt/ });
    expect(screen.getByText(/Kotlin symbol results are partial.*1 source sets omitted/)).toBeTruthy();
    expect(screen.getByRole("option", { name: /Java symbol: Widget/ })).toBeTruthy();
    fireEvent.click(symbol);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    const [query, signal] = kotlinSymbols.search.mock.calls[0];
    expect(query).toBe("Widget");
    expect(kotlinSymbols.open).toHaveBeenCalledWith(kotlinResult.symbols[0], signal);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it.each(["default", "keyboard"] as const)("keeps the %s selection when Kotlin results arrive before it", async selection => {
    let resolve!: (result: KotlinWorkspaceSymbolResult) => void;
    const kotlinSymbols = {
      search: vi.fn(() => new Promise<KotlinWorkspaceSymbolResult>(complete => { resolve = complete; })),
      open: vi.fn(async () => undefined),
      recover: vi.fn(),
    };
    const { onNavigate } = renderSearch(selection === "default"
      ? { kotlinSymbols, commands: [], javaSymbolSearchAvailable: false,
        searchFiles: vi.fn(async () => ({ ...files, files: [] })) }
      : { kotlinSymbols });
    const input = screen.getByRole("combobox", { name: /Java and Kotlin symbols/ });
    fireEvent.change(input, { target: { value: "Widget" } });
    const match = await screen.findByRole("option", { name: /Project text: class Widget/ });
    fireEvent.click(screen.getByRole("button", { name: "Search Kotlin Symbols" }));
    if (selection === "keyboard") fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(match.getAttribute("aria-selected")).toBe("true");

    await act(async () => resolve(kotlinResult));
    await screen.findByRole("option", { name: /Kotlin symbol: Widget/ });
    expect(match.getAttribute("aria-selected")).toBe("true");
    expect(input.getAttribute("aria-activedescendant")).toBe(match.id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(text.matches[0].path,
      { kind: "point", line: 4, column: 5 }, 7);
    expect(kotlinSymbols.open).not.toHaveBeenCalled();
  });

  it("requires a new selection when the selected Kotlin result is withdrawn", async () => {
    const kotlinSymbols = {
      search: vi.fn().mockResolvedValueOnce(kotlinResult).mockImplementationOnce(() => new Promise(() => {})),
      open: vi.fn(async () => undefined),
      recover: vi.fn(),
    };
    const { commands, onClose, onNavigate, onOpenFile } = renderSearch({ kotlinSymbols });
    const input = screen.getByRole("combobox", { name: /Java and Kotlin symbols/ });
    fireEvent.change(input, { target: { value: "Widget" } });
    await screen.findByRole("option", { name: /Project text: class Widget/ });
    const search = screen.getByRole("button", { name: "Search Kotlin Symbols" });
    fireEvent.click(search);
    fireEvent.mouseEnter(await screen.findByRole("option", { name: /Kotlin symbol: Widget/ }));

    fireEvent.click(search);
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();
    expect(kotlinSymbols.open).not.toHaveBeenCalled();
    expect(commands[0].run).not.toHaveBeenCalled();
    expect(onOpenFile).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(text.matches[0].path,
      { kind: "point", line: 4, column: 5 }, 7);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("cancels the Kotlin search and discards its reply when the query changes", async () => {
    let resolve!: (result: KotlinWorkspaceSymbolResult) => void;
    const kotlinSymbols = {
      search: vi.fn((_query: string, _signal: AbortSignal) =>
        new Promise<KotlinWorkspaceSymbolResult>(complete => { resolve = complete; })),
      open: vi.fn(async () => undefined),
      recover: vi.fn(),
    };
    renderSearch({ kotlinSymbols });
    const input = screen.getByRole("combobox", { name: /Java and Kotlin symbols/ });
    fireEvent.change(input, { target: { value: "Widget" } });
    fireEvent.click(screen.getByRole("button", { name: "Search Kotlin Symbols" }));
    const signal = kotlinSymbols.search.mock.calls[0][1];
    fireEvent.change(input, { target: { value: "Another" } });
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(kotlinResult));
    expect(screen.queryByRole("option", { name: /Kotlin symbol: Widget/ })).toBeNull();
  });

  it.each([
    [new KotlinCompilerSettingsRequiredError("Configure Kotlin first"), "Open Kotlin compiler settings", "compiler"],
    [new KotlinProjectJdkRequiredError("Select the project JDK"), "Open Java Project", "jdk"],
  ])("opens the recovery action for %s", async (error, label, target) => {
    const recover = vi.fn();
    const { onClose } = renderSearch({ kotlinSymbols: {
      search: vi.fn(async () => { throw error; }),
      open: vi.fn(async () => undefined),
      recover,
    } });
    fireEvent.change(screen.getByRole("combobox", { name: /Java and Kotlin symbols/ }),
      { target: { value: "Widget" } });
    fireEvent.click(screen.getByRole("button", { name: "Search Kotlin Symbols" }));
    fireEvent.click(await screen.findByRole("button", { name: label }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(recover).toHaveBeenCalledExactlyOnceWith(target);
  });

  it("combines available commands, workspace files, Java symbols, and project text", async () => {
    const { onClose, onNavigate } = renderSearch();
    const input = screen.getByRole("combobox", {
      name: "Search commands, files, Java symbols, and project text",
    });
    fireEvent.change(input, { target: { value: "Widget" } });

    await screen.findByRole("option", { name: /Command: Widget command/ });
    await screen.findByRole("option", { name: /File: Widget\.java/ });
    const symbol = await screen.findByRole("option", { name: /Java symbol: Widget/ });
    await screen.findByRole("option", { name: /Project text: class Widget/ });

    fireEvent.click(symbol);
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith(
        "app/src/main/java/example/Widget.java",
        {
          kind: "range",
          range: {
            start: { line: 3, character: 4 },
            end: { line: 3, character: 10 },
          },
        },
        7,
      ),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("does not display a file result returned for a previous workspace generation", async () => {
    let resolveOldSearch!: (result: WorkspaceFileSearchResult) => void;
    const searchFiles = vi.fn((_query: string, generation: number) => {
      if (generation === 7)
        return new Promise<WorkspaceFileSearchResult>((resolve) => {
          resolveOldSearch = resolve;
        });
      return new Promise<WorkspaceFileSearchResult>(() => {});
    });
    const props = {
      commands: [],
      enabled: true,
      javaSymbolSearchAvailable: false,
      onClose: vi.fn(),
      onNavigate: vi.fn(async () => undefined),
      onOpen: vi.fn(),
      onOpenFile: vi.fn(async () => undefined),
      open: true,
      searchFiles,
      searchJavaSymbols: vi.fn(async () => symbols),
      searchProjectText: vi.fn(async () => text),
      workspaceGeneration: 7,
    } satisfies React.ComponentProps<typeof SearchEverywhereDialog>;
    const view = render(<SearchEverywhereDialog {...props} />);
    fireEvent.change(
      screen.getByRole("combobox", {
        name: "Search commands, files, Java symbols, and project text",
      }),
      { target: { value: "Widget" } },
    );
    await waitFor(() => expect(searchFiles).toHaveBeenCalledWith("Widget", 7));

    view.rerender(<SearchEverywhereDialog {...props} workspaceGeneration={8} />);
    resolveOldSearch(files);

    await waitFor(() =>
      expect(screen.queryByRole("option", { name: /File: Widget\.java/ })).toBeNull(),
    );
  });

  it("cancels the previous Java symbol request when the search query changes", async () => {
    const searchJavaSymbols = vi.fn(
      (_query: string, _signal?: AbortSignal) =>
        new Promise<JavaWorkspaceSymbolsResponse>(() => undefined),
    );
    renderSearch({ searchJavaSymbols });
    const input = screen.getByRole("combobox", {
      name: "Search commands, files, Java symbols, and project text",
    });
    fireEvent.change(input, { target: { value: "Widget" } });
    await waitFor(() => expect(searchJavaSymbols).toHaveBeenCalledOnce());
    const firstSignal = searchJavaSymbols.mock.calls[0]?.[1];
    expect(firstSignal?.aborted).toBe(false);

    fireEvent.change(input, { target: { value: "Gadget" } });

    expect(firstSignal?.aborted).toBe(true);
  });

  it("opens with Ctrl/Cmd+Shift+E and leaves other text fields alone", () => {
    const onOpen = vi.fn();
    const onClose = vi.fn();
    const props = {
      commands: [],
      enabled: true,
      javaSymbolSearchAvailable: false,
      onClose,
      onNavigate: vi.fn(async () => undefined),
      onOpen,
      onOpenFile: vi.fn(async () => undefined),
      open: false,
      searchFiles: vi.fn(async () => files),
      searchJavaSymbols: vi.fn(async () => symbols),
      searchProjectText: vi.fn(async () => text),
      workspaceGeneration: 7,
    } satisfies React.ComponentProps<typeof SearchEverywhereDialog>;
    render(<SearchEverywhereDialog {...props} />);

    fireEvent.keyDown(window, { key: "e", ctrlKey: true, shiftKey: true });
    expect(onOpen).toHaveBeenCalledOnce();

    const textInput = document.createElement("input");
    document.body.append(textInput);
    fireEvent.keyDown(textInput, { key: "e", ctrlKey: true, shiftKey: true });
    expect(onOpen).toHaveBeenCalledOnce();
    textInput.remove();

    const editor = document.createElement("div");
    editor.className = "monaco-editor";
    const editorInput = document.createElement("textarea");
    editor.append(editorInput);
    document.body.append(editor);
    fireEvent.keyDown(editorInput, { key: "e", ctrlKey: true, shiftKey: true });
    expect(onOpen).toHaveBeenCalledTimes(2);
    editor.remove();
  });
});
