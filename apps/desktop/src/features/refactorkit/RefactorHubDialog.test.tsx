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
    expect(detectRefactorHubLanguage("src/index.tsx")).toBe("typescript");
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
});
