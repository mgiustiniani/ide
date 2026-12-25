import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { NativeCSymbolNavigation } from "./native-c-symbol-navigation.js";
import { pasteNativeText } from "./native-text-input.js";

const run = promisify(execFile);

export class NativeCRename {
  readonly fixture = new NativeCSymbolNavigation();
  #managed: boolean;
  #renamed: string;
  #external: string;

  constructor(managed: boolean) {
    this.#managed = managed;
    this.#renamed = this.fixture.original("first.c").replaceAll("square", "square_local");
    this.#external = this.#renamed + "/* external change */\n";
  }

  private browser() { return this.fixture.browser(); }
  private dialog() { return this.browser().$('dialog[aria-modal="true"]'); }
  private async read(file: string) { return readFile(this.fixture.source(file), "utf8"); }

  async prepare() {
    await this.fixture.prepare({ openFirst: true });
    await this.compile();
  }

  async preview() {
    const file = this.fixture.original("first.c");
    await this.fixture.placeCursor("first.c", file.indexOf("square"));
    await this.browser().keys("F2");
    await this.dialog().waitForDisplayed({ timeout: 15_000 });
    const input = this.dialog().$("input");
    await pasteNativeText(this.fixture.app(), input, "square_local");
    assert.equal(await input.getValue(), "square_local");
    await this.dialog().$("button=Preview").waitForEnabled({ timeout: 5_000 });
    await this.dialog().$("button=Preview").click();
    const preview = this.dialog().$('section[aria-label="C rename preview"]');
    const alert = this.dialog().$('[role="alert"]');
    await this.browser().waitUntil(async () => await preview.isDisplayed() || await alert.isDisplayed(), {
      timeout: 50_000, timeoutMsg: "The C rename review returned neither a diff nor a refusal",
    });
    if (await alert.isDisplayed()) throw new Error(await alert.getText());
  }

  async assertPreview() {
    const diff = await this.dialog().$('[aria-label="RefactorKit unified diff"]').getText();
    assert.match(diff, /\+\+\+ b\/first\.c/);
    assert.ok(diff.includes("static int square_local(int x)") && diff.includes("return square_local(3)"));
    assert.doesNotMatch(diff, /(?:\+\+\+ b|--- a)\/second\.c/);
    assert.equal(await this.dialog().$("button=Apply").isEnabled(), this.#managed);
    await this.fixture.assertDisk();
  }

  async apply() {
    await this.dialog().$("button=Apply").click();
  }

  async assertApplied() {
    await this.dialog().$("p=C rename applied.").waitForDisplayed({ timeout: 55_000 });
    assert.equal(await this.read("first.c"), this.#renamed);
    assert.equal(await this.read("second.c"), this.fixture.original("second.c"));
    await this.compile();
  }

  async editExternallyAndUndo() {
    await this.dialog().$("button=Close").click();
    await this.dialog().waitForDisplayed({ reverse: true, timeout: 5_000 });
    await this.fixture.editor().assertBuffer("first.c", this.#renamed);
    await writeFile(this.fixture.source("first.c"), this.#external);
    await this.openUndo();
    await this.dialog().$("button=Undo").click();
  }

  private async openUndo() {
    await this.browser().keys(["Control", "Shift", "p"]);
    const palette = this.browser().$('[role="dialog"][data-command-palette]');
    await palette.waitForDisplayed({ timeout: 5_000 });
    const command = "Undo Last C Rename";
    const filter = palette.$('[aria-label="Search commands"]');
    await pasteNativeText(this.fixture.app(), filter, command);
    assert.equal(await filter.getValue(), command);
    const choice = palette.$('[role="option"][aria-label="Undo Last C Rename C"]');
    await choice.waitForDisplayed({ timeout: 5_000 });
    await choice.click();
    await this.dialog().$("button=Undo").waitForEnabled({ timeout: 5_000 });
  }

  async assertConflict() {
    const alert = this.dialog().$('[role="alert"]');
    await alert.waitForDisplayed({ timeout: 55_000 });
    assert.match(await alert.getText(), /left it unchanged/i);
    assert.equal(await this.read("first.c"), this.#external);
  }

  async restorePostimage() {
    await writeFile(this.fixture.source("first.c"), this.#renamed);
    await this.dialog().$("button=Undo").click();
  }

  async assertRolledBack() {
    await this.dialog().$("p=C rename undone.").waitForDisplayed({ timeout: 55_000 });
    await this.fixture.assertDisk();
    await this.fixture.editor().assertBuffer("first.c", this.fixture.original("first.c"));
    await this.compile();
  }

  async previewThenDrift() {
    await this.dialog().$("button=Close").click();
    await this.preview();
    await this.assertPreview();
    await this.fixture.writeDatabase(true);
    await this.apply();
  }

  async assertStale() {
    const alert = this.dialog().$('[role="alert"]');
    await alert.waitForDisplayed({ timeout: 55_000 });
    assert.match(await alert.getText(), /changed|retired|refused/i);
    await this.fixture.assertDisk();
  }

  async close() {
    await this.dialog().$("button=Close").click();
    await this.fixture.app().closeNativeWindow();
  }

  async assertClosed() {
    await this.fixture.assertClosed(this.#managed);
    const streams = (await this.fixture.daemonRequestTraces()).map(({ requests }) => requests);
    const requests = streams.flat();
    const previews = streams.filter(stream => stream.some(item => item.method === "c.preview"));
    const applications = requests.filter(item => item.method === "refactor.apply");
    const rollbacks = requests.filter(item => item.method === "patch.rollback");
    assert.equal(previews.length, this.#managed ? 2 : 1);
    assert.equal(applications.length, this.#managed ? 2 : 0);
    assert.equal(rollbacks.length, this.#managed ? 2 : 0);
    if (this.#managed) await this.assertTransactions(previews, rollbacks.map(item => item.params));
  }

  private async assertTransactions(
    previews: readonly (readonly { method: string; params?: Record<string, unknown> }[])[],
    rollbacks: readonly (Record<string, unknown> | undefined)[],
  ) {
    const planIds = previews.map(stream => {
      const mutations = stream.filter(item => item.method === "refactor.apply");
      assert.equal(mutations.length, 1, "Apply uses the daemon that retained its preview");
      assert.deepEqual(Object.keys(mutations[0].params ?? {}), ["planId"]);
      const id = mutations[0].params?.planId;
      assert.match(String(id), /^plan-[\da-f-]+$/);
      return id;
    });
    assert.equal(new Set(planIds).size, 2);
    const journal = await readdir(this.fixture.source(".refactorkit/transactions"));
    const records = journal.filter(file => file.endsWith(".json"));
    assert.equal(records.length, 1, "The stale Apply must not create another transaction");
    const [record] = records;
    for (const rollback of rollbacks) {
      assert.deepEqual(rollback, { transactionId: record.slice(0, -".json".length) });
    }
  }

  private async compile() {
    const clang = process.env.IDE_REAL_C_CLANG;
    assert.ok(clang);
    for (const [file, standard] of [["first.c", "c11"], ["second.c", "c17"]]) {
      await run(clang, [`-std=${standard}`, "-Wall", "-Wextra", "-pedantic-errors", "-fsyntax-only", this.fixture.source(file)]);
    }
  }
}
