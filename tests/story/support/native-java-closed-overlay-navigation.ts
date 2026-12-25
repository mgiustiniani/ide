import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import type { NativeDesktopApplication } from "./native-desktop-application.js";
import { textKeySequence, type NativeEditorSurface } from "./native-editor-surface.js";

interface JavaSource {
  path: string;
  text: string;
}

interface NavigationFixture {
  main: JavaSource;
  superclass: JavaSource;
  contract: JavaSource;
  implementation: JavaSource;
}

interface NavigationDriver {
  browser: ReturnType<NativeDesktopApplication["browser"]>;
  surface: NativeEditorSurface;
  file(path: string): string;
  position(source: JavaSource, token: string): Promise<void>;
  assertCursor(source: JavaSource, token: string): Promise<void>;
  synchronize(): Promise<void>;
}

function overlaySources(fixture: NavigationFixture) {
  return {
    main: { ...fixture.main, text: fixture.main.text.replace(".greet()", ".draftGreeting()") },
    contract: { ...fixture.contract, text: fixture.contract.text.replace("greet()", "draftGreeting()") },
    implementation: {
      ...fixture.implementation,
      text: fixture.implementation.text
        .replace("public class", "public final class")
        .replace("implements", "extends BaseHelper implements")
        .replace("greet()", "draftGreeting()"),
    },
  };
}

async function openSource({ browser, surface }: NavigationDriver, source: JavaSource) {
  await browser.$('[role="tab"][aria-label="Files"]').click();
  const parts = source.path.split("/");
  for (let depth = 1; depth < parts.length; depth++) {
    await surface.activateTreeItem(parts.slice(0, depth).join("/"), "aria-expanded");
  }
  await surface.open(source.path, source.text);
}

async function typeAtCursor(
  driver: NavigationDriver, source: JavaSource, token: string, text: string, replaceCount = 0,
) {
  await driver.position(source, token);
  for (let index = 0; index < replaceCount; index++) await driver.browser.keys(["Shift", "ArrowRight"]);
  try {
    await driver.browser.performActions([{
      type: "key", id: "java-overlay-edit", actions: textKeySequence(text),
    }]);
  } finally {
    await driver.browser.releaseActions();
  }
}

async function editDrafts(driver: NavigationDriver, drafts: ReturnType<typeof overlaySources>, fixture: NavigationFixture) {
  for (const [saved, draft] of [
    [fixture.main, drafts.main],
    [fixture.contract, drafts.contract],
    [fixture.implementation, drafts.implementation],
  ]) {
    await openSource(driver, saved);
    await typeAtCursor(driver, saved, "greet()", "draftGreeting", "greet".length);
    if (saved.path === fixture.implementation.path) {
      const renamed = { ...saved, text: saved.text.replace("greet()", "draftGreeting()") };
      await typeAtCursor(driver, renamed, "implements", "extends BaseHelper ");
      const extended = { ...renamed, text: renamed.text.replace("implements", "extends BaseHelper implements") };
      await typeAtCursor(driver, extended, "class", "final ");
    }
    await driver.surface.assertBuffer(draft.path, draft.text);
    await driver.surface.assertDirty(draft.path, true);
  }
}

async function traceRows() {
  const trace = process.env.IDE_JAVA_CONTEXT_TRACE_PATH;
  assert.ok(trace);
  return (await readFile(trace, "utf8")).trim().split("\n").map(line => JSON.parse(line));
}

async function assertOverlayQuery(start: number, kind: string, drafts: ReturnType<typeof overlaySources>) {
  const rows = (await traceRows()).slice(start);
  const sent = rows.find(row => row.event === "refactorkit.daemon.rpc.request" &&
    row.details.method === "intelligence.query" && row.details.params.kind === kind)?.details;
  assert.ok(sent, `Java ${kind} never reached RefactorKit.`);
  assert.equal(sent.params.sourceAuthority.kind, "immutable-editor-overlay");
  assert.match(sent.params.expectedOverlayHash, /^[a-f0-9]{64}$/);
  const received = rows.find(row => row.event === "refactorkit.daemon.rpc.response" &&
    row.details.requestId === sent.requestId && row.details.method === "intelligence.query")?.details.response.result;
  assert.equal(received?.status, "ready");
  assert.equal(received?.sourceAuthority.overlayHash, sent.params.expectedOverlayHash);
  assert.equal(received.snapshotHash, sent.params.expectedSnapshotHash);
  assert.equal(received.contextHash, sent.params.javaContext.expectedContextHash);
  for (const draft of Object.values(drafts)) {
    const relative = draft.path.slice("project/".length);
    const captured = sent.params.sourceAuthority.documents.find(({ path }: { path: string }) => path === relative);
    assert.equal(captured?.content, draft.text);
    const receipt = received.sourceAuthority.documents.find(({ path }: { path: string }) => path === relative);
    assert.equal(receipt?.version, captured.version);
  }
}

