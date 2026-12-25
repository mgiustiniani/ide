import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";

const panel = '[aria-label="Local MongoDB browser"]';
const names = '[aria-label="MongoDB databases"]';
const collections = '[aria-label="MongoDB collections"]';
const documents = '[aria-label="MongoDB documents"]';
const indexes = '[aria-label="MongoDB indexes"]';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

async function waitForMongo(child: ChildProcess, log: string): Promise<void> {
  for (let attempt = 0; attempt < 160; attempt++) {
    assert.ok(child.pid && child.exitCode === null && child.signalCode === null, "MongoDB fixture exited during startup");
    const contents = await readFile(log, "utf8").catch(() => "");
    if (contents.includes('"msg":"Waiting for connections"')) return;
    await delay(50);
  }
  throw new Error("The owned MongoDB fixture did not start");
}

export class NativeMongoMetadataSession {
  private lease?: NativeScenarioEnvironmentLease;
  private application?: NativeDesktopApplication;
  private mongo?: ChildProcess;
  private port = 0;
  private previousDocument: string | null = null;
  private sampledDocument?: string;

  async start(): Promise<void> {
    const executable = process.env.IDE_TEST_MONGOD;
    assert.ok(executable && path.isAbsolute(executable), "Set IDE_TEST_MONGOD to the MongoDB server executable");
    this.lease = await NativeScenarioEnvironmentLease.acquire("REQ-IDE-DATABASE-MONGODB-002");
    const dbpath = path.join(this.lease.paths.root, "mongo-data");
    const log = path.join(this.lease.paths.evidence, "mongod.log");
    await mkdir(dbpath);
    this.port = await freePort();
    this.mongo = spawn(executable, ["--bind_ip", "127.0.0.1", "--port", String(this.port),
      "--dbpath", dbpath, "--nounixsocket", "--logpath", log], { stdio: "ignore" });
    const failed = new Promise<never>((_, reject) => this.mongo!.once("error", reject));
    await Promise.race([waitForMongo(this.mongo, log), failed]);
    this.application = new NativeDesktopApplication();
    await this.application.launch();
    await this.openWorkbench();
  }

  private browser() {
    assert.ok(this.application);
    return this.application.browser();
  }

  private async openWorkbench(): Promise<void> {
    await this.application!.waitForFileExplorer();
    const browser = this.browser();
    const selector = browser.$('[aria-label="Database provider"]');
    if (!await selector.isDisplayed()) await browser.$("button=Database").click();
    await selector.$('option[value="local-mongodb"]').waitForExist({ timeout: 10_000 });
    await selector.selectByAttribute("value", "local-mongodb");
    await browser.$(panel).waitForDisplayed();
  }

  async listNames(): Promise<void> {
    const browser = this.browser();
    await browser.$('[aria-label="Local MongoDB port"]').setValue(String(this.port));
    await browser.$(panel).$('input[type="checkbox"]').click();
    await browser.$("button=List databases").click();
  }

  async assertNames(): Promise<void> {
    const list = this.browser().$(names);
    await list.waitForDisplayed({ timeout: 15_000 });
    const databases = await this.browser().execute((selector) =>
      Array.from(document.querySelectorAll(`${selector} li`), (item) => item.textContent?.trim()), names);
    assert.ok(databases.includes("local"), `Expected the local database among ${JSON.stringify(databases)}`);
  }

  async listCollections(): Promise<void> {
    const browser = this.browser();
    await browser.$('[aria-label="Browse collections in local"]').click();
    const consent = browser.$(panel).$('input[type="checkbox"]');
    const list = browser.$("button=List collections");
    assert.equal(await consent.isSelected(), false);
    assert.equal(await list.isEnabled(), false);
    await consent.click();
    await list.click();
  }

