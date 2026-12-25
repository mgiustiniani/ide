import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import type { NativeDesktopApplication } from "./native-desktop-application.js";
import { assertReadablePatch } from "./native-diff-review.js";
import { pasteNativeText } from "./native-text-input.js";

interface CleanupFixture {
  app: NativeDesktopApplication;
  savedFile: string;
  projectFile: string;
  sdk: string;
  traceFile: string;
  formatter?: { path: string; name: string; xml: string };
  verifyInputs(allowCleanedFile?: boolean): Promise<void>;
  verifyAppliedBuild(): Promise<void>;
}

async function previewOrderedJavaCleanup(fixture: CleanupFixture) {
  const { app, projectFile, sdk, traceFile, formatter } = fixture;
  const readTrace = async () => (await readFile(traceFile, "utf8"))
    .trim().split("\n").map((line) => JSON.parse(line));
  const traceStart = (await readTrace()).length;
  const formatterDigest = formatter && createHash("sha256").update(
    ["java-formatter-profile-v1", formatter.path, formatter.name, formatter.xml].join("\0"),
  ).digest("hex");
  const browser = app.browser();
  await browser.$("button=Commands").click();
  const palette = browser.$('[role="dialog"][aria-label="Command palette"]');
  await palette.waitForDisplayed();
  await pasteNativeText(app, palette.$('[aria-label="Search commands"]'), "Review Java File Cleanup");
  await palette.$('[role="option"][aria-label^="Review Java File Cleanup"]').click();
  const dialog = browser.$('[role="dialog"][aria-modal="true"]');
  await dialog.$("button=Preview").waitForEnabled({ timeout: 10_000 });
  await dialog.$("button=Preview").click();
  await dialog.$("button=Apply").waitForEnabled({ timeout: 40_000 });
  await fixture.verifyInputs();
  const previewTrace = (await readTrace()).slice(traceStart);
  const request = previewTrace.filter((row) => row.event === "refactorkit.daemon.rpc.request" &&
    row.details.method === "refactor.preview").at(-1)?.details.params;
  assert.equal(request?.operation, "cleanupFile");
  assert.equal(request?.languageId, "java");
  assert.equal(request?.symbol, undefined);
  assert.deepEqual(request?.arguments, { file: projectFile });
  assert.equal(request?.javaContext.sdkHome, sdk);
  assert.deepEqual(request?.formatterProfile, formatter && {
    path: formatter.path, profileName: formatter.name, xml: formatter.xml,
  });
  const plan = previewTrace.filter((row) => row.event === "refactorkit.daemon.rpc.response" &&
    row.details.method === "refactor.preview").at(-1)?.details.response.result;
  assert.equal(plan?.operation, "cleanupFile");
  assert.deepEqual(plan?.affectedFiles, [projectFile]);
  assert.equal(plan?.formatterProfileSha256, formatterDigest);
  const diff = await dialog.$("pre").getText();
  assert.match(diff, /-\s*import java\.util\.List;/u);
  assert.ok(typeof plan.renderedDiff === "string");
  await assertReadablePatch(app, '[role="dialog"] pre[aria-label="RefactorKit unified diff"]', plan.renderedDiff);
  assert.ok(typeof plan.planId === "string" && plan.planId.length > 0);
  if (formatter) {
    assert.ok((await dialog.getText()).includes(`RefactorKit used the workspace Eclipse formatter profile “${formatter.name}”`));
  }
  return { dialog, planId: plan.planId as string, formatterDigest, diff: plan.renderedDiff as string,
    trace: async () => (await readTrace()).slice(traceStart) };
}

async function applyOrderedJavaCleanup(
  fixture: CleanupFixture,
  review: Awaited<ReturnType<typeof previewOrderedJavaCleanup>>,
) {
  const { dialog, planId, formatterDigest, trace } = review;
  await dialog.$("button=Apply").click();
  await dialog.$(".//*[@role='status'][starts-with(normalize-space(.), 'Refactoring applied successfully.')]")
    .waitForDisplayed({ timeout: 45_000 });
  const applyTrace = await trace();
  const applications = applyTrace.filter((row) => row.event === "refactorkit.daemon.rpc.request" &&
    row.details.method === "refactor.apply");
  assert.equal(applications.length, 1);
  assert.equal(applications[0].details.params.planId, planId);
  assert.equal(applications[0].details.params.formatterProfileSha256, formatterDigest);
  const applied = await readFile(fixture.savedFile, "utf8");
  assert.doesNotMatch(applied, /import java\.util\.List;/u);
  await fixture.verifyInputs(true);
  await fixture.verifyAppliedBuild();
  return applied;
}

