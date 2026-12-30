// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  managedLanguageForFile,
  supportsManagedFormat,
  supportsManagedRename,
  useMultiLanguageDiagnosticsController,
} from "./useMultiLanguageDiagnosticsController";

describe("useMultiLanguageDiagnosticsController", () => {
  it("maps source extensions to managed RefactorKit language IDs and capabilities", () => {
    expect(managedLanguageForFile("src/lib.rs")).toBe("rust");
    expect(managedLanguageForFile("app.py")).toBe("python");
    expect(managedLanguageForFile("include/math.hpp")).toBe("cpp");
    expect(managedLanguageForFile("src/Bridge.mm")).toBe("objc");
    expect(managedLanguageForFile("pkg/calc.go")).toBe("go");
    expect(managedLanguageForFile("src/Main.scala")).toBe("scala");
    expect(managedLanguageForFile("Sources/App.swift")).toBe("swift");
    expect(managedLanguageForFile("src/Helper.groovy")).toBe("groovy");
    expect(managedLanguageForFile("src/Program.cs")).toBe("csharp");
    expect(managedLanguageForFile("src/core.cljc")).toBe("clojure");
    expect(managedLanguageForFile("src/app.tsx")).toBe("typescript");
    expect(managedLanguageForFile("src/worker.mjs")).toBe("typescript");
    expect(managedLanguageForFile("src/Main.java")).toBeNull();

    expect(supportsManagedFormat("python")).toBe(true);
    expect(supportsManagedFormat("go")).toBe(true);
    expect(supportsManagedFormat("scala")).toBe(false);
    expect(supportsManagedFormat("typescript")).toBe(false);
    expect(supportsManagedRename("groovy")).toBe(true);
    expect(supportsManagedRename("typescript")).toBe(true);
    expect(supportsManagedRename("csharp")).toBe(true);
  });

  it("publishes Monaco diagnostics and ProblemItems, clears dirty files, and resets on workspace generation change", async () => {
    const checkDiagnostics = vi.fn().mockResolvedValue({
      available: true,
      languageId: "rust",
      provider: "cargo-check",
      diagnostics: [
        {
          message: "mismatched types: expected `i32`, found `&str`",
          severity: "ERROR",
          code: "E0308",
          file: "src/lib.rs",
          line: 4,
          character: 12,
          endLine: 4,
          endCharacter: 18,
        },
      ],
    });

    let generation = 1;
    const { result, rerender } = renderHook(
      ({ gen }) =>
        useMultiLanguageDiagnosticsController({
          checkDiagnostics,
          workspaceId: "ws-1",
          workspaceGeneration: gen,
          getWorkspaceContext: () => ({
            workspaceId: "ws-1",
            generation,
            isSwitching: false,
            isMetadataLoading: false,
          }),
        }),
      { initialProps: { gen: 1 } },
    );

    await act(async () => {
      await result.current.checkFile("rust", "src/lib.rs");
    });

    const fileDiags = result.current.diagnosticsForFile("src/lib.rs");
    expect(fileDiags).toHaveLength(1);
    expect(fileDiags[0]).toMatchObject({
      severity: "error",
      code: "E0308",
      source: "cargo-check",
      range: { start: { line: 4, character: 12 }, end: { line: 4, character: 18 } },
    });
    expect(result.current.problemItems).toHaveLength(1);
    expect(result.current.problemItems[0]?.provider).toBe("Rust (cargo-check)");

    // Clear when buffer becomes dirty
    act(() => {
      result.current.clearFile("src/lib.rs");
    });
    expect(result.current.diagnosticsForFile("src/lib.rs")).toHaveLength(0);
    expect(result.current.problemItems).toHaveLength(0);

    // Re-run and verify reset on workspace generation switch
    await act(async () => {
      await result.current.checkFile("rust", "src/lib.rs");
    });
    expect(result.current.problemItems).toHaveLength(1);

    generation = 2;
    rerender({ gen: 2 });
    expect(result.current.problemItems).toHaveLength(0);
  });
});