async function queryResult(
  driver: NavigationDriver, source: JavaSource, token: string, operation: string,
  selector: string, kind: string, drafts: ReturnType<typeof overlaySources>,
) {
  const { browser } = driver;
  await driver.position(source, token);
  await browser.$('[role="tab"][aria-label="Navigation"]').click();
  const panel = browser.$('section[aria-label="Java intelligence"]');
  const action = panel.$(`button=${operation}`);
  await browser.waitUntil(() => action.isEnabled(), { timeout: 15_000, timeoutMsg: `${operation} did not admit the captured drafts.` });
  await action.scrollIntoView({ block: "center", inline: "nearest" });
  await action.waitForClickable({ timeout: 5_000 });
  const start = (await traceRows()).length;
  await action.click();
  const listLabel = kind === "typeDefinition" ? "Java type definition results" :
    kind === "implementations" ? "Java implementation results" : "Java hierarchy results";
  const list = panel.$(`ul[aria-label="${listLabel}"]`);
  await list.waitForDisplayed({ timeout: 20_000, timeoutMsg: `${operation} did not show a result list.` });
  const result = list.$(selector);
  await result.waitForDisplayed({ timeout: 20_000, timeoutMsg: `${operation} did not show the draft-only target.` });
  await assertOverlayQuery(start, kind, drafts);
  return result;
}

async function refuseChangedBase(driver: NavigationDriver, fixture: NavigationFixture, drafts: ReturnType<typeof overlaySources>, result: Awaited<ReturnType<typeof queryResult>>) {
  const path = driver.file(fixture.main.path);
  const external = `${fixture.main.text}\n// external source update\n`;
  const results = driver.browser.$('ul[aria-label="Java implementation results"]');
  await result.scrollIntoView({ block: "center", inline: "nearest" });
  await result.waitForClickable({ timeout: 5_000 });
  await writeFile(path, external);
  try {
    try {
      if (await results.isExisting()) await result.click();
    } catch (error) {
      if (await results.isExisting()) throw error;
    }
    const outcome = await driver.browser.waitUntil(async () => {
      if (await driver.surface.tab(drafts.implementation.path).getAttribute("aria-selected") === "true") return "opened";
      const notice = await driver.browser.execute((file) => ({
        refused: [...document.querySelectorAll('p[role="status"]')].some(element =>
          element.getClientRects().length > 0 && element.textContent?.startsWith(
            "A saved file used by Java navigation changed or could not be read.",
          ),
        ),
        externalChange: [...document.querySelectorAll('[role="status"][aria-label="Other open files changed on disk"] li')].some(element =>
          element.getClientRects().length > 0 && element.textContent?.trim() === `${file} — changed on disk`,
        ),
      }), fixture.main.path);
      if (notice.refused) return "refused";
      return notice.externalChange && !await results.isExisting() && "withdrawn";
    }, { timeout: 10_000, timeoutMsg: "The changed source did not retire the displayed implementation." });
    assert.ok(outcome === "refused" || outcome === "withdrawn", "The stale implementation result opened after its saved base changed.");
    assert.equal(await driver.surface.tab(drafts.contract.path).getAttribute("aria-selected"), "true");
    await driver.surface.assertBuffer(drafts.contract.path, drafts.contract.text);
    assert.equal(await readFile(path, "utf8"), external);
    return outcome;
  } finally {
    await writeFile(path, fixture.main.text);
  }
}

export async function verifyJavaClosedOverlayNavigation(driver: NavigationDriver, fixture: NavigationFixture) {
  const drafts = overlaySources(fixture);
  await editDrafts(driver, drafts, fixture);

  const cases = [
    [drafts.main, "GreetingImpl()", "Type definition", `button[aria-label^="Open type definition in ${drafts.implementation.path} "]`, "typeDefinition", "GreetingImpl"],
    [fixture.superclass, "BaseHelper", "Subtypes", "button*=GreetingImpl", "typeHierarchy", "GreetingImpl"],
    [drafts.main, "run()", "Calls made", "button*=GreetingImpl#draftGreeting()", "callHierarchy", "draftGreeting"],
    [drafts.contract, "draftGreeting()", "Implementations (RefactorKit)", "button*=GreetingImpl", "implementations", "draftGreeting"],
  ] as const;
  await openSource(driver, fixture.superclass);
  let staleImplementation: "refused" | "withdrawn" | undefined;
  for (const [source, token, operation, selector, kind, expectedToken] of cases) {
    const resolve = () => queryResult(driver, source, token, operation, selector, kind, drafts);
    let result = await resolve();
    if (kind === "implementations") {
      staleImplementation = await refuseChangedBase(driver, fixture, drafts, result);
      await driver.synchronize();
      result = await resolve();
    }
    await result.click();
    await driver.assertCursor(drafts.implementation, expectedToken);
    await driver.surface.assertBuffer(drafts.implementation.path, drafts.implementation.text);
  }
  await driver.position(drafts.contract, "draftGreeting()");
  const keyboardQueryStart = (await traceRows()).length;
  await driver.browser.keys(["Control", "F12"]);
  await driver.assertCursor(drafts.implementation, "draftGreeting");
  await assertOverlayQuery(keyboardQueryStart, "implementations", drafts);
  for (const [saved, draft] of [
    [fixture.main, drafts.main],
    [fixture.contract, drafts.contract],
    [fixture.implementation, drafts.implementation],
  ]) {
    assert.equal(await readFile(driver.file(saved.path), "utf8"), saved.text);
    await driver.surface.tab(saved.path).click();
    await driver.surface.discardUsingDisk(saved.path, saved.text, { expectedBuffer: draft.text });
  }
  assert.ok(staleImplementation);
  return staleImplementation;
}
