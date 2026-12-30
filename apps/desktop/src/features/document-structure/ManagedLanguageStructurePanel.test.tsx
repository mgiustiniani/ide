import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  LanguageDocumentSymbolsResult,
  LanguageWorkspaceSymbolsResult,
} from "@ide/contracts";
import {
  ManagedLanguageStructurePanel,
  managedLanguageStructureView,
} from "./ManagedLanguageStructurePanel";
import { structureActivity } from "./structureActivity";
import { managedLanguageSymbolSource } from "../workspace/workbenchSearchSources";
import { collectManagedUnsavedOverlays } from "../refactorkit/managedLanguageOverlays";

afterEach(() => {
  cleanup();
});

const SAMPLE_GO_SYMBOLS: LanguageDocumentSymbolsResult = {
  languageId: "go",
  provider: "gopls",
  file: "pkg/calc.go",
  symbols: [
    {
      name: "Calculator",
      kind: "Struct",
      detail: "struct",
      range: { startLine: 2, startCharacter: 0, endLine: 14, endCharacter: 1 },
      selectionRange: { startLine: 2, startCharacter: 5, endLine: 2, endCharacter: 15 },
      children: [
        {
          name: "Offset",
          kind: "Field",
          detail: "int",
          range: { startLine: 3, startCharacter: 2, endLine: 3, endCharacter: 12 },
          selectionRange: { startLine: 3, startCharacter: 2, endLine: 3, endCharacter: 8 },
          children: [],
        },
        {
          name: "ComputeSum",
          kind: "Method",
          detail: "func(a int, b int) int",
          range: { startLine: 6, startCharacter: 0, endLine: 8, endCharacter: 1 },
          selectionRange: { startLine: 6, startCharacter: 18, endLine: 6, endCharacter: 28 },
          children: [],
        },
      ],
    },
    {
      name: "DefaultVersion",
      kind: "Constant",
      detail: null,
      range: { startLine: 16, startCharacter: 0, endLine: 16, endCharacter: 27 },
      selectionRange: { startLine: 16, startCharacter: 6, endLine: 16, endCharacter: 20 },
      children: [],
    },
  ],
};

describe("ManagedLanguageStructurePanel", () => {
  it("loads hierarchical symbols, filters declarations, and reveals selectionRange on click", async () => {
    const queryDocumentSymbols = vi.fn(async () => SAMPLE_GO_SYMBOLS);
    const reveal = vi.fn((_path, _range, isCurrent) => isCurrent());

    const contribution = structureActivity(
      {
        active: true,
        languageId: "managed:go",
        workspaceId: "ws-1",
        generation: 3,
        getWorkspaceContext: () => ({
          workspaceId: "ws-1",
          generation: 3,
          isSwitching: false,
          isMetadataLoading: false,
        }),
        reveal,
      },
      [
        managedLanguageStructureView({
          languageId: "go",
          displayName: "Go",
          filePath: "pkg/calc.go",
          fileDirty: false,
          queryDocumentSymbols,
        }),
      ],
    );

    render(<>{contribution.content}</>);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open Method ComputeSum" })).toBeTruthy();
    });
    expect(queryDocumentSymbols).toHaveBeenCalledWith({
      languageId: "go",
      file: "pkg/calc.go",
    });
    expect(screen.getByText("(gopls)")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Struct Calculator" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Constant DefaultVersion" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Open Method ComputeSum" }));
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(reveal.mock.calls[0]?.[0]).toBe("pkg/calc.go");
    expect(reveal.mock.calls[0]?.[1]).toEqual({
      start: { line: 6, character: 18 },
      end: { line: 6, character: 28 },
    });

    const filterInput = screen.getByLabelText("Filter Go declarations");
    fireEvent.change(filterInput, { target: { value: "compute" } });

    expect(screen.getByRole("button", { name: "Open Struct Calculator" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Method ComputeSum" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open Constant DefaultVersion" })).toBeNull();
  });

  it("protects unsaved editor buffers by refusing stale saved-file outline reads while dirty", () => {
    const queryDocumentSymbols = vi.fn(async () => SAMPLE_GO_SYMBOLS);
    const reveal = vi.fn(() => true);

    render(
      <ManagedLanguageStructurePanel
        scope={{
          active: true,
          workspaceId: "ws-1",
          generation: 1,
          isCurrent: () => true,
          reveal,
        }}
        languageId="rust"
        displayName="Rust"
        filePath="src/lib.rs"
        fileDirty={true}
        queryDocumentSymbols={queryDocumentSymbols}
      />,
    );

    expect(queryDocumentSymbols).not.toHaveBeenCalled();
    expect(
      screen.getByText("Save lib.rs to inspect Rust declarations from RefactorKit."),
    ).toBeTruthy();
  });

  it("queries live unsaved draft declarations and reveals symbols when unsavedContent is provided", async () => {
    const queryDocumentSymbols = vi.fn(async () => SAMPLE_GO_SYMBOLS);
    const reveal = vi.fn((_path, _range, isCurrent) => isCurrent());
    const draftCode = "package calc\ntype Calculator struct { Offset int }\n";

    render(
      <ManagedLanguageStructurePanel
        scope={{
          active: true,
          workspaceId: "ws-1",
          generation: 2,
          isCurrent: () => true,
          reveal,
        }}
        languageId="go"
        displayName="Go"
        filePath="pkg/calc.go"
        fileDirty={true}
        unsavedContent={draftCode}
        unsavedOverlays={[{ file: "pkg/helper.go", content: "package calc\n" }]}
        queryDocumentSymbols={queryDocumentSymbols}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open Struct Calculator" })).toBeTruthy();
    });
    expect(queryDocumentSymbols).toHaveBeenCalledWith({
      languageId: "go",
      file: "pkg/calc.go",
      unsavedContent: draftCode,
      unsavedOverlays: [{ file: "pkg/helper.go", content: "package calc\n" }],
    });
    expect(screen.getByText("(gopls · draft)")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Open Struct Calculator" }));
    expect(reveal).toHaveBeenCalledTimes(1);
  });
});