  async assertCollections(): Promise<void> {
    const list = this.browser().$(collections);
    await list.waitForDisplayed({ timeout: 15_000 });
    const result = await this.browser().execute((selector) =>
      Array.from(document.querySelectorAll(`${selector} li`), (item) => item.textContent?.trim()), collections);
    assert.ok(result.includes("startup_log"), `Expected local.startup_log among ${JSON.stringify(result)}`);
    assert.equal(await this.browser().$(names).isExisting(), false);
  }

  async sampleDocuments(): Promise<void> {
    const browser = this.browser();
    await browser.$('[aria-label="Sample documents in startup_log"]').click();
    const consent = browser.$(panel).$('input[type="checkbox"]');
    const load = browser.$("button=Load document sample");
    assert.equal(await consent.isSelected(), false);
    assert.equal(await load.isEnabled(), false);
    await consent.click();
    await load.click();
  }

  async assertDocuments(): Promise<void> {
    const browser = this.browser();
    await browser.$(`${documents} pre`).waitForDisplayed({ timeout: 15_000 });
    const evidence = await browser.execute((selector) => {
      const entries = Array.from(document.querySelectorAll(`${selector} pre`));
      const entry = JSON.parse(entries[0].textContent ?? "");
      return { count: entries.length, date: entry.startTime?.$date?.$numberLong, version: entry.buildinfo?.version };
    }, documents);
    assert.equal(evidence.count, 1);
    assert.match(evidence.date, /^\d+$/u);
    assert.equal(evidence.version, "8.0.26");
    assert.equal(await browser.$(collections).isExisting(), false);
  }

  async findDocument(): Promise<void> {
    const browser = this.browser();
    this.sampledDocument = await browser.$(`${documents} pre`).getText();
    const id = (JSON.parse(this.sampledDocument) as { _id?: unknown })._id;
    assert.equal(typeof id, "string");
    const collection = browser.$(panel);
    await collection.$('select').selectByVisibleText("Find by ID");
    await collection.$$('select')[1].selectByVisibleText("String");
    const field = collection.$('input[aria-invalid]');
    const consent = collection.$('input[type="checkbox"]');
    const find = collection.$('button=Find document');
    await field.setValue(`${id} is missing`);
    assert.equal(await consent.isSelected(), false);
    assert.equal(await find.isEnabled(), false);
    await consent.click();
    await find.click();
    const missing = collection.$("p=No document has that ID.");
    await missing.waitForDisplayed({ timeout: 12_000 });
    await field.setValue(String(id));
    assert.equal(await missing.isExisting(), false);
    assert.equal(await consent.isSelected(), false);
    assert.equal(await find.isEnabled(), false);
    await consent.click();
    await find.click();
  }

  async assertFoundDocument(): Promise<void> {
    const result = this.browser().$('[aria-label="MongoDB document lookup"]');
    await result.$("pre").waitForDisplayed({ timeout: 12_000 });
    assert.equal((await result.$$("pre").getElements()).length, 1);
    assert.deepEqual(JSON.parse(await result.$("pre").getText()), JSON.parse(this.sampledDocument!));
  }

  async listIndexes(): Promise<void> {
    const collection = this.browser().$(panel);
    assert.ok(await collection.$('option[value="indexes"]').isExisting(), "The collection has no index inspection action.");
    await collection.$("select").selectByVisibleText("Inspect indexes");
    const consent = collection.$('input[type="checkbox"]');
    const list = collection.$("button=List indexes");
    assert.equal(await collection.$(documents).isExisting(), false);
    assert.equal(await consent.isSelected(), false);
    assert.equal(await list.isEnabled(), false);
    await consent.click();
    await list.click();
  }

