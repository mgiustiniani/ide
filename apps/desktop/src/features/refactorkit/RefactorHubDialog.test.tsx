import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  RefactorHubDialog,
  detectRefactorHubLanguage,
  type RefactorHubProps,
} from "./RefactorHubDialog";

function makeProps(overrides: Partial<RefactorHubProps> = {}): RefactorHubProps {
  return {
    activeFilePath: "src/main.c",
    activeLanguage: "c",
    engine: {
      available: true,
      checking: false,
      version: "0.7.0",
      apiVersion: "0.2",
      error: null,
    },
    java: {
      previewCount: 0,
      applyCount: 0,
      canOpenDialog: true,
      onOpenDialog: vi.fn(),
      canCleanupFile: false,
      onCleanupFile: vi.fn(),
      canReopenApplied: false,
      onReopenApplied: vi.fn(),
      onOpenProjectModel: vi.fn(),
    },
    kotlin: {
      actions: [],
      statusNote: "Open a .kt file to review Kotlin refactoring actions.",
    },
    c: {
      previewAdvertised: false,
      toolchainApproved: false,
      fileIsCSource: true,
      fileDirty: false,
      canRenameAtCursor: false,
      onRenameAtCursor: vi.fn(),
      canUndoLastRename: false,
      onUndoLastRename: vi.fn(),
      canConfigureToolchain: false,
      onConfigureToolchain: vi.fn(),
    },
    typescript: {
      onOpenSymbolSearch: vi.fn(),
      canCheckDiagnostics: false,
      onCheckDiagnostics: vi.fn(),
    },
    onOpenSettings: vi.fn(),
    onOpenCommandPalette: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe("detectRefactorHubLanguage", () => {
  it("maps source extensions to the expected refactoring group", () => {
    expect(detectRefactorHubLanguage("src/App.java")).toBe("java");
    expect(detectRefactorHubLanguage("src/Main.kt")).toBe("kotlin");
    expect(detectRefactorHubLanguage("build.gradle.kts")).toBe("kotlin");
    expect(detectRefactorHubLanguage("src/affine4_tiled.c")).toBe("c");
    expect(detectRefactorHubLanguage("src/artifact_sha256.h")).toBe("c");
    expect(detectRefactorHubLanguage("src/math.cppm")).toBe("c");
    expect(detectRefactorHubLanguage("src/iface.ixx")).toBe("c");
    expect(detectRefactorHubLanguage("include/impl.ipp")).toBe("c");
    expect(detectRefactorHubLanguage("legacy/main.C")).toBe("c");
    expect(detectRefactorHubLanguage("src/index.tsx")).toBe("typescript");
    expect(detectRefactorHubLanguage("src/worker.mts")).toBe("typescript");
    expect(detectRefactorHubLanguage("src/legacy.cts")).toBe("typescript");
    expect(detectRefactorHubLanguage("src/app.py")).toBe("python");
    expect(detectRefactorHubLanguage("stubs/api.pyi")).toBe("python");
    expect(detectRefactorHubLanguage("src/lib.rs")).toBe("rust");
    expect(detectRefactorHubLanguage("docs/arc42/arc42-template.adoc")).toBe("other");
    expect(detectRefactorHubLanguage(null)).toBe("other");
  });
});

describe("RefactorHubDialog", () => {
  it("orders the active file language first and explains unavailable C capabilities honestly", () => {
    const props = makeProps();
    render(<RefactorHubDialog {...props} />);

    const headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings[0]?.textContent).toContain("C / C++");
    expect(headings[0]?.textContent).toContain("Active file");
    expect(screen.getByText(/RefactorKit 0\.7\.0 \(API 0\.2\)/)).toBeDefined();
    expect(screen.getByText(/does not advertise c\.preview/)).toBeDefined();
  });

  it("launches the Java Refactor dialog and closes the hub", () => {
    const onOpenDialog = vi.fn();
    const onClose = vi.fn();
    const props = makeProps({
      activeFilePath: "src/main/java/example/A.java",
      activeLanguage: "java",
      java: {
        previewCount: 12,
        applyCount: 8,
        canOpenDialog: true,
        onOpenDialog,
        canCleanupFile: false,
        onCleanupFile: vi.fn(),
        canReopenApplied: false,
        onReopenApplied: vi.fn(),
        onOpenProjectModel: vi.fn(),
      },
      onClose,
    });
    render(<RefactorHubDialog {...props} />);

    const runButtons = screen.getAllByRole("button", { name: "Run" });
    fireEvent.click(runButtons[0]!);
    expect(onClose).toHaveBeenCalledOnce();
    expect(onOpenDialog).toHaveBeenCalledOnce();
  });

  it("lets the user jump directly to C toolchain configuration when advertised", () => {
    const onConfigureToolchain = vi.fn();
    const onClose = vi.fn();
    render(
      <RefactorHubDialog
        {...makeProps({
          c: {
            previewAdvertised: true,
            toolchainApproved: false,
            fileIsCSource: true,
            fileDirty: false,
            canRenameAtCursor: false,
            onRenameAtCursor: vi.fn(),
            canUndoLastRename: false,
            onUndoLastRename: vi.fn(),
            canConfigureToolchain: true,
            onConfigureToolchain,
          },
          onClose,
        })}
      />,
    );

    const configureRow = screen.getByText("Configure C Toolchain…").closest("li");
    const button = configureRow?.querySelector("button");
    expect(button?.disabled).toBe(false);
    fireEvent.click(button!);
    expect(onClose).toHaveBeenCalledOnce();
    expect(onConfigureToolchain).toHaveBeenCalledOnce();
  });

  it("loads and renders the read-only TypeScript refactoring catalogue", async () => {
    const onListRefactorings = vi.fn().mockResolvedValue([
      { id: "rename-symbol", label: "Rename Symbol", riskLevel: "MEDIUM" },
    ]);
    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "src/app.ts",
          activeLanguage: "typescript",
          typescript: {
            onOpenSymbolSearch: vi.fn(),
            canCheckDiagnostics: true,
            onCheckDiagnostics: vi.fn(),
            onListRefactorings,
          },
        })}
      />,
    );

    const row = screen.getByText("Inspect TS/JS Refactoring Catalogue").closest("li");
    fireEvent.click(row!.querySelector("button")!);
    await screen.findByText(/Rename Symbol/);
    expect(screen.getByText("MEDIUM")).toBeDefined();
    expect(onListRefactorings).toHaveBeenCalledOnce();
  });

  it("previews organizeImports read-only and keeps Apply disabled", async () => {
    const onPreviewOrganizeImports = vi.fn().mockResolvedValue({
      planId: "plan-1",
      operation: "organizeImports",
      status: "PREVIEW",
      summary: "Organize imports in src/app.ts using RemoveUnused",
      riskLevel: "LOW",
      evidence: "COMPILER_PROVEN",
      affectedFiles: ["src/app.ts"],
      renderedDiff: "--- a/src/app.ts\n+++ b/src/app.ts\n-import unused from './unused';\n",
      diffTruncated: false,
      snapshotHash: "a".repeat(64),
      semanticLease: "semantic-00000000-0000-4000-8000-000000000001",
      applySupported: false,
    });
    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "src/app.ts",
          activeLanguage: "typescript",
          typescript: {
            onOpenSymbolSearch: vi.fn(),
            canCheckDiagnostics: true,
            onCheckDiagnostics: vi.fn(),
            onPreviewOrganizeImports,
          },
        })}
      />,
    );

    const select = screen.getByLabelText("Organize mode:") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "RemoveUnused" } });
    const row = screen.getByText("Preview Organize Imports (Read-Only)").closest("li");
    fireEvent.click(row!.querySelector("button")!);

    await screen.findByText(/organizeImports — PREVIEW/);
    expect(onPreviewOrganizeImports).toHaveBeenCalledWith("RemoveUnused");
    expect(screen.getByText(/Affected files: src\/app\.ts/)).toBeDefined();
    expect(screen.getByText(/-import unused from/)).toBeDefined();
    const applyButton = screen.getByRole("button", { name: "Apply (unavailable)" }) as HTMLButtonElement;
    expect(applyButton.disabled).toBe(true);
  });

  it("surfaces refused organizeImports previews with their refusalCode", async () => {
    const onPreviewOrganizeImports = vi.fn().mockResolvedValue({
      planId: "plan-2",
      operation: "organizeImports",
      status: "REFUSED",
      summary: "No compiler import changes",
      riskLevel: "HIGH",
      evidence: "LANGUAGE_SERVER",
      affectedFiles: [],
      renderedDiff: "",
      diffTruncated: false,
      snapshotHash: "a".repeat(64),
      semanticLease: "semantic-00000000-0000-4000-8000-000000000001",
      applySupported: false,
      refusalCode: "typescript.organizeImportsNoChange",
    });
    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "src/app.ts",
          activeLanguage: "typescript",
          typescript: {
            onOpenSymbolSearch: vi.fn(),
            canCheckDiagnostics: true,
            onCheckDiagnostics: vi.fn(),
            onPreviewOrganizeImports,
          },
        })}
      />,
    );

    const row = screen.getByText("Preview Organize Imports (Read-Only)").closest("li");
    fireEvent.click(row!.querySelector("button")!);

    await screen.findByText(/organizeImports — REFUSED \(typescript\.organizeImportsNoChange\)/);
    expect(screen.getByText("No compiler import changes")).toBeDefined();
  });

  it("validates target path and previews sourceFileRelocation read-only", async () => {
    const onPreviewSourceFileRelocation = vi.fn().mockResolvedValue({
      planId: "plan-reloc-1",
      operation: "sourceFileRelocation",
      status: "PREVIEW",
      summary: "Relocate source file src/app.ts to src/core/app.ts",
      riskLevel: "LOW",
      evidence: "COMPILER_PROVEN",
      affectedFiles: ["src/app.ts", "src/index.ts"],
      renderedDiff: "rename from src/app.ts\nrename to src/core/app.ts\n",
      diffTruncated: false,
      snapshotHash: "a".repeat(64),
      semanticLease: "semantic-00000000-0000-4000-8000-000000000001",
      applySupported: false,
    });
    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "src/app.ts",
          activeLanguage: "typescript",
          typescript: {
            onOpenSymbolSearch: vi.fn(),
            canCheckDiagnostics: true,
            onCheckDiagnostics: vi.fn(),
            onPreviewSourceFileRelocation,
          },
        })}
      />,
    );

    const input = screen.getByLabelText("Target path:") as HTMLInputElement;
    const row = screen.getByText("Preview Source File Relocation (Read-Only)").closest("li");
    const run = row!.querySelector("button")!;

    fireEvent.change(input, { target: { value: "../escape.ts" } });
    fireEvent.click(run);
    await screen.findByText(/safe workspace-relative target file path/);
    expect(onPreviewSourceFileRelocation).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "src/core/app.ts" } });
    fireEvent.click(run);
    await screen.findByText(/sourceFileRelocation — PREVIEW/);
    expect(onPreviewSourceFileRelocation).toHaveBeenCalledWith("src/core/app.ts");
    expect(screen.getByText(/Affected files: src\/app\.ts, src\/index\.ts/)).toBeDefined();
    expect((screen.getByRole("button", { name: "Apply (unavailable)" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("orders Rust and Python sections first for matching active files and keeps unbridged actions honestly disabled", () => {
    const { rerender } = render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "src/lib.rs",
          activeLanguage: "rust",
        })}
      />,
    );
    let headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings[0]?.textContent).toContain("Rust");
    expect(headings[0]?.textContent).toContain("Active file");
    const rustRenameBtn = screen.getByText("Rename Rust Symbol (rust-analyzer)").closest("li")?.querySelector("button");
    expect(rustRenameBtn?.disabled).toBe(true);

    rerender(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "app.py",
          activeLanguage: "python",
        })}
      />,
    );
    headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings[0]?.textContent).toContain("Python");
    expect(headings[0]?.textContent).toContain("Active file");
    const pythonRenameBtn = screen.getByText("Rename Python Symbol (pyright)").closest("li")?.querySelector("button");
    expect(pythonRenameBtn?.disabled).toBe(true);
  });

  it("previews, applies, and rolls back a live Rust rename while blocking invalid identifiers", async () => {
    const onInspectCapabilities = vi.fn().mockResolvedValue({
      available: true,
      operations: ["rust.diagnostics", "rust.format.preview", "rust.rename.preview"],
      toolchains: {
        rustc: "rustc 1.96.1",
        cargo: "cargo 1.96.1",
        rustfmt: "rustfmt 1.9.0",
        rustAnalyzer: "rust-analyzer 1.96.1",
      },
    });
    const onPreviewRename = vi.fn().mockResolvedValue({
      planId: "rust-plan-1",
      operation: "renameSymbol",
      status: "PREVIEW",
      summary: "Preview rust-analyzer rename to 'calculate' across 2 file(s)",
      riskLevel: "MEDIUM",
      evidence: "LANGUAGE_SERVER",
      affectedFiles: ["src/helper.rs", "src/lib.rs"],
      renderedDiff: "-pub fn compute\n+pub fn calculate\n",
      diffTruncated: false,
      warnings: [],
    });
    const onApplyPlan = vi.fn().mockResolvedValue({
      status: "applied",
      transactionId: "tx-rust-1",
      affectedFiles: ["src/helper.rs", "src/lib.rs"],
    });
    const onRollbackTransaction = vi.fn().mockResolvedValue({
      status: "rolledBack",
      transactionId: "tx-rust-1",
    });

    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "src/helper.rs",
          activeLanguage: "rust",
          rust: {
            fileIsRustSource: true,
            fileDirty: false,
            cursorLine: 0,
            cursorColumn: 7,
            onInspectCapabilities,
            onPreviewRename,
            onApplyPlan,
            onRollbackTransaction,
          },
        })}
      />,
    );

    await screen.findByText(/rustc 1\.96\.1/);
    const input = screen.getByLabelText("New Rust symbol name:") as HTMLInputElement;
    const renameRow = screen.getByText("Rename Rust Symbol (rust-analyzer)").closest("li");
    const runBtn = renameRow!.querySelector("button")!;

    fireEvent.change(input, { target: { value: "123bad" } });
    fireEvent.click(runBtn);
    await screen.findByText(/valid Rust identifier/);
    expect(onPreviewRename).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "calculate" } });
    fireEvent.click(runBtn);
    await screen.findByText(/renameSymbol — PREVIEW/);
    expect(onPreviewRename).toHaveBeenCalledWith("calculate");

    fireEvent.click(screen.getByRole("button", { name: "Apply Rust Plan" }));
    await screen.findByText(/Applied \(applied\)/);
    expect(onApplyPlan).toHaveBeenCalledWith("rust-plan-1");

    fireEvent.click(screen.getByRole("button", { name: "Undo / Rollback" }));
    await screen.findByText(/Rolled back transaction tx-rust-1/);
    expect(onRollbackTransaction).toHaveBeenCalledWith("tx-rust-1");
  });

  it("blocks Python rename on dirty files and runs Python pyright diagnostics live", async () => {
    const onCheckDiagnostics = vi.fn().mockResolvedValue({
      available: true,
      languageId: "python",
      provider: "pyright",
      pyrightVersion: "1.1.414",
      diagnostics: [
        {
          message: "Argument of type 'str' cannot be assigned to parameter of type 'int'",
          severity: "ERROR",
          code: "reportArgumentType",
          file: "app.py",
          line: 2,
          character: 14,
          endLine: 2,
          endCharacter: 20,
        },
      ],
    });

    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "app.py",
          activeLanguage: "python",
          python: {
            fileIsPythonSource: true,
            fileDirty: true,
            cursorLine: 0,
            cursorColumn: 4,
            onPreviewRename: vi.fn(),
            onCheckDiagnostics,
          },
        })}
      />,
    );

    const renameRow = screen.getByText("Rename Python Symbol (pyright)").closest("li");
    expect(renameRow!.querySelector("button")!.disabled).toBe(true);
    expect(screen.getByText(/Save the active Python file before previewing/)).toBeDefined();

    const diagRow = screen.getByText("Check Python Type Diagnostics (pyright)").closest("li");
    fireEvent.click(diagRow!.querySelector("button")!);
    await screen.findByText(/Python diagnostics \(pyright 1\.1\.414\): 1 item\(s\)/);
    expect(screen.getByText(/Argument of type 'str'/)).toBeDefined();
  });

  it("previews and applies Python ruff formatting when file is clean", async () => {
    const onPreviewFormat = vi.fn().mockResolvedValue({
      planId: "py-fmt-1",
      operation: "formatFile",
      status: "PREVIEW",
      summary: "Preview ruff formatting for helper.py",
      riskLevel: "LOW",
      evidence: "STRUCTURAL",
      affectedFiles: ["helper.py"],
      renderedDiff: "-def f( x:int ):\n+def f(x: int):\n",
      diffTruncated: false,
      warnings: [],
    });
    const onApplyPlan = vi.fn().mockResolvedValue({
      status: "applied",
      transactionId: "tx-py-fmt-1",
      affectedFiles: ["helper.py"],
    });
    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "helper.py",
          activeLanguage: "python",
          python: {
            fileIsPythonSource: true,
            fileDirty: false,
            cursorLine: 0,
            cursorColumn: 0,
            onPreviewFormat,
            onApplyPlan,
          },
        })}
      />,
    );

    const fmtRow = screen.getByText("Format Python File (ruff)").closest("li");
    fireEvent.click(fmtRow!.querySelector("button")!);
    await screen.findByText(/formatFile — PREVIEW/);
    expect(onPreviewFormat).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Apply Python Plan" }));
    await screen.findByText(/Applied \(applied\): helper\.py/);
    expect(onApplyPlan).toHaveBeenCalledWith("py-fmt-1");
  });

  it("supports legacy C89 and modern C++26 standard selection plus live C++ rename preview/apply/rollback", async () => {
    const onCheckCppDiagnostics = vi.fn().mockResolvedValue({
      available: true,
      languageId: "c",
      provider: "clang",
      standard: "c89",
      diagnostics: [],
    });
    const onPreviewCppRename = vi.fn().mockResolvedValue({
      planId: "cpp-plan-1",
      operation: "renameSymbol",
      status: "PREVIEW",
      summary: "Preview clangd rename to 'calculate' across 2 file(s)",
      riskLevel: "MEDIUM",
      evidence: "LANGUAGE_SERVER",
      affectedFiles: ["include/math.hpp", "src/main.cpp"],
      renderedDiff: "-int compute(int x);\n+int calculate(int x);\n",
      diffTruncated: false,
      warnings: [],
    });
    const onApplyCppPlan = vi.fn().mockResolvedValue({
      status: "applied",
      transactionId: "tx-cpp-1",
      affectedFiles: ["include/math.hpp", "src/main.cpp"],
    });
    const onRollbackCppTransaction = vi.fn().mockResolvedValue({
      status: "rolledBack",
      transactionId: "tx-cpp-1",
    });

    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "include/math.hpp",
          activeLanguage: "c",
          c: {
            previewAdvertised: false,
            toolchainApproved: false,
            fileIsCSource: false,
            fileDirty: false,
            canRenameAtCursor: false,
            onRenameAtCursor: vi.fn(),
            canUndoLastRename: false,
            onUndoLastRename: vi.fn(),
            canConfigureToolchain: false,
            onConfigureToolchain: vi.fn(),
            fileIsCOrCpp: true,
            cursorLine: 2,
            cursorColumn: 4,
            onCheckCppDiagnostics,
            onPreviewCppRename,
            onApplyCppPlan,
            onRollbackCppTransaction,
          },
        })}
      />,
    );

    const stdSelect = screen.getByLabelText("C / C++ standard:") as HTMLSelectElement;
    fireEvent.change(stdSelect, { target: { value: "c89" } });
    const diagRow = screen.getByText("Check C / C++ Diagnostics (clang / clang++)").closest("li");
    fireEvent.click(diagRow!.querySelector("button")!);
    await screen.findByText(/C\/C\+\+ diagnostics \(clang -std=c89\): 0 item\(s\)/);
    expect(onCheckCppDiagnostics).toHaveBeenCalledWith("c89");

    fireEvent.change(stdSelect, { target: { value: "c++26" } });
    const nameInput = screen.getByLabelText("New C/C++ symbol name:") as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: "calculate" } });
    const renameRow = screen.getByText("Rename C++ / Multi-Standard C Symbol (clangd)").closest("li");
    fireEvent.click(renameRow!.querySelector("button")!);
    await screen.findByText(/renameSymbol — PREVIEW/);
    expect(onPreviewCppRename).toHaveBeenCalledWith("calculate", "c++26");

    fireEvent.click(screen.getByRole("button", { name: "Apply C/C++ Plan" }));
    await screen.findByText(/Applied \(applied\)/);
    expect(onApplyCppPlan).toHaveBeenCalledWith("cpp-plan-1");

    fireEvent.click(screen.getByRole("button", { name: "Undo / Rollback" }));
    await screen.findByText(/Rolled back transaction tx-cpp-1/);
    expect(onRollbackCppTransaction).toHaveBeenCalledWith("tx-cpp-1");
  });

  it("detects and runs live multi-language Go, Clojure, and Groovy RefactorHub sections", async () => {
    expect(detectRefactorHubLanguage("pkg/math.go")).toBe("go");
    expect(detectRefactorHubLanguage("src/Main.scala")).toBe("scala");
    expect(detectRefactorHubLanguage("src/Bridge.mm")).toBe("objc");
    expect(detectRefactorHubLanguage("Sources/App.swift")).toBe("swift");
    expect(detectRefactorHubLanguage("src/App.groovy")).toBe("groovy");
    expect(detectRefactorHubLanguage("src/Service.cs")).toBe("csharp");
    expect(detectRefactorHubLanguage("src/core.cljc")).toBe("clojure");

    const onInspectCapabilities = vi.fn().mockResolvedValue({
      available: true,
      operations: ["go.diagnostics", "go.format.preview", "go.rename.preview"],
      toolchains: { go: "go1.27.5", gopls: "v0.25.0" },
    });
    const onPreviewRename = vi.fn().mockResolvedValue({
      planId: "go-plan-1",
      operation: "renameSymbol",
      status: "PREVIEW",
      summary: "Preview gopls rename to 'Compute' across 2 file(s)",
      riskLevel: "MEDIUM",
      evidence: "LANGUAGE_SERVER",
      affectedFiles: ["math.go", "main.go"],
      renderedDiff: "-func Add()\n+func Compute()\n",
      diffTruncated: false,
      warnings: [],
    });
    const onApplyPlan = vi.fn().mockResolvedValue({
      status: "applied",
      transactionId: "tx-go-1",
      affectedFiles: ["math.go", "main.go"],
    });
    const onRollbackTransaction = vi.fn().mockResolvedValue({
      status: "rolledBack",
      transactionId: "tx-go-1",
    });

    const { rerender } = render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "math.go",
          activeLanguage: "go",
          managedLanguages: {
            go: {
              fileMatchesLanguage: true,
              fileDirty: false,
              cursorLine: 2,
              cursorColumn: 5,
              onInspectCapabilities,
              onCheckDiagnostics: vi.fn().mockResolvedValue({
                available: true,
                languageId: "go",
                provider: "go-vet",
                diagnostics: [],
              }),
              onPreviewFormat: vi.fn(),
              onPreviewRename,
              onApplyPlan,
              onRollbackTransaction,
            },
          },
        })}
      />,
    );

    const headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings[0]?.textContent).toContain("Go");
    expect(headings[0]?.textContent).toContain("Active file");
    await screen.findByText(/Go toolchain ready \(go: go1\.27\.5 · gopls: v0\.25\.0\)/);

    const goNameInput = screen.getByLabelText("New Go symbol name:") as HTMLInputElement;
    fireEvent.change(goNameInput, { target: { value: "Compute" } });
    const goRenameRow = screen.getByText("Rename Go Symbol (gopls)").closest("li");
    fireEvent.click(goRenameRow!.querySelector("button")!);
    await screen.findByText(/renameSymbol — PREVIEW/);
    expect(onPreviewRename).toHaveBeenCalledWith("Compute");

    fireEvent.click(screen.getByRole("button", { name: "Apply Go Plan" }));
    await screen.findByText(/Applied \(applied\)/);
    fireEvent.click(screen.getByRole("button", { name: "Undo / Rollback" }));
    await screen.findByText(/Rolled back transaction tx-go-1/);

    const onCljRename = vi.fn().mockResolvedValue({
      planId: "clj-plan-1",
      operation: "renameSymbol",
      status: "PREVIEW",
      summary: "Preview clojure-lsp rename",
      riskLevel: "MEDIUM",
      evidence: "LANGUAGE_SERVER",
      affectedFiles: ["core.cljc"],
      renderedDiff: "",
      diffTruncated: false,
      warnings: [],
    });
    rerender(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "core.cljc",
          activeLanguage: "clojure",
          managedLanguages: {
            clojure: {
              fileMatchesLanguage: true,
              fileDirty: false,
              cursorLine: 1,
              cursorColumn: 6,
              onPreviewRename: onCljRename,
            },
          },
        })}
      />,
    );
    const cljInput = screen.getByLabelText("New Clojure symbol name:") as HTMLInputElement;
    fireEvent.change(cljInput, { target: { value: "compute-total!" } });
    const cljRow = screen.getByText("Rename Clojure Symbol (clojure-lsp)").closest("li");
    fireEvent.click(cljRow!.querySelector("button")!);
    await screen.findByText(/renameSymbol — PREVIEW/);
    expect(onCljRename).toHaveBeenCalledWith("compute-total!");
  });

  it("handles initialAction='rename' (focusing input + Enter submit) and initialAction='format' (auto-preview)", async () => {
    const onInitialActionHandled = vi.fn();
    const onPreviewPythonRename = vi.fn().mockResolvedValue({
      planId: "py-plan-1",
      operation: "renameSymbol",
      status: "PREVIEW",
      summary: "Preview pyright rename to 'calculate_sum'",
      riskLevel: "LOW",
      evidence: "LANGUAGE_SERVER",
      affectedFiles: ["app.py"],
      renderedDiff: "-def add():\n+def calculate_sum():\n",
      diffTruncated: false,
      warnings: [],
    });

    const { unmount } = render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "app.py",
          activeLanguage: "python",
          initialAction: "rename",
          onInitialActionHandled,
          python: {
            fileIsPythonSource: true,
            fileDirty: false,
            cursorLine: 0,
            cursorColumn: 4,
            onPreviewRename: onPreviewPythonRename,
          },
        })}
      />,
    );

    const pyInput = screen.getByLabelText("New Python symbol name:") as HTMLInputElement;
    expect(document.activeElement).toBe(pyInput);
    expect(onInitialActionHandled).toHaveBeenCalledTimes(1);

    fireEvent.change(pyInput, { target: { value: "calculate_sum" } });
    fireEvent.keyDown(pyInput, { key: "Enter" });
    await screen.findByText(/Preview pyright rename to 'calculate_sum'/);
    expect(onPreviewPythonRename).toHaveBeenCalledWith("calculate_sum");
    unmount();

    const onPreviewGoFormat = vi.fn().mockResolvedValue({
      planId: "go-fmt-1",
      operation: "formatFile",
      status: "PREVIEW",
      summary: "Preview gofmt formatting",
      riskLevel: "LOW",
      evidence: "FORMATTER",
      affectedFiles: ["main.go"],
      renderedDiff: "-func main(){\n+func main() {\n",
      diffTruncated: false,
      warnings: [],
    });
    const onGoActionHandled = vi.fn();

    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "main.go",
          activeLanguage: "go",
          initialAction: "format",
          onInitialActionHandled: onGoActionHandled,
          managedLanguages: {
            go: {
              fileMatchesLanguage: true,
              fileDirty: false,
              cursorLine: 0,
              cursorColumn: 0,
              onPreviewFormat: onPreviewGoFormat,
            },
          },
        })}
      />,
    );

    await screen.findByText(/Preview gofmt formatting/);
    expect(onPreviewGoFormat).toHaveBeenCalledTimes(1);
    expect(onGoActionHandled).toHaveBeenCalledTimes(1);
  });

  it("supports Groovy Organize Imports, Rename, and Extract Closure/Variable with WAL Apply and Rollback", async () => {
    const onPreviewOrganizeImports = vi.fn().mockResolvedValue({
      planId: "groovy-imp-1",
      operation: "organizeImports",
      status: "PREVIEW",
      summary: "Organize Groovy imports in Service.groovy",
      riskLevel: "LOW",
      evidence: "NATIVE_AST",
      affectedFiles: ["Service.groovy"],
      renderedDiff: "-import java.util.Date\n",
      diffTruncated: false,
      warnings: [],
    });
    const onPreviewExtract = vi.fn().mockResolvedValue({
      planId: "groovy-ext-1",
      operation: "extractFunction",
      status: "PREVIEW",
      summary: "Extract Groovy function 'calcSubtotal' in Service.groovy",
      riskLevel: "MEDIUM",
      evidence: "NATIVE_AST",
      affectedFiles: ["Service.groovy"],
      renderedDiff: "+    def calcSubtotal = { -> return price * qty }\n",
      diffTruncated: false,
      warnings: [],
    });
    const onApplyPlan = vi.fn().mockResolvedValue({
      status: "applied",
      transactionId: "tx-groovy-1",
      affectedFiles: ["Service.groovy"],
    });
    const onRollbackTransaction = vi.fn().mockResolvedValue({
      status: "rolledBack",
      transactionId: "tx-groovy-1",
    });

    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "Service.groovy",
          activeLanguage: "groovy",
          initialAction: "organizeImports",
          managedLanguages: {
            groovy: {
              fileMatchesLanguage: true,
              fileDirty: false,
              cursorLine: 4,
              cursorColumn: 8,
              selectionRange: {
                startLine: 4,
                startCharacter: 15,
                endLine: 4,
                endCharacter: 26,
              },
              onPreviewOrganizeImports,
              onPreviewRename: vi.fn(),
              onPreviewExtract,
              onApplyPlan,
              onRollbackTransaction,
            },
          },
        })}
      />,
    );

    await screen.findByText(/Organize Groovy imports in Service\.groovy/);
    expect(onPreviewOrganizeImports).toHaveBeenCalledTimes(1);

    const kindSelect = screen.getByLabelText("Groovy extract kind") as HTMLSelectElement;
    fireEvent.change(kindSelect, { target: { value: "function" } });
    const extractInput = screen.getByLabelText("Extracted Groovy symbol name") as HTMLInputElement;
    fireEvent.change(extractInput, { target: { value: "calcSubtotal" } });
    const extractRow = screen.getByText("Extract Groovy Variable / Closure (Groovy AST)").closest("li");
    fireEvent.click(extractRow!.querySelector("button")!);

    await screen.findByText(/Extract Groovy function 'calcSubtotal'/);
    expect(onPreviewExtract).toHaveBeenCalledWith("function", "calcSubtotal");

    fireEvent.click(screen.getByRole("button", { name: "Apply Groovy Plan" }));
    await screen.findByText(/Applied \(applied\)/);
    expect(onApplyPlan).toHaveBeenCalledWith("groovy-ext-1");

    fireEvent.click(screen.getByRole("button", { name: "Undo / Rollback" }));
    await screen.findByText(/Rolled back transaction tx-groovy-1/);
    expect(onRollbackTransaction).toHaveBeenCalledWith("tx-groovy-1");
  });

  it("supports managed TypeScript / JavaScript Rename, Organize Imports, Extract, and File Relocation with WAL Apply and Rollback", async () => {
    const onPreviewOrganizeImports = vi.fn().mockResolvedValue({
      planId: "ts-org-1",
      operation: "organizeImports",
      status: "PREVIEW",
      summary: "Organize imports (RemoveUnused) in src/math.ts",
      riskLevel: "LOW",
      evidence: "COMPILER_PROVEN",
      affectedFiles: ["src/math.ts"],
      renderedDiff: "-import { UNUSED } from './constants';\n",
      diffTruncated: false,
      warnings: [],
    });
    const onPreviewRename = vi.fn().mockResolvedValue({
      planId: "ts-ren-1",
      operation: "renameSymbol",
      status: "PREVIEW",
      summary: "Rename 'computeTotal' to 'calculateGrandTotal' across 2 file(s)",
      riskLevel: "LOW",
      evidence: "COMPILER_PROVEN",
      affectedFiles: ["src/math.ts", "src/app.ts"],
      renderedDiff: "+export function calculateGrandTotal",
      diffTruncated: false,
      warnings: [],
    });
    const onPreviewExtract = vi.fn().mockResolvedValue({
      planId: "ts-ext-1",
      operation: "extractVariable",
      status: "PREVIEW",
      summary: "Extract to constant in enclosing scope ('doubledSeed') in src/math.ts",
      riskLevel: "MEDIUM",
      evidence: "COMPILER_PROVEN",
      affectedFiles: ["src/math.ts"],
      renderedDiff: "+  const doubledSeed = seed * 2;\n",
      diffTruncated: false,
      warnings: [],
    });
    const onPreviewRelocateFile = vi.fn().mockResolvedValue({
      planId: "ts-reloc-1",
      operation: "sourceFileRelocation",
      status: "PREVIEW",
      summary: "Relocate src/math.ts to src/core/math.ts and rewrite 2 module import/export file(s)",
      riskLevel: "LOW",
      evidence: "COMPILER_PROVEN",
      affectedFiles: ["src/app.ts", "src/core/math.ts", "src/math.ts"],
      renderedDiff: "-import { computeTotal } from \"./math\";\n+import { computeTotal } from \"./core/math\";\n",
      diffTruncated: false,
      warnings: [],
    });
    const onApplyPlan = vi.fn().mockResolvedValue({
      status: "applied",
      transactionId: "tx-ts-reloc-1",
      affectedFiles: ["src/app.ts", "src/core/math.ts"],
      changedFiles: [
        { change: "edit", path: "src/app.ts", primary: false },
        { change: "move", path: "src/core/math.ts", previousPath: "src/math.ts", primary: true },
      ],
    });
    const onRollbackTransaction = vi.fn().mockResolvedValue({
      status: "rolledBack",
      transactionId: "tx-ts-reloc-1",
      changedFiles: [
        { change: "edit", path: "src/app.ts", primary: false },
        { change: "move", path: "src/math.ts", previousPath: "src/core/math.ts", primary: true },
      ],
    });

    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "src/math.ts",
          activeLanguage: "typescript",
          typescript: {
            onOpenSymbolSearch: vi.fn(),
            canCheckDiagnostics: true,
            onCheckDiagnostics: vi.fn(),
            managed: {
              fileIsTypeScriptOrJs: true,
              fileDirty: false,
              cursorLine: 12,
              cursorColumn: 17,
              selectionRange: {
                startLine: 3,
                startCharacter: 28,
                endLine: 3,
                endCharacter: 36,
              },
              onInspectCapabilities: vi.fn().mockResolvedValue({
                available: true,
                operations: ["typescript.rename.preview", "typescript.relocate.preview"],
                toolchains: { node: "26.15.1", typescript: "5.9.3" },
              }),
              onPreviewOrganizeImports,
              onPreviewRename,
              onPreviewExtract,
              onPreviewRelocateFile,
              onApplyPlan,
              onRollbackTransaction,
            },
          },
        })}
      />,
    );

    await screen.findAllByText(/Node 26\.15\.1/);

    // 1. Organize Imports with RemoveUnused
    fireEvent.change(screen.getByLabelText("Organize mode:"), {
      target: { value: "RemoveUnused" },
    });
    const orgRow = screen.getByText("Organize TypeScript / JS Imports (WAL Preview)").closest("li");
    fireEvent.click(orgRow!.querySelector("button")!);
    await screen.findByText(/Organize imports \(RemoveUnused\) in src\/math\.ts/);
    expect(onPreviewOrganizeImports).toHaveBeenCalledWith("RemoveUnused");

    // 2. Rename Symbol
    fireEvent.change(screen.getByLabelText("New TS/JS symbol name:"), {
      target: { value: "calculateGrandTotal" },
    });
    const renameRow = screen
      .getByText("Rename TypeScript / JS Symbol (Compiler API)")
      .closest("li");
    fireEvent.click(renameRow!.querySelector("button")!);
    await screen.findByText(/Rename 'computeTotal' to 'calculateGrandTotal'/);
    expect(onPreviewRename).toHaveBeenCalledWith("calculateGrandTotal");

    // 3. Extract Variable
    fireEvent.change(screen.getByLabelText("Extracted TypeScript symbol name"), {
      target: { value: "doubledSeed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview Extract" }));
    await screen.findByText(/Extract to constant in enclosing scope \('doubledSeed'\)/);
    expect(onPreviewExtract).toHaveBeenCalledWith("variable", "doubledSeed");

    // 4. Relocate / Move Source File + WAL Apply + Undo / Rollback
    fireEvent.change(screen.getByLabelText("Target path:"), {
      target: { value: "src/core/math.ts" },
    });
    const relocRow = screen.getByText("Relocate / Move Source File (WAL Preview)").closest("li");
    fireEvent.click(relocRow!.querySelector("button")!);
    await screen.findByText(/Relocate src\/math\.ts to src\/core\/math\.ts/);
    expect(onPreviewRelocateFile).toHaveBeenCalledWith("src/core/math.ts");

    fireEvent.click(screen.getByRole("button", { name: "Apply TypeScript / JS Plan" }));
    await screen.findByText(/Applied \(applied\)/);
    expect(onApplyPlan).toHaveBeenCalledWith("ts-reloc-1");

    fireEvent.click(screen.getByRole("button", { name: "Undo / Rollback" }));
    await screen.findByText(/Rolled back transaction tx-ts-reloc-1/);
    expect(onRollbackTransaction).toHaveBeenCalledWith("tx-ts-reloc-1");
  });

  it("supports HTML and CSS / CSS Modules detection and WAL Rename (--custom-property & .class), Format, and Apply/Rollback", async () => {
    expect(detectRefactorHubLanguage("public/index.html")).toBe("html");
    expect(detectRefactorHubLanguage("src/Card.module.css")).toBe("css");

    const onInspectCapabilities = vi.fn().mockResolvedValue({
      available: true,
      operations: [
        "css.diagnostics",
        "css.format.preview",
        "css.rename.preview",
        "language.organizeImports.preview",
        "language.extract.preview",
      ],
      toolchains: {
        engine: "refactorkit-web-ast (0.8.0)",
        cssModules: true,
        jsxCrossFile: true,
      },
    });
    const onPreviewRename = vi.fn().mockResolvedValue({
      planId: "css-ren-1",
      operation: "renameSymbol",
      status: "PREVIEW",
      summary: "Rename CSS custom property '--brand-color' to '--brand-accent' across 2 file(s)",
      riskLevel: "LOW",
      evidence: "NATIVE_AST",
      affectedFiles: ["styles/tokens.css", "styles/app.css"],
      renderedDiff: "-  --brand-color: #2563eb;\n+  --brand-accent: #2563eb;",
      diffTruncated: false,
      warnings: [],
    });
    const onApplyPlan = vi.fn().mockResolvedValue({
      status: "applied",
      transactionId: "tx-css-1",
      affectedFiles: ["styles/tokens.css", "styles/app.css"],
    });
    const onRollbackTransaction = vi.fn().mockResolvedValue({
      status: "rolledBack",
      transactionId: "tx-css-1",
    });

    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "styles/tokens.css",
          activeLanguage: "css",
          managedLanguages: {
            css: {
              fileMatchesLanguage: true,
              fileDirty: false,
              cursorLine: 1,
              cursorColumn: 4,
              selectionRange: {
                startLine: 1,
                startCharacter: 19,
                endLine: 1,
                endCharacter: 26,
              },
              onInspectCapabilities,
              onPreviewRename,
              onApplyPlan,
              onRollbackTransaction,
            },
          },
        })}
      />,
    );

    await screen.findByText(/refactorkit-web-ast/);

    fireEvent.change(screen.getByLabelText("New CSS & CSS Modules symbol name:"), {
      target: { value: "--brand-accent" },
    });
    const renameRow = screen
      .getByText("Rename CSS Selector or --custom-property")
      .closest("li");
    fireEvent.click(renameRow!.querySelector("button")!);
    await screen.findByText(/Rename CSS custom property '--brand-color' to '--brand-accent'/);
    expect(onPreviewRename).toHaveBeenCalledWith("--brand-accent");

    fireEvent.click(screen.getByRole("button", { name: "Apply CSS & CSS Modules Plan" }));
    await screen.findByText(/Applied \(applied\)/);
    expect(onApplyPlan).toHaveBeenCalledWith("css-ren-1");

    fireEvent.click(screen.getByRole("button", { name: "Undo / Rollback" }));
    await screen.findByText(/Rolled back transaction tx-css-1/);
    expect(onRollbackTransaction).toHaveBeenCalledWith("tx-css-1");
  });

  it("supports YAML and Properties configuration detection and WAL cross-language property rename", async () => {
    expect(detectRefactorHubLanguage("src/main/resources/application.yml")).toBe("yaml");
    expect(detectRefactorHubLanguage("src/main/resources/application-dev.properties")).toBe(
      "properties",
    );

    const onInspectCapabilities = vi.fn().mockResolvedValue({
      available: true,
      operations: [
        "yaml.diagnostics",
        "yaml.format.preview",
        "yaml.rename.preview",
        "enterprise.inspect",
      ],
      toolchains: {
        engine: "refactorkit-enterprise-ast (0.8.0)",
        springBoot: true,
        jakartaEe: true,
      },
    });
    const onPreviewRename = vi.fn().mockResolvedValue({
      planId: "yaml-ren-1",
      operation: "renameConfigProperty",
      status: "PREVIEW",
      summary: "Rename configuration property 'app.payment.timeout-ms' to 'app.payment.read-timeout-ms'",
      riskLevel: "LOW",
      evidence: "NATIVE_AST",
      affectedFiles: [
        "src/main/resources/application.yml",
        "src/main/resources/application.properties",
      ],
      renderedDiff: "-    timeout-ms: 5000\n+    read-timeout-ms: 5000",
      diffTruncated: false,
      warnings: [],
    });
    const onApplyPlan = vi.fn().mockResolvedValue({
      status: "applied",
      transactionId: "tx-yaml-1",
      affectedFiles: ["src/main/resources/application.yml"],
    });

    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "src/main/resources/application.yml",
          activeLanguage: "yaml",
          managedLanguages: {
            yaml: {
              fileMatchesLanguage: true,
              fileDirty: false,
              cursorLine: 2,
              cursorColumn: 6,
              onInspectCapabilities,
              onPreviewRename,
              onApplyPlan,
            },
          },
        })}
      />,
    );

    await screen.findByText(/refactorkit-enterprise-ast/);
    fireEvent.change(screen.getByLabelText("New YAML Configuration symbol name:"), {
      target: { value: "app.payment.read-timeout-ms" },
    });
    const renameRow = screen
      .getByText("Rename Configuration Property Across YAML / Properties / @Value")
      .closest("li");
    fireEvent.click(renameRow!.querySelector("button")!);
    await screen.findByText(/Rename configuration property 'app\.payment\.timeout-ms'/);
    expect(onPreviewRename).toHaveBeenCalledWith("app.payment.read-timeout-ms");

    fireEvent.click(screen.getByRole("button", { name: "Apply YAML Configuration Plan" }));
    await screen.findByText(/Applied \(applied\)/);
    expect(onApplyPlan).toHaveBeenCalledWith("yaml-ren-1");
  });

  it("supports polyglot Inline, Safe Delete, Change Signature, and dirty-buffer draft overlay apply", async () => {
    const onPreviewInline = vi.fn().mockResolvedValue({
      planId: "py-inline-overlay-1",
      operation: "inlineSymbol",
      status: "PREVIEW",
      summary: "Inline Python constant 'TAX_RATE' across 1 file(s) (unsaved editor draft overlay)",
      riskLevel: "LOW",
      evidence: "NATIVE_AST",
      affectedFiles: ["pricing.py"],
      renderedDiff: "-TAX_RATE = 0.22\n-total = price * TAX_RATE\n+total = price * (0.22)\n",
      diffTruncated: false,
      warnings: [],
      isOverlayPreview: true,
      applyAuthority: "editor-draft",
      draftBufferApplySupported: true,
      draftFileEdits: [
        {
          file: "pricing.py",
          textEdits: [
            { startLine: 0, startCharacter: 0, endLine: 1, endCharacter: 0, newText: "" },
          ],
        },
      ],
    });
    const onPreviewSafeDelete = vi.fn().mockResolvedValue({
      planId: "py-sd-1",
      operation: "safeDelete",
      status: "PREVIEW",
      summary: "Safe delete unused Python declaration 'legacy_discount' (0 external usages)",
      riskLevel: "LOW",
      evidence: "NATIVE_AST",
      affectedFiles: ["pricing.py"],
      renderedDiff: "-def legacy_discount():\n-    return 0\n",
      diffTruncated: false,
      warnings: [],
      isOverlayPreview: true,
      applyAuthority: "editor-draft",
      draftBufferApplySupported: true,
      draftFileEdits: [
        {
          file: "pricing.py",
          textEdits: [
            { startLine: 3, startCharacter: 0, endLine: 5, endCharacter: 0, newText: "" },
          ],
        },
      ],
    });
    const onInspectSignature = vi.fn().mockResolvedValue({
      languageId: "python",
      callableName: "compute_invoice",
      declarationFile: "pricing.py",
      declarationLine: 6,
      declarationCharacter: 4,
      parameters: [
        { index: 0, name: "subtotal", typeAnnotation: "float" },
        { index: 1, name: "tax", typeAnnotation: "float" },
      ],
    });
    const onPreviewChangeSignature = vi.fn().mockResolvedValue({
      planId: "py-sig-1",
      operation: "changeSignature",
      status: "PREVIEW",
      summary: "Change signature of 'compute_invoice' across declaration and 2 call site(s)",
      riskLevel: "MEDIUM",
      evidence: "NATIVE_AST",
      affectedFiles: ["pricing.py"],
      renderedDiff: "-def compute_invoice(subtotal: float, tax: float):\n+def compute_invoice(tax: float, net_amount: float, discount: float = 0.0):\n",
      diffTruncated: false,
      warnings: [],
      isOverlayPreview: true,
      applyAuthority: "editor-draft",
      draftBufferApplySupported: true,
      draftFileEdits: [
        {
          file: "pricing.py",
          textEdits: [
            { startLine: 6, startCharacter: 20, endLine: 6, endCharacter: 48, newText: "tax: float, net_amount: float, discount: float = 0.0" },
          ],
        },
      ],
    });
    const onApplyDraftPreview = vi.fn().mockResolvedValue(["pricing.py"]);
    const onApplyPlan = vi.fn();

    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "pricing.py",
          activeLanguage: "python",
          python: {
            fileIsPythonSource: true,
            fileDirty: true,
            cursorLine: 0,
            cursorColumn: 2,
            onPreviewInline,
            onPreviewSafeDelete,
            onInspectSignature,
            onPreviewChangeSignature,
            onApplyDraftPreview,
            onApplyPlan,
          },
        })}
      />,
    );

    // 1. Dirty-buffer Inline preview -> Apply to Open Editor Buffer(s)
    fireEvent.click(screen.getByRole("button", { name: "Preview Inline" }));
    await screen.findByText(/inlineSymbol — PREVIEW/);
    expect(onPreviewInline).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Apply to Open Editor Buffer(s)" }));
    await screen.findByText(/Applied draft refactoring in memory \(pricing\.py\)/);
    expect(onApplyDraftPreview).toHaveBeenCalledOnce();
    expect(onApplyPlan).not.toHaveBeenCalled();

    // 2. Safe Delete preview on dirty buffer
    fireEvent.click(screen.getByRole("button", { name: "Preview Safe Delete" }));
    await screen.findByText(/safeDelete — PREVIEW/);
    expect(onPreviewSafeDelete).toHaveBeenCalledOnce();

    // 3. Interactive Change Signature (Load -> reorder, rename, add parameter -> Preview)
    fireEvent.click(screen.getByRole("button", { name: "Load Signature" }));
    await screen.findByText(/Editing signature of 'compute_invoice'/);
    expect(onInspectSignature).toHaveBeenCalledOnce();

    // Move parameter #2 ('tax') up to #1
    fireEvent.click(screen.getByRole("button", { name: "Move parameter 2 up" }));
    // Rename parameter #2 ('subtotal') -> 'net_amount'
    fireEvent.change(screen.getByLabelText("Parameter 2 name"), {
      target: { value: "net_amount" },
    });
    // Add parameter #3 ('discount: float = 0.0')
    fireEvent.click(screen.getByRole("button", { name: "+ Add Parameter" }));
    fireEvent.change(screen.getByLabelText("Parameter 3 name"), {
      target: { value: "discount" },
    });
    fireEvent.change(screen.getByLabelText("Parameter 3 type"), {
      target: { value: "float" },
    });
    fireEvent.change(screen.getByLabelText("Parameter 3 default value"), {
      target: { value: "0.0" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Preview Change Signature" }));
    await screen.findByText(/changeSignature — PREVIEW/);
    expect(onPreviewChangeSignature).toHaveBeenCalledWith([
      { originalIndex: 1, name: "tax", typeAnnotation: "float" },
      { originalIndex: 0, name: "net_amount", typeAnnotation: "float" },
      { originalIndex: null, name: "discount", typeAnnotation: "float", defaultValue: "0.0" },
    ]);
  });

  it("audits Java annotation processors and previews/applies/rolls back JDK 21 modernization recipes", async () => {
    const onInspectProcessors = vi.fn().mockResolvedValue({
      available: true,
      buildDescriptors: ["pom.xml"],
      generatedSourceRoots: ["target/generated-sources/annotations"],
      processors: [
        {
          id: "lombok",
          name: "Project Lombok",
          annotatedFileCount: 3,
          sampleFiles: ["src/main/java/com/acme/OrderDto.java"],
          dependencyDeclared: true,
          processorConfigured: false,
        },
        {
          id: "mapstruct",
          name: "MapStruct",
          annotatedFileCount: 1,
          sampleFiles: ["src/main/java/com/acme/OrderMapper.java"],
          dependencyDeclared: true,
          processorConfigured: true,
        },
      ],
      diagnostics: [
        {
          severity: "WARNING",
          code: "java.processor.missingCompilerPath",
          message: "Project Lombok annotations detected in 3 file(s), but annotationProcessorPaths is missing lombok.",
          file: "pom.xml",
        },
      ],
    });
    const onPreviewModernize = vi.fn().mockResolvedValue({
      planId: "java-mod-1",
      operation: "javaModernize",
      status: "PREVIEW",
      summary: "Modernize 1 Java file(s) to JDK 21 (4 transformation(s))",
      riskLevel: "LOW",
      evidence: "NATIVE_AST",
      affectedFiles: ["src/main/java/com/acme/LegacyReport.java"],
      renderedDiff: "-new Integer(42)\n+Integer.valueOf(42)\n-items.get(0)\n+items.getFirst()\n",
      diffTruncated: false,
      warnings: [],
    });
    const onApplyPlan = vi.fn().mockResolvedValue({
      status: "applied",
      transactionId: "tx-java-mod-1",
      affectedFiles: ["src/main/java/com/acme/LegacyReport.java"],
    });
    const onRollbackTransaction = vi.fn().mockResolvedValue({
      status: "rolledBack",
      transactionId: "tx-java-mod-1",
    });

    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "src/main/java/com/acme/LegacyReport.java",
          activeLanguage: "java",
          java: {
            previewCount: 12,
            applyCount: 8,
            canOpenDialog: true,
            onOpenDialog: vi.fn(),
            canCleanupFile: false,
            onCleanupFile: vi.fn(),
            canReopenApplied: false,
            onReopenApplied: vi.fn(),
            onOpenProjectModel: vi.fn(),
            modernize: {
              activeJavaFile: "src/main/java/com/acme/LegacyReport.java",
              activeFileDirty: false,
              onInspectProcessors,
              onPreviewModernize,
              onApplyPlan,
              onRollbackTransaction,
            },
          },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Inspect Processors" }));
    await screen.findByText("Project Lombok");
    expect(screen.getByText(/3 file\(s\) · missing build config/)).toBeDefined();
    expect(screen.getByText(/annotationProcessorPaths is missing lombok/)).toBeDefined();

    fireEvent.change(screen.getByLabelText("Target JDK level"), {
      target: { value: "21" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview Modernization" }));
    await screen.findByText(/javaModernize — PREVIEW/);
    expect(onPreviewModernize).toHaveBeenCalledWith({
      targetJdk: 21,
      scope: "file",
      recipes: [
        "boxed-constructors",
        "string-formatted",
        "stream-to-list",
        "collection-factories",
        "instanceof-pattern",
        "sequenced-collections",
      ],
    });

    fireEvent.click(screen.getByRole("button", { name: "Apply Java Modernization" }));
    await screen.findByText(/Applied JDK 21 modernization \(applied\)/);
    expect(onApplyPlan).toHaveBeenCalledWith("java-mod-1");

    fireEvent.click(screen.getByRole("button", { name: "Undo / Rollback" }));
    await screen.findByText(/Rolled back Java modernization transaction tx-java-mod-1/);
    expect(onRollbackTransaction).toHaveBeenCalledWith("tx-java-mod-1");
  });

  it("maps Vue SFCs (.vue) and Svelte components (.svelte) to managed HTML/Web Refactor Hub actions", async () => {
    expect(detectRefactorHubLanguage("src/Counter.vue")).toBe("html");
    expect(detectRefactorHubLanguage("src/Widget.svelte")).toBe("html");
    expect(detectRefactorHubLanguage("src/orders.component.html")).toBe("html");

    const onInspectCapabilities = vi.fn().mockResolvedValue({
      available: true,
      operations: ["html.diagnostics", "html.format.preview", "html.rename.preview"],
      toolchains: {
        engine: "refactorkit-web-ast (0.8.0)",
        vueSfc: true,
        svelteRunes: true,
        angularTemplates: true,
        tailwindCss: true,
      },
    });
    const onPreviewRename = vi.fn().mockResolvedValue({
      planId: "vue-ren-1",
      operation: "renameSymbol",
      status: "PREVIEW",
      summary: "Rename component binding 'count' to 'totalCount' across 1 file(s)",
      riskLevel: "LOW",
      evidence: "NATIVE_AST",
      affectedFiles: ["src/Counter.vue"],
      renderedDiff: "-const count = ref(0);\n+const totalCount = ref(0);",
      diffTruncated: false,
      warnings: [],
    });

    render(
      <RefactorHubDialog
        {...makeProps({
          activeFilePath: "src/Counter.vue",
          activeLanguage: "html",
          managedLanguages: {
            html: {
              fileMatchesLanguage: true,
              fileDirty: false,
              cursorLine: 7,
              cursorColumn: 42,
              onInspectCapabilities,
              onPreviewRename,
            },
          },
        })}
      />,
    );

    await screen.findByText(/refactorkit-web-ast/);
    fireEvent.change(
      screen.getByLabelText("New HTML · Vue · Svelte · Angular symbol name:"),
      { target: { value: "totalCount" } },
    );
    const renameRow = screen
      .getByText("Rename Component Binding, CSS Class, or DOM ID")
      .closest("li");
    fireEvent.click(renameRow!.querySelector("button")!);
    await screen.findByText(/Rename component binding 'count' to 'totalCount'/);
    expect(onPreviewRename).toHaveBeenCalledWith("totalCount");
  });
});
