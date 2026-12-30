// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  managedLanguageForFile,
  supportsManagedFormat,
  supportsManagedRename,
  useMultiLanguageDiagnosticsController,
} from "./useMultiLanguageDiagnosticsController";
import {
  collectEnterpriseUnsavedOverlays,
  collectManagedUnsavedOverlays,
  listDirtyEnterpriseFiles,
} from "./managedLanguageOverlays";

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
    expect(managedLanguageForFile("public/index.html")).toBe("html");
    expect(managedLanguageForFile("src/Counter.vue")).toBe("html");
    expect(managedLanguageForFile("src/Widget.svelte")).toBe("html");
    expect(managedLanguageForFile("src/orders.component.html")).toBe("html");
    expect(managedLanguageForFile("styles/Card.module.css")).toBe("css");
    expect(managedLanguageForFile("styles/theme.scss")).toBe("css");
    expect(managedLanguageForFile("src/main/resources/application.yml")).toBe("yaml");
    expect(managedLanguageForFile("src/main/resources/application.yaml")).toBe("yaml");
    expect(managedLanguageForFile("src/main/resources/application-prod.properties")).toBe("properties");
    expect(managedLanguageForFile("src/Main.java")).toBeNull();

    expect(supportsManagedFormat("python")).toBe(true);
    expect(supportsManagedFormat("go")).toBe(true);
    expect(supportsManagedFormat("html")).toBe(true);
    expect(supportsManagedFormat("css")).toBe(true);
    expect(supportsManagedFormat("yaml")).toBe(true);
    expect(supportsManagedFormat("properties")).toBe(true);
    expect(supportsManagedFormat("scala")).toBe(false);
    expect(supportsManagedFormat("typescript")).toBe(false);
    expect(supportsManagedRename("groovy")).toBe(true);
    expect(supportsManagedRename("typescript")).toBe(true);
    expect(supportsManagedRename("html")).toBe(true);
    expect(supportsManagedRename("css")).toBe(true);
    expect(supportsManagedRename("csharp")).toBe(true);

    // Full-stack web overlay sharing across dirty .html, .vue, .svelte, .css, and .tsx/.ts tabs
    const webOverlays = collectManagedUnsavedOverlays(
      {
        tabs: [
          { filePath: "public/index.html", isDirty: true },
          { filePath: "src/Counter.vue", isDirty: true },
          { filePath: "src/Widget.svelte", isDirty: true },
          { filePath: "styles/app.css", isDirty: true },
          { filePath: "src/Button.tsx", isDirty: true },
          { filePath: "src/lib.rs", isDirty: true },
        ],
        contents: {
          "public/index.html": "<button class=\"draft-cta\">Go</button>",
          "src/Counter.vue": "<template><span class=\"draft-cta\">{{ count }}</span></template>",
          "src/Widget.svelte": "<span class=\"draft-cta\">{score}</span>",
          "styles/app.css": ".draft-cta { color: red; }",
          "src/Button.tsx": "export const Button = () => <button className=\"draft-cta\" />;",
          "src/lib.rs": "pub fn ignored() {}",
        },
      },
      "html",
      "public/index.html",
    );
    expect(webOverlays.unsavedContent).toContain("draft-cta");
    expect(webOverlays.unsavedOverlays?.map((o) => o.file)).toEqual([
      "src/Counter.vue",
      "src/Widget.svelte",
      "styles/app.css",
      "src/Button.tsx",
    ]);

    // Enterprise JVM & configuration overlay sharing across dirty .yml, .properties, .java, and .kt tabs
    const enterpriseState = {
      tabs: [
        { filePath: "src/main/resources/application.yml", isDirty: true },
        { filePath: "src/main/resources/application-dev.properties", isDirty: true },
        { filePath: "src/main/java/com/acme/PaymentProperties.java", isDirty: true },
        { filePath: "src/main/kotlin/com/acme/OrderConfig.kt", isDirty: true },
        { filePath: "src/lib.rs", isDirty: true },
      ],
      contents: {
        "src/main/resources/application.yml": "app:\n  timeout-ms: 5000\n",
        "src/main/resources/application-dev.properties": "app.timeout-ms=1000\n",
        "src/main/java/com/acme/PaymentProperties.java": "@ConfigurationProperties(\"app\") class PaymentProperties {}",
        "src/main/kotlin/com/acme/OrderConfig.kt": "class OrderConfig",
        "src/lib.rs": "pub fn ignored() {}",
      },
    };
    const yamlOverlays = collectManagedUnsavedOverlays(
      enterpriseState,
      "yaml",
      "src/main/resources/application.yml",
    );
    expect(yamlOverlays.unsavedContent).toContain("timeout-ms: 5000");
    expect(yamlOverlays.unsavedOverlays?.map((o) => o.file)).toEqual([
      "src/main/resources/application-dev.properties",
      "src/main/java/com/acme/PaymentProperties.java",
      "src/main/kotlin/com/acme/OrderConfig.kt",
    ]);
    expect(collectEnterpriseUnsavedOverlays(enterpriseState)).toHaveLength(4);
    expect(listDirtyEnterpriseFiles(enterpriseState)).toHaveLength(4);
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
