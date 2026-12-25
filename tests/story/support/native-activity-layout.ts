import assert from "node:assert/strict";

/** Exercise the real primary rail, editor tabs and grouped views in the mixed JVM fixture. */
export async function assertNativeActivityLayout(
  browser: WebdriverIO.Browser,
  openKotlinFile: () => Promise<void>,
) {
  const rail = browser.$('nav[aria-label="Primary activity"]');
  const tab = (name: string) => rail.$(`[role="tab"][aria-label="${name}"]`);
  const activeJava = browser.$('[aria-label="Editor tabs"] [role="tab"][aria-selected="true"]');
  const javaPath = await activeJava.getAttribute("data-path");
  assert.match(javaPath ?? "", /\.java$/u);

  await tab("Project").click();
  await browser.$('section[aria-label="Java project context"]').waitForDisplayed();
  await tab("Run").click();
  await browser.$('[aria-label="Java execution"]').waitForDisplayed();
  await tab("Structure").click();
  await browser.$('section[aria-label="Java file structure"]').waitForDisplayed();
  await openKotlinFile();
  await browser.$('section[aria-label="Kotlin Structure"]').waitForDisplayed();
  assert.equal(await tab("Structure").getAttribute("aria-selected"), "true");
  assert.equal(await tab("Kotlin Structure").isExisting(), false);
  assert.equal(await tab("Java Run").isExisting(), false);
  assert.equal(await tab("Java Project").isExisting(), false);
  assert.equal(await tab("Java Intelligence").isExisting(), false);

  await tab("Navigation").click();
  await browser.$('[aria-label="Java intelligence"]').waitForDisplayed();
  const view = browser.$('select[aria-label="Navigation view"]');
  await view.selectByVisibleText("Kotlin Project Symbols");
  await browser.$('section[aria-label="Kotlin Project Symbols"]').waitForDisplayed();
  assert.equal(await tab("Navigation").getAttribute("aria-selected"), "true");
  assert.equal(await tab("Kotlin Project Symbols").isExisting(), false);
  await view.selectByVisibleText("Java");
  await browser.$('[aria-label="Java intelligence"]').waitForDisplayed();
  await browser.$(`[aria-label="Editor tabs"] [role="tab"][data-path="${javaPath}"]`).click();
  await tab("Structure").click();
  await browser.$('section[aria-label="Java file structure"]').waitForDisplayed();
}
