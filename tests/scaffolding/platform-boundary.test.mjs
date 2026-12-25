import assert from "node:assert/strict";
import { test } from "node:test";
import { ESLint } from "eslint";

const lint = new ESLint();
const source = 'export { invoke } from "@tauri-apps/api/core";';

for (const layer of ["packages/ui", "packages/web-core", "apps/web"]) {
  test(`${layer} rejects direct native IPC dependencies`, async () => {
    const [result] = await lint.lintText(source, { filePath: `${layer}/src/boundary-probe.ts` });
    assert.ok(result.messages.some(({ ruleId }) => ruleId === "no-restricted-imports"));
  });
}

test("the Tauri adapter may depend on the native IPC API", async () => {
  const [result] = await lint.lintText(source, { filePath: "packages/tauri-adapters/src/boundary-probe.ts" });
  assert.equal(result.errorCount, 0);
});

test("saved Kotlin review consumes its provider port instead of native adapters", async () => {
  const filePath = "apps/desktop/src/features/kotlin/boundary-probe.ts";
  for (const dependency of [source, 'export { applyKotlinEdit } from "@ide/tauri-adapters";']) {
    const [result] = await lint.lintText(dependency, { filePath });
    assert.ok(result.messages.some(({ ruleId }) => ruleId === "no-restricted-imports"));
  }
});

test("Java refactoring reviews consume provider ports instead of native adapters", async () => {
  const filePath = "apps/desktop/src/features/refactorkit-java/boundary-probe.ts";
  for (const dependency of [source, 'export { TauriJavaLspRefactoringAdapter } from "@ide/tauri-adapters";']) {
    const [result] = await lint.lintText(dependency, { filePath });
    assert.ok(result.messages.some(({ ruleId }) => ruleId === "no-restricted-imports"));
  }
});

test("the shared agent terminal cannot depend on Pi wire types", async () => {
  const [result] = await lint.lintText(
    'export type { PiWorkspaceAgentAttachment } from "@ide/contracts";',
    { filePath: "apps/desktop/src/features/agent-terminal/boundary-probe.ts" },
  );
  assert.ok(result.messages.some(({ ruleId }) => ruleId === "no-restricted-imports"));
});

test("the agent workbench depends on launch capabilities rather than a terminal controller or Pi wire", async () => {
  const filePath = "apps/desktop/src/features/agent-workbench/boundary-probe.ts";
  for (const source of [
    'import type { WorkspaceTerminalController } from "@ide/web-core/terminal/WorkspaceTerminalController";',
    'export type { PiWorkspaceAgentPort } from "@ide/web-core/ports";',
    'export { invoke } from "@tauri-apps/api/core";',
  ]) {
    const [result] = await lint.lintText(source, { filePath });
    assert.ok(result.messages.some(({ ruleId }) => ruleId === "no-restricted-imports"));
  }
});

test("the database workbench and catalog cannot depend on JDBC or native adapters", async () => {
  for (const filePath of ["apps/desktop/src/features/database/boundary-probe.ts", "packages/web-core/src/database/boundary-probe.ts"]) {
    for (const source of [
      'export type { JavaDatabasePort } from "@ide/web-core/ports";',
      'export { TauriJavaDatabaseAdapter } from "@ide/tauri-adapters/java-database-tauri";',
      'export { invoke } from "@tauri-apps/api/core";',
    ]) {
      const [result] = await lint.lintText(source, { filePath });
      assert.ok(result.messages.some(({ ruleId }) => ruleId === "no-restricted-imports"));
    }
  }
});