describe("collectManagedUnsavedOverlays", () => {
  it("collects dirty primary and same-language-family companion buffers without mixing unrelated languages", () => {
    const overlays = collectManagedUnsavedOverlays(
      {
        tabs: [
          { filePath: "src/main.cpp", isDirty: true },
          { filePath: "include/math.hpp", isDirty: true },
          { filePath: "ios/bridge.mm", isDirty: true },
          { filePath: "scripts/tool.py", isDirty: true },
          { filePath: "src/clean.cpp", isDirty: false },
        ],
        contents: {
          "src/main.cpp": "int main() { return 0; }",
          "include/math.hpp": "int add(int a, int b);",
          "ios/bridge.mm": "#import \"math.hpp\"",
          "scripts/tool.py": "print('hi')",
          "src/clean.cpp": "int clean() { return 1; }",
        },
      },
      "cpp",
      "src/main.cpp",
    );

    expect(overlays.unsavedContent).toBe("int main() { return 0; }");
    expect(overlays.unsavedOverlays).toEqual([
      { file: "include/math.hpp", content: "int add(int a, int b);" },
      { file: "ios/bridge.mm", content: "#import \"math.hpp\"" },
    ]);
  });
});

describe("managedLanguageSymbolSource", () => {
  it("maps RefactorKit LSP workspaceSymbols into Search Everywhere entries and navigates to exact ranges", async () => {
    const querySymbols = vi.fn(
      async (): Promise<LanguageWorkspaceSymbolsResult> => ({
        languageId: "rust",
        provider: "rust-analyzer",
        symbols: [
          {
            name: "compute_checksum",
            kind: "Function",
            containerName: "crypto",
            file: "src/crypto.rs",
            line: 19,
            character: 7,
            endLine: 19,
            endCharacter: 23,
          },
        ],
      }),
    );
    const navigate = vi.fn(async () => undefined);
    const source = managedLanguageSymbolSource("rust", "Rust", querySymbols, navigate);

    const controller = new AbortController();
    const res = await source.search("checksum", 5, controller.signal);

    expect(querySymbols).toHaveBeenCalledWith({
      languageId: "rust",
      query: "checksum",
    });
    expect(res.error).toBeUndefined();
    expect(res.entries).toHaveLength(1);
    expect(res.entries[0]?.category).toBe("Rust symbol");
    expect(res.entries[0]?.label).toBe("compute_checksum");
    expect(res.entries[0]?.detail).toBe("Function · crypto · src/crypto.rs · line 20");

    await res.entries[0]?.run(controller.signal);
    expect(navigate).toHaveBeenCalledWith(
      "src/crypto.rs",
      {
        kind: "range",
        range: {
          start: { line: 19, character: 7 },
          end: { line: 19, character: 23 },
        },
      },
      5,
      controller.signal,
    );
  });

  it("reports provider errors honestly without fabricating empty successes", async () => {
    const source = managedLanguageSymbolSource(
      "python",
      "Python",
      async () => {
        throw new Error("[tauri:query_refactorkit_language_workspace_symbols] pyright-langserver unavailable");
      },
      async () => undefined,
    );

    const res = await source.search("Parser", 1, new AbortController().signal);
    expect(res.entries).toEqual([]);
    expect(res.error).toBe("pyright-langserver unavailable");
  });
});