export async function reviewOrderedJavaCleanup(fixture: CleanupFixture): Promise<void> {
  const { savedFile } = fixture;
  const review = await previewOrderedJavaCleanup(fixture);
  const { dialog } = review;
  const applied = await applyOrderedJavaCleanup(fixture, review);
  assert.match(applied, /public (?:final )?class Runner\s*\n\s*\{/u);

  const edited = `${applied}\n// A later edit must survive a refused rollback.\n`;
  await writeFile(savedFile, edited);
  await dialog.$("button=Rollback").click();
  const retry = dialog.$("button=Retry Rollback");
  await retry.waitForEnabled({ timeout: 30_000 });
  assert.ok((await dialog.getText()).includes("Rollback was not started."));
  assert.equal(await readFile(savedFile, "utf8"), edited);
  await fixture.verifyInputs(true);
  await writeFile(savedFile, applied);
  await retry.click();
  await dialog.$(".//*[@role='status'][starts-with(normalize-space(.), 'Refactoring rolled back.')]")
    .waitForDisplayed({ timeout: 60_000 });
  await fixture.verifyInputs();
  await dialog.$("button=Cancel").click();
  await dialog.waitForExist({ reverse: true });
}

export function cleanupModulePreferences(indent: number, brace: "next_line" | "end_of_line"): string {
  return [
    "eclipse.preferences.version=1",
    "org.eclipse.jdt.core.formatter.tabulation.char=space",
    `org.eclipse.jdt.core.formatter.tabulation.size=${indent}`,
    `org.eclipse.jdt.core.formatter.indentation.size=${indent}`,
    `org.eclipse.jdt.core.formatter.brace_position_for_type_declaration=${brace}`,
    "",
  ].join("\n");
}

interface CleanupPreferencesFixture extends CleanupFixture {
  preferencesPath: string;
  journalPath: string;
  synchronize(): Promise<void>;
}

async function transactionFiles(directory: string): Promise<string[]> {
  try { return (await readdir(directory)).filter((name) => name.endsWith(".json")).sort(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function reviewJavaCleanupWithModulePreferences(fixture: CleanupPreferencesFixture): Promise<void> {
  const { app, preferencesPath, journalPath } = fixture;
  const original = await readFile(preferencesPath);
  const journals = await transactionFiles(journalPath);
  const first = await previewOrderedJavaCleanup(fixture);
  assert.deepEqual(await readFile(preferencesPath), original);
  assert.match(first.diff, /^\+\{$/mu, "Preview should put the type brace on a new line");
  try {
    const changed = cleanupModulePreferences(8, "end_of_line");
    await writeFile(preferencesPath, changed);
    await first.dialog.$("button=Apply").click();
    const browser = app.browser();
    await browser.waitUntil(async () => /refused to apply|Synchronize the project and preview again\./u
      .test(await first.dialog.getText()), { timeout: 30_000 });
    const trace = await first.trace();
    const apply = trace.find((row) => row.event === "refactorkit.daemon.rpc.request" &&
      row.details.method === "refactor.apply" && row.details.params.planId === first.planId);
    assert.ok(apply, "The reviewed plan must reach the native provider");
    const result = trace.find((row) => row.event === "refactorkit.daemon.rpc.response" &&
      row.details.method === "refactor.apply" && row.details.requestId === apply.details.requestId);
    assert.equal(result?.details.response.error?.code, -32008);
    assert.equal(result?.details.response.error?.data?.refusalCode, "java.context.snapshotStale");
    assert.equal(await readFile(preferencesPath, "utf8"), changed);
    await fixture.verifyInputs();
    assert.deepEqual(await transactionFiles(journalPath), journals);
    assert.equal(await first.dialog.$("button=Apply").isEnabled(), false);
    assert.match(await first.dialog.getText(), /Synchronize the project and preview again\./u);
    await first.dialog.$("button=Cancel").click();
    await first.dialog.waitForExist({ reverse: true });
    await fixture.synchronize();

    const second = await previewOrderedJavaCleanup(fixture);
    assert.notEqual(second.planId, first.planId);
    assert.equal(await readFile(preferencesPath, "utf8"), changed);
    const applied = await applyOrderedJavaCleanup(fixture, second);
    assert.match(applied, /^public (?:final )?class Runner \{$/mu);
    assert.match(applied, /^ {8}public static String result\(/mu);
    assert.equal(await readFile(preferencesPath, "utf8"), changed);
    const written = (await transactionFiles(journalPath)).filter((file) => !journals.includes(file));
    assert.equal(written.length, 1);
    await second.dialog.$("button=Rollback").click();
    await second.dialog.$(".//*[@role='status'][starts-with(normalize-space(.), 'Refactoring rolled back.')]")
      .waitForDisplayed({ timeout: 60_000 });
    await fixture.verifyInputs();
    assert.equal(await readFile(preferencesPath, "utf8"), changed);
    await second.dialog.$("button=Cancel").click();
    await second.dialog.waitForExist({ reverse: true });
  } finally {
    await writeFile(preferencesPath, original);
  }
}