  async assertIndexes(): Promise<void> {
    const result = this.browser().$(indexes);
    await result.waitForDisplayed({ timeout: 12_000 });
    const index = result.$(".//li[h5='_id_']");
    await index.waitForDisplayed({ timeout: 10_000 });
    const keys = await index.$$('ol[aria-label="Index keys"] li').getElements();
    assert.equal(keys.length, 1);
    assert.equal(await keys[0].$("code").getText(), "_id");
    assert.equal(await keys[0].$("span").getText(), "Ascending");
    await index.$("summary=Index options").click();
    const options = JSON.parse(await index.$("pre").getText());
    assert.ok(options.v?.$numberInt);
    await this.browser().$('[aria-label="Collapse bottom panel"]').click();
    await result.waitForDisplayed({ reverse: true, timeout: 5_000 });
    await this.browser().$('[aria-label="Expand bottom panel"]').click();
    await index.$("pre").waitForDisplayed({ timeout: 5_000 });
    assert.deepEqual(JSON.parse(await index.$("pre").getText()), options);
    if (this.lease && process.env.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND !== "wayland") {
      await this.browser().saveScreenshot(path.join(this.lease.runnerArtifactPath, "mongodb-index-catalog.png"));
    }
  }

  async reload(): Promise<void> {
    this.previousDocument = await this.browser().execute(() =>
      Reflect.get(window, "__ideMongoMetadataDocumentId") ?? null);
    assert.ok(this.previousDocument);
    await this.browser().refresh();
    await this.openWorkbench();
  }

  async assertFreshConsent(): Promise<void> {
    assert.equal(await this.browser().$(names).isExisting(), false);
    assert.equal(await this.browser().$(collections).isExisting(), false);
    assert.equal(await this.browser().$(documents).isExisting(), false);
    assert.equal(await this.browser().$(indexes).isExisting(), false);
    assert.equal(await this.browser().$("button=List databases").isEnabled(), false);
  }

  async assertRetiredDocument(): Promise<void> {
    assert.ok(this.previousDocument);
    assert.ok(this.sampledDocument);
    const lookupId = (JSON.parse(this.sampledDocument) as { _id: string })._id;
    const outcome = await this.browser().executeAsync(async (previous, port, lookupId, done) => {
      try {
        const { invoke } = Reflect.get(window, "__TAURI_INTERNALS__") as {
          invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
        };
        const current = Reflect.get(window, "__ideMongoMetadataDocumentId");
        const { id, authorityRevision } = await invoke("ensure_current_workspace") as {
          id: string; authorityRevision: number;
        };
        const request = {
          workspaceId: id, authorityRevision, generation: 1,
          requestId: crypto.randomUUID(), port, database: "local", collection: "startup_log",
          lookup: { kind: "string", value: lookupId }, trusted: true,
        };
        if (typeof current !== "string" || current === previous) throw new Error("Document did not change");
        let refused = false;
        try {
          await invoke("prepare_local_mongodb_metadata", { request: { ...request, documentId: previous } });
        } catch { refused = true; }
        const handle = await invoke("prepare_local_mongodb_metadata", { request: { ...request, documentId: current } });
        const cancelled = await invoke("cancel_local_mongodb_metadata", { handle });
        const status = await invoke("retry_local_mongodb_metadata_cleanup", { handle });
        done({ refused, cancelled, status });
      } catch (error) {
        done({ error: String(error) });
      }
    }, this.previousDocument, this.port, lookupId);
    assert.deepEqual(outcome, { refused: true, cancelled: true, status: "settled" });
  }

  async close(): Promise<void> { await this.application!.closeNativeWindow(); }

  async dispose(): Promise<void> {
    try { await this.application?.dispose(); }
    finally {
      try { await this.stopMongo(); }
      finally { await this.lease?.dispose(); }
    }
  }

  private async stopMongo(): Promise<void> {
    const child = this.mongo;
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<boolean>((resolve) => child.once("exit", () => resolve(true)));
    child.kill("SIGTERM");
    if (await Promise.race([exited, delay(6_000, false)])) return;
    child.kill("SIGKILL");
    await Promise.race([exited, delay(3_000, false)]);
    throw new Error("The MongoDB fixture did not stop normally");
  }
}
