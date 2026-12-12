import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { pasteNativeText } from "./native-text-input.js";
import { NativeDesktopApplication } from "./native-desktop-application.js";
import { NativeScenarioEnvironmentLease } from "./native-scenario-environment.js";
import { nativeArtifactEvidence } from "./native-artifact-evidence.js";
import { NativeKeyValueFixture, withRejectedKeyValueConnection } from "./native-key-value-fixture.js";

export const JAVA_DATABASE_REQUIREMENT = "REQ-IDE-JAVA-DATABASE-001";
export const KEY_VALUE_DATABASE_REQUIREMENT = "REQ-IDE-DATABASE-KEY-VALUE-001";

async function snapshotWorkspace(root: string): Promise<string> {
  const entries: string[] = [];
  async function visit(directory: string): Promise<void> {
    const children = (await readdir(directory)).sort((left, right) => left.localeCompare(right));
    for (const name of children) {
      const filePath = path.join(directory, name);
      const relativePath = path.relative(root, filePath);
      const metadata = await lstat(filePath);
      if (metadata.isSymbolicLink())
        entries.push(`link:${relativePath}:${await readlink(filePath)}`);
      else if (metadata.isDirectory()) {
        entries.push(`directory:${relativePath}`);
        await visit(filePath);
      } else if (metadata.isFile()) {
        entries.push(
          `file:${relativePath}:${createHash("sha256")
            .update(await readFile(filePath))
            .digest("hex")}`,
        );
      } else entries.push(`other:${relativePath}:${metadata.mode}`);
    }
  }
  await visit(root);
  return JSON.stringify(entries);
}

export class NativeJavaDatabaseSession {
  #lease?: NativeScenarioEnvironmentLease;
  #application?: NativeDesktopApplication;
  #databasePath?: string;
  #workspaceSnapshot?: string;
  #failure?: unknown;
  #schemaSuggestionsCase = false;
  #planCase = false;
  #primaryId = "";
  #secondaryId = "";
  #secondaryPath = "";
  #keyValue?: NativeKeyValueFixture;
  readonly #proof = {
    nativeGui: true,
    ...nativeArtifactEvidence(),
    estimatedPlanShown: false,
    boundPlanPreserved: false,
    estimatedPlanExported: false,
    multiplePlanStatementsRefused: false,
    analyzePlanRefused: false,
    planDidNotApplyChanges: false,
    planRetainedTransaction: false,
    planRefusalRecovered: false,
    schemaColumnInserted: false,
    schemaTableInserted: false,
    schemaShortcutWorked: false,
    schemaInsertionDidNotExecute: false,
    quotedSchemaQueryPassed: false,
    schemaCancelPreservedDraft: false,
    noConnectionBeforeClick: false,
    jdkFromPathVerified: false,
    connectedAfterClick: false,
    emptySchemaShown: false,
    explicitSqlResultsShown: false,
    schemaRefreshed: false,
    selectedRowShown: false,
    boundStringPreserved: false,
    boundIntegerPreserved: false,
    bindingErrorRecovered: false,
    boundValuesNotInterpolated: false,
    manualTransactionVisible: false,
    pendingCloseRefused: false,
    pendingWorkspaceSwitchRefused: false,
    cleanWorkspaceSwitchAccepted: false,
    queryEnteredDriver: false,
    stopConfirmed: false,
    stopReportsUnknownOutcome: false,
    stoppedWorkerGone: false,
    queryDraftRetainedAfterStop: false,
    reconnectAfterStop: false,
    sessionSurvivesPanelSwitch: false,
    rollbackConfirmed: false,
    commitConfirmed: false,
    explicitDisconnectRollsBack: false,
    committedDataSurvivesReconnect: false,
    capturedResultCsvExported: false,
    capturedResultJsonExported: false,
    resultExportCancelled: false,
    resultExportOverwriteRefused: false,
    resultExportDidNotExecuteSql: false,
    partialExportRequiresNewAcknowledgment: false,
    localKeysBrowsed: false,
    keyDisplayIdentityVerified: false,
    failedKeyConnectionRecovered: false,
    localKeyServer: "",
    cleanExit: false,
    workspaceUnchanged: false,
    workspace: "",
  };

  evidence() {
    return { ...this.#proof };
  }

  setFailure(error: unknown): void {
    this.#failure = error;
  }

  async prepare(profile: { driver: string }, includeJdbc = true): Promise<void> {
    assert.equal(profile.driver, "tauri-webdriver");
    let sourceDriver: string | null = null;
    if (includeJdbc) {
      const requested = process.env.IDE_STORY_JAVA_DATABASE_DRIVER_PATH;
      assert.ok(requested && path.isAbsolute(requested),
        "set IDE_STORY_JAVA_DATABASE_DRIVER_PATH to an absolute H2 driver JAR");
      assert.equal(path.extname(requested).toLowerCase(), ".jar");
      const metadata = await stat(requested);
      assert.ok(metadata.isFile() && metadata.size > 0 && metadata.size <= 128 * 1024 * 1024);
      sourceDriver = await realpath(requested);
    }

    this.#lease = await NativeScenarioEnvironmentLease.acquire(includeJdbc ? JAVA_DATABASE_REQUIREMENT : KEY_VALUE_DATABASE_REQUIREMENT);
    this.#proof.workspace = this.#lease.paths.workspace;
    if (sourceDriver) {
      const driverDirectory = path.join(this.#lease.paths.workspace, "drivers");
      await mkdir(driverDirectory, { recursive: true });
      await copyFile(sourceDriver, path.join(driverDirectory, "h2.jar"));
    }
    this.#databasePath = path.join(this.#lease.paths.root, "h2-database");
    this.#secondaryPath = path.join(this.#lease.paths.root, "database-secondary");
    const timestamp = "2026-01-01T00:00:00Z";
    const workspaces = [];
    for (const [index, root] of [this.#lease.paths.workspace, this.#secondaryPath].entries()) {
      await mkdir(path.join(root, ".ide"), { recursive: true });
      const canonical = await realpath(root);
      const id = `ws-${createHash("sha256").update(canonical).digest("hex").slice(0, 16)}`;
      if (index === 0) this.#primaryId = id;
      else this.#secondaryId = id;
      const name = path.basename(root);
      await writeFile(
        path.join(root, ".ide/workspace.json"),
        JSON.stringify({ id, name, path: canonical, createdAt: timestamp, updatedAt: timestamp }),
        { flag: "wx" },
      );
      workspaces.push({
        id,
        name,
        rootPath: canonical,
        markerFolder: ".ide",
        createdAt: timestamp,
        lastOpenedAt: timestamp,
      });
    }
    await writeFile(
      path.join(this.#lease.paths.ideHome, "workspaces.json"),
      JSON.stringify({ version: 1, workspaces, currentWorkspaceId: this.#primaryId }),
      { flag: "wx" },
    );
    await writeFile(
      path.join(this.#secondaryPath, "sentinel.txt"),
      "Untouched database destination",
      { flag: "wx" },
    );
    await this.#lease.assertConfiguredPathsConfined();
  }

  async connectAndInspect(): Promise<void> {
    assert.ok(this.#lease && this.#databasePath);
    this.#application = new NativeDesktopApplication();
    const pathOnly = process.env.IDE_STORY_JDBC_PATH_ONLY === "1";
    await this.#application.launch(pathOnly ? { IDE_JAVA_HOME: undefined, JAVA_HOME: undefined } : {});
    await this.#application.waitForFileExplorer();
    this.#workspaceSnapshot = await snapshotWorkspace(this.#lease.paths.workspace);
    const browser = this.#application.browser();
    await browser.$("button=Database").waitForEnabled({ timeout: 5_000 });
    await browser.$("button=Database").click();
    await browser.$('[aria-label="SQL database"]').waitForDisplayed({ timeout: 5_000 });
    if (pathOnly) {
      assert.equal(await this.#application.environmentValue("IDE_JAVA_HOME"), undefined);
      assert.equal(await this.#application.environmentValue("JAVA_HOME"), undefined);
      const pathValue = await this.#application.environmentValue("PATH");
      const expected = process.env.IDE_JAVA_CONTEXT_TEST_JDK;
      assert.ok(expected && pathValue?.split(path.delimiter).includes(path.join(expected, "bin")));
      assert.ok((await browser.$('[aria-label="SQL database"]').getText()).includes("JDK selected on PATH"));
    }
    assert.equal(await browser.$('[aria-label="Database schema"]').isExisting(), false);
    assert.equal(await browser.$('[aria-label="SQL results"]').isExisting(), false);
    await assert.rejects(stat(this.#databasePath + ".mv.db"));
    this.#proof.noConnectionBeforeClick = true;

    await browser.$('[aria-label="JDBC driver JAR"]').setValue("drivers/h2.jar");
    await browser.$('[aria-label="JDBC URL"]').setValue(`jdbc:h2:file:${this.#databasePath}`);
    await browser.$('[aria-label="Database username"]').setValue("sa");
    await browser.$('[aria-label="Trust JDBC driver and database operations"]').click();
    await browser.$("button=Connect and inspect schema").click();
    await browser.$("h3*=H2 2.4.240").waitForDisplayed({ timeout: 15_000 });
    assert.equal(await browser.$('[aria-label="SQL results"]').isExisting(), false);
    assert.ok((await stat(this.#databasePath + ".mv.db")).isFile());
    this.#proof.connectedAfterClick = true;
    this.#proof.jdkFromPathVerified = pathOnly;
    this.#proof.emptySchemaShown = (
      await browser.$('[aria-label="Database schema"]').getText()
    ).includes("No user tables or views were found.");
    assert.equal(this.#proof.emptySchemaShown, true);
  }

  async browseLocalKeys(kind: "Valkey" | "Redis"): Promise<void> {
    assert.ok(this.#lease);
    this.#keyValue = new NativeKeyValueFixture(kind);
    await this.#keyValue.start(this.#lease.paths.root);
    this.#proof.localKeyServer = `${kind} ${this.#keyValue.version}`;
    await this.#keyValue.waitForClientCount(1);
    this.#application = new NativeDesktopApplication();
    await this.#application.launch();
    await this.#application.waitForFileExplorer();
    this.#workspaceSnapshot = await snapshotWorkspace(this.#lease.paths.workspace);
    const browser = this.#application.browser();
    await browser.$("button=Database").click();
    const selector = browser.$('[aria-label="Database provider"]');
    await selector.waitForDisplayed({ timeout: 5_000 });
    assert.ok((await selector.$('option[value="local-key-value"]').getText()).includes(kind));
    await selector.selectByAttribute("value", "local-key-value");
    await browser.$('[aria-label="Local key browser"]').waitForDisplayed({ timeout: 5_000 });
    assert.ok((await browser.$('[aria-label="Local key browser"]').getText()).includes("Redis or Valkey"));
    const connect = browser.$("button=Connect");
    assert.equal(await connect.isEnabled(), false);
    const port = browser.$('[aria-label="Local key-value port"]');
    await this.#keyValue.waitForClientCount(1);
    await browser.$('[aria-label="Local key browser"] input[type="checkbox"]').click();
    await withRejectedKeyValueConnection(async (rejectedPort) => {
      await port.clearValue();
      await port.setValue(String(rejectedPort));
      await connect.click();
      const error = browser.$('[aria-label="Local key browser"] [role="alert"]');
      await error.waitForDisplayed({ timeout: 10_000 });
      assert.match(await error.getText(), /Could not connect/u);
      await connect.waitForEnabled({ timeout: 10_000 });
    });
    await this.#keyValue.waitForClientCount(1);
    await port.clearValue();
    await port.setValue(String(this.#keyValue.port));
    await connect.click();
    const browse = browser.$("button=Browse keys");
    await browse.waitForEnabled({ timeout: 10_000 });
    this.#proof.failedKeyConnectionRecovered = true;
    await this.#keyValue.waitForClientCount(2);
    await browse.click();
    await browser.$("button=hello").waitForDisplayed({ timeout: 10_000 });
    await browser.$("button=hex: 00ff78").waitForDisplayed({ timeout: 10_000 });
    await browser.$("button=hex: efbbbf61").waitForDisplayed({ timeout: 10_000 });
    await browser.$("button=(empty key)").waitForDisplayed({ timeout: 10_000 });
    assert.ok((await browser.$('[aria-label="Local key browser"]').getText()).includes("Keys can repeat"));
    const pattern = browser.$('[aria-label="Key pattern"]');
    for (const [glob, expected] of [["literal\\?*", "literal?name"], ["he?lo", "hello"]]) {
      await pattern.setValue(glob);
      await browser.$("button=Restart scan").click();
      await browser.waitUntil(async () =>
        (await browser.$('[aria-label="Local key browser"]').getText()).includes(`Showing keys for pattern ${glob}.`),
      { timeout: 10_000, timeoutMsg: "The requested key pattern was not applied" });
      const keys = await browser.$$('[aria-label="Key page"] li');
      assert.equal(keys.length, 1);
      assert.equal(await keys[0].$("button").getText(), expected);
    }
    await pattern.setValue("*");
    await browser.$("button=Restart scan").click();
    await browser.$("button=hello").waitForDisplayed({ timeout: 10_000 });
    await browser.$("button=hex: 00ff78").waitForDisplayed({ timeout: 10_000 });
    await browser.$("button=hello").click();
    const details = browser.$('[aria-label="Key details"]');
    const hasDetails = async (text: string) => (await details.isExisting()) && (await details.getText()).includes(text);
    await details.waitForDisplayed({ timeout: 5_000 });
    assert.ok((await details.getText()).includes("No expiration when expiry was read."));
    assert.equal(await details.$("pre").getText(), "value");
    const describedKey = async (label: string, description: string) => {
      for (const button of await browser.$$(`button=${label}`)) {
        const id = await button.getAttribute("aria-describedby");
        if (!id) continue;
        const observed = await browser.execute((value: string) => {
          const element = document.getElementById(value);
          if (!element) return null;
          const style = getComputedStyle(element);
          const bounds = element.getBoundingClientRect();
          return { text: element.textContent, visible: style.display !== "none" && style.visibility !== "hidden" && bounds.width > 0 && bounds.height > 0 };
        }, id);
        if (observed?.text === description && observed.visible) return button;
      }
      throw new Error(`Key ${label} lacks the ${description} description`);
    };
    const binary = await describedKey("hex: 00ff78", "Binary key");
    const textHex = await describedKey("hex: 00ff78", "Text key");
    const empty = await describedKey("(empty key)", "Empty key");
    const textEmpty = await describedKey("(empty key)", "Text key");
    await binary.click();
    await browser.waitUntil(() => hasDetails("hex: 00ff78"), { timeout: 5_000 });
    assert.equal(await details.$("pre").getText(), "hex: 00ff78");
    await textHex.click();
    await browser.waitUntil(() => hasDetails("text-label-value"), { timeout: 5_000 });
    assert.ok((await details.getText()).includes("Key bytes (hex): 6865783a20303066663738"));
    await browser.$("button=hex: efbbbf61").click();
    await browser.waitUntil(() => hasDetails("bom-value"), { timeout: 5_000 });
    assert.ok((await details.getText()).includes("Key bytes (hex): efbbbf61"));
    await empty.click();
    await browser.waitUntil(() => hasDetails("empty-key-value"), { timeout: 5_000 });
    assert.ok((await details.getText()).includes("Key bytes (hex): (empty)"));
    await textEmpty.click();
    await browser.waitUntil(() => hasDetails("named"), { timeout: 5_000 });
    assert.ok((await details.getText()).includes("Key bytes (hex): 28656d707479206b657929"));
    this.#proof.keyDisplayIdentityVerified = true;
    await browser.$("button=list").click();
    await browser.waitUntil(() => hasDetails("Type when read: list"), { timeout: 5_000 });
    assert.ok((await details.getText()).includes("Value inspection is available for strings only."));
    await browser.$("button=expiring").click();
    await browser.waitUntil(() => hasDetails("temporary"), { timeout: 5_000 });
    const ttlMatch = (await details.getText()).match(/(\d+) ms remaining when expiry was read/);
    assert.ok(ttlMatch && Number(ttlMatch[1]) > 0 && Number(ttlMatch[1]) <= 60_000);
    await this.#keyValue.removeGone();
    await browser.$("button=gone").click();
    await browser.waitUntil(() => hasDetails("Key was missing when read."), { timeout: 5_000 });
    await selector.selectByAttribute("value", "jdbc");
    await browser.$('[aria-label="SQL database"]').waitForDisplayed({ timeout: 5_000 });
    await selector.selectByAttribute("value", "local-key-value");
    await browser.$("button=hello").waitForDisplayed({ timeout: 5_000 });
    await browser.$("button=Disconnect").click();
    await browser.waitUntil(async () => !(await browser.$("button=hello").isExisting()), { timeout: 5_000 });
    await this.#keyValue.waitForClientCount(1);
    await browser.$('[aria-label="Local key browser"] input[type="checkbox"]').click();
    assert.equal(await connect.isEnabled(), false);
    await browser.$('[aria-label="Local key browser"] input[type="checkbox"]').click();
    await connect.click();
    await browse.waitForEnabled({ timeout: 10_000 });
    await this.#keyValue.waitForClientCount(2);
    await browse.click();
    await browser.$("button=hello").waitForDisplayed({ timeout: 10_000 });
    await browser.$("button=hello").click();
    await browser.waitUntil(() => hasDetails("No expiration when expiry was read."), { timeout: 5_000 });
    const secondary = browser.$('button[role="option"][title^="database-secondary"]');
    await secondary.click();
    await browser.waitUntil(async () => (await secondary.getAttribute("aria-selected")) === "true", { timeout: 15_000 });
    await this.#keyValue.waitForClientCount(1);
    await browser.$('button=Database').click();
    await browser.$('[aria-label="Database provider"]').selectByAttribute("value", "local-key-value");
    assert.equal(await browser.$('[aria-label="Key details"]').isExisting(), false);
    assert.equal(await browser.$("button=hello").isExisting(), false);
    assert.equal(await browser.$('[aria-label="Local key browser"] input[type="checkbox"]').isSelected(), false);
    assert.equal(await readFile(path.join(this.#secondaryPath, "sentinel.txt"), "utf8"), "Untouched database destination");
    const newPort = browser.$('[aria-label="Local key-value port"]');
    await newPort.waitForEnabled({ timeout: 5_000 });
    await newPort.clearValue();
    await newPort.setValue(String(this.#keyValue.port));
    const newTrust = browser.$('[aria-label="Local key browser"] input[type="checkbox"]');
    await newTrust.waitForEnabled({ timeout: 5_000 });
    await newTrust.click();
    await browser.$("button=Connect").click();
    await browser.$("button=Browse keys").waitForEnabled({ timeout: 10_000 });
    await this.#keyValue.waitForClientCount(2);
    await this.#keyValue.assertUnchanged();
    this.#proof.localKeysBrowsed = true;
  }

  async changeAndQuery(): Promise<void> {
    const browser = this.#application?.browser();
    assert.ok(browser);
    const createResult = await this.runSql(browser, "CREATE TABLE greeting (name VARCHAR(40))");
    assert.match(createResult, /Rows affected: 0\./u);
    await browser.$("button=Refresh schema").click();
    await browser.waitUntil(
      async () =>
        (await browser.$('[aria-label="Database schema"]').getText()).includes("GREETING"),
      {
        timeout: 10_000,
        interval: 100,
        timeoutMsg: `refreshed schema did not include GREETING; schema: ${await browser.$('[aria-label="Database schema"]').getText()}${(await browser.$('[aria-label="Database error"]').isExisting()) ? `; error: ${await browser.$('[aria-label="Database error"]').getText()}` : ""}`,
      },
    );
    this.#proof.schemaRefreshed = true;

    await this.runSql(browser, "INSERT INTO greeting VALUES ('Ada')");
    assert.match(await browser.$('[aria-label="SQL result"]').getText(), /Rows affected: 1\./u);
    await this.runSql(browser, "SELECT name FROM greeting");
    await browser.$("td=Ada").waitForDisplayed({ timeout: 10_000 });
    this.#proof.selectedRowShown = true;
    this.#proof.explicitSqlResultsShown = true;
    await this.exportCapturedResult();
  }

  private async exportCapturedResult(): Promise<void> {
    const browser = this.#application!.browser();
    const literal = 'é,"Ada"=1+1';
    await this.runSql(
      browser,
      `SELECT '${literal}' AS "same", '9007199254740993' AS "same", CAST(NULL AS VARCHAR) AS "nil", '' AS "empty"`,
    );
    const resultId = await browser.$('[aria-label="SQL result"]').getAttribute("data-request-id");
    const capturedSql = await browser.$('[aria-label="SQL statement"]').getValue();
    const directory = path.join(this.#lease!.paths.root, "result-exports");
    await mkdir(directory);
    const button = () => browser.$("button=Export captured result as…");
    const status = () => browser.$('[aria-label="SQL result export status"]');
    const statusIncludes = async (text: string) => {
      try { return await status().isExisting() && (await status().getText()).includes(text); }
      catch { return false; }
    };
    await button().click();
    await this.#application!.chooseSqlResultExport(null);
    await browser.waitUntil(() => statusIncludes("cancelled"), {
      timeout: 5000,
    });
    assert.deepEqual(await readdir(directory), []);
    this.#proof.resultExportCancelled = true;
    const csv = path.join(directory, "résultat.csv");
    await button().click();
    await this.#application!.chooseSqlResultExport(csv);
    await browser.waitUntil(
      () => statusIncludes("Exported 1 captured rows"),
      { timeout: 5000 },
    );
    assert.equal(
      await readFile(csv, "utf8"),
      `"'same","'same","'nil","'empty"\r\n"'é,""Ada""=1+1","'9007199254740993",,"'"\r\n`,
    );
    assert.equal((await stat(csv)).mode & 0o777, 0o600);
    this.#proof.capturedResultCsvExported = true;
    await button().click();
    await this.#application!.chooseSqlResultExport(csv, true);
    await browser.waitUntil(() => statusIncludes("failed"), {
      timeout: 5000,
    });
    assert.equal(
      await readFile(csv, "utf8"),
      `"'same","'same","'nil","'empty"\r\n"'é,""Ada""=1+1","'9007199254740993",,"'"\r\n`,
    );
    this.#proof.resultExportOverwriteRefused = true;
    await browser.$('[aria-label="Result export format"]').selectByAttribute("value", "json");
    const jsonPath = path.join(directory, "résultat.json");
    await button().click();
    await this.#application!.chooseSqlResultExport(jsonPath);
    await browser.waitUntil(
      () => statusIncludes("Exported 1 captured rows"),
      { timeout: 5000 },
    );
    const json = JSON.parse(await readFile(jsonPath, "utf8"));
    assert.deepEqual(json.rows, [[literal, "9007199254740993", null, ""]]);
    assert.deepEqual(
      json.columns.map((c: { name: string }) => c.name),
      ["same", "same", "nil", "empty"],
    );
    assert.equal(json.rowsTruncated, false);
    assert.equal(json.rowCount, 1);
    assert.equal(json.kind, "jdbc-result");
    assert.equal(json.version, 1);
    assert.deepEqual(Object.keys(json).sort(), [
      "columns",
      "kind",
      "rowCount",
      "rows",
      "rowsTruncated",
      "updateCount",
      "version",
    ]);
    assert.deepEqual((await readdir(directory)).sort(), ["résultat.csv", "résultat.json"]);
    this.#proof.capturedResultJsonExported = true;
    assert.equal(
      await browser.$('[aria-label="SQL result"]').getAttribute("data-request-id"),
      resultId,
    );
    assert.equal(await browser.$('[aria-label="SQL statement"]').getValue(), capturedSql);
    this.#proof.resultExportDidNotExecuteSql = true;
  }

  async replacePartialResult(): Promise<void> {
    const browser = this.#application!.browser();
    const checkbox = () => browser.$('label*=Export only these 200 captured rows').$('input[type="checkbox"]');
    const exportButton = () => browser.$("button=Export captured result as…");
    await this.runSql(browser, "SELECT X FROM SYSTEM_RANGE(1, 201)");
    await checkbox().scrollIntoView();
    await checkbox().waitForDisplayed({ timeout: 10_000 });
    assert.equal(await checkbox().isSelected(), false);
    assert.equal(await exportButton().isEnabled(), false);
    await checkbox().click();
    assert.equal(await checkbox().isSelected(), true);
    await exportButton().waitForEnabled({ timeout: 5_000 });
    await this.runSql(browser, "SELECT X FROM SYSTEM_RANGE(201, 401)");
    await checkbox().scrollIntoView();
    await checkbox().waitForDisplayed({ timeout: 10_000 });
    assert.equal(await checkbox().isSelected(), false);
    assert.equal(await exportButton().isEnabled(), false);
    await checkbox().click();
    await browser.$('[aria-label="Result export format"]').selectByAttribute("value", "json");
    const destination = path.join(this.#lease!.paths.root, "result-exports", "partial.json");
    await exportButton().click();
    await this.#application!.chooseSqlResultExport(destination);
    await browser.waitUntil(async () =>
      (await browser.$('[aria-label="SQL result export status"]').getText()).includes("partial result"),
    { timeout: 10_000, interval: 100 });
    const exported = JSON.parse(await readFile(destination, "utf8"));
    assert.equal(exported.rowsTruncated, true);
    assert.equal(exported.rowCount, 200);
    assert.deepEqual(exported.rows[0], ["201"]);
    assert.deepEqual(exported.rows[199], ["400"]);
    this.#proof.partialExportRequiresNewAcknowledgment = true;
  }

  async useSchemaSuggestions(): Promise<void> {
    this.#schemaSuggestionsCase = true;
    const browser = this.#application!.browser();
    await this.runSql(browser, 'CREATE TABLE "Order ""Items""" ("select" VARCHAR(40))');
    await this.runSql(browser, 'INSERT INTO "Order ""Items""" VALUES (\'Quoted Ada\')');
    await browser.$("button=Refresh schema").click();
    await browser.waitUntil(
      async () =>
        (await browser.$('[aria-label="Database schema"]').getText()).includes('Order "Items"'),
      { timeout: 10000 },
    );
    const priorResult = async () =>
      (await browser.$('[aria-label="SQL result"]').isExisting())
        ? await browser.$('[aria-label="SQL result"]').getAttribute("data-request-id")
        : "absent";
    const before = await priorResult();
    const statement = browser.$('textarea[aria-label="SQL statement"]');
    await statement.setValue("SELECT ");
    await browser.$("button=Schema suggestions").click();
    const dialog = () => browser.$('[role="dialog"][aria-label="SQL schema suggestions"]');
    await dialog().waitForDisplayed({ timeout: 5000 });
    await dialog().$('input[aria-label="Search database schema"]').setValue('Order "Items".select');
    await browser.keys("Enter");
    await dialog().waitForExist({ reverse: true, timeout: 5000 });
    assert.equal(await statement.getValue(), 'SELECT "select"');
    this.#proof.schemaColumnInserted = true;
    await statement.addValue(" FROM ");
    await browser.keys(["Control", " "]);
    await dialog().waitForDisplayed({ timeout: 5000 });
    this.#proof.schemaShortcutWorked = true;
    await dialog().$('input[aria-label="Search database schema"]').setValue('Order "Items" table');
    await browser.keys("Enter");
    await dialog().waitForExist({ reverse: true, timeout: 5000 });
    const expected = 'SELECT "select" FROM "PUBLIC"."Order ""Items"""';
    assert.equal(await statement.getValue(), expected);
    this.#proof.schemaTableInserted = true;
    assert.equal(await priorResult(), before);
    this.#proof.schemaInsertionDidNotExecute = true;
    await browser.$("button=Run SQL").click();
    await browser.$("td=Quoted Ada").waitForDisplayed({ timeout: 10000 });
    this.#proof.quotedSchemaQueryPassed = true;
    const selected = await priorResult();
    await browser.$("button=Schema suggestions").click();
    await dialog().waitForDisplayed({ timeout: 5000 });
    await browser.keys("Escape");
    await dialog().waitForExist({ reverse: true, timeout: 5000 });
    assert.equal(await statement.getValue(), expected);
    assert.equal(await priorResult(), selected);
    this.#proof.schemaCancelPreservedDraft = true;
  }

  private async runSql(
    browser: ReturnType<NativeDesktopApplication["browser"]>,
    sql: string,
  ): Promise<string> {
    const statement = browser.$('[aria-label="SQL statement"]');
    if ([...sql].some((character) => character.codePointAt(0)! > 127)) {
      await pasteNativeText(this.#application!, statement, sql);
    } else {
      await statement.setValue(sql);
    }
    assert.equal(await statement.getValue(), sql, "native SQL input must match before execution");
    const priorId = (await browser.$('[aria-label="SQL result"]').isExisting())
      ? await browser.$('[aria-label="SQL result"]').getAttribute("data-request-id")
      : "";
    await browser.$("button=Run SQL").click();
    await browser.waitUntil(
      async () => {
        const result = browser.$('[aria-label="SQL result"]');
        return (
          (await result.isExisting()) && (await result.getAttribute("data-request-id")) !== priorId
        );
      },
      { timeout: 15_000, interval: 100, timeoutMsg: `SQL result was not shown for ${sql}` },
    );
    this.#proof.explicitSqlResultsShown = true;
    return browser.$('[aria-label="SQL result"]').getText();
  }

  async runBoundQueries(): Promise<void> {
    const browser = this.#application?.browser();
    assert.ok(browser);
    const literal = "Ada'); DROP TABLE greeting; --";
    await browser.$('[aria-label="Use bound SQL parameters"]').click();
    await browser.$("button=Add SQL parameter").click();
    await browser.$('[aria-label="SQL parameter 1 value"]').waitForDisplayed({ timeout: 5_000 });
    await browser.$('[aria-label="SQL parameter 1 value"]').setValue(literal);
    assert.match(
      await this.runSql(browser, "INSERT INTO greeting VALUES (?)"),
      /Rows affected: 1/u,
    );
    await this.runSql(browser, "SELECT name FROM greeting WHERE name = ?");
    await browser.$(`td=${literal}`).waitForDisplayed({ timeout: 5_000 });
    this.#proof.boundStringPreserved = true;
    await browser.$("button=Add SQL parameter").click();
    await browser.$('[aria-label="SQL parameter 2 type"]').waitForDisplayed({ timeout: 5_000 });
    await browser.$('[aria-label="SQL parameter 2 type"]').selectByAttribute("value", "integer");
    await browser.$('[aria-label="SQL parameter 2 value"]').setValue("9223372036854775807");
    const query = "SELECT CAST(? AS VARCHAR) AS name, CAST(? AS BIGINT) AS exact_id";
    await this.runSql(browser, query);
    await browser.$("td=9223372036854775807").waitForDisplayed({ timeout: 5_000 });
    await browser.$(`td=${literal}`).waitForDisplayed({ timeout: 5_000 });
    assert.equal(await browser.$('[aria-label="SQL statement"]').getValue(), query);
    assert.equal(await browser.$('[aria-label="SQL parameter 1 value"]').getValue(), literal);
    this.#proof.boundIntegerPreserved = true;
    this.#proof.boundValuesNotInterpolated = true;
    await browser.$('[aria-label="SQL statement"]').setValue("SELECT name FROM greeting");
    await browser.$("button=Run SQL").click();
    await browser.$('[aria-label="Database error"]').waitForDisplayed({ timeout: 10_000 });
    const error = await browser.$('[aria-label="Database error"]').getText();
    assert.ok(error.includes("expects 0 parameters"), error);
    assert.equal(await browser.$('[aria-label="SQL result"]').isExisting(), false);
    assert.equal(await browser.$('[aria-label="SQL parameter 1 value"]').getValue(), literal);
    await browser.$('[aria-label="Remove SQL parameter 2"]').click();
    await this.runSql(browser, "SELECT name FROM greeting WHERE name = ?");
    await browser.$(`td=${literal}`).waitForDisplayed({ timeout: 5_000 });
    assert.equal(await browser.$('[aria-label="Database error"]').isExisting(), false);
    this.#proof.bindingErrorRecovered = true;
    await browser.$('[aria-label="Use bound SQL parameters"]').click();
    await this.runSql(browser, "SELECT COUNT(*) FROM greeting");
    await browser.$("td=2").waitForDisplayed({ timeout: 5_000 });
  }
  async transactAndReconnect(): Promise<void> {
    const browser = this.#application?.browser();
    assert.ok(browser && this.#application && this.#databasePath);
    await this.runSql(browser, "CREATE TABLE notes (name VARCHAR(40))");
    await browser.$("button=Begin transaction").click();
    await browser.waitUntil(
      async () =>
        (await browser.$('[aria-label="Database transaction"]').getText()).includes(
          "Auto-commit off",
        ),
      { timeout: 5_000 },
    );
    this.#proof.manualTransactionVisible = true;
    await this.runSql(browser, "INSERT INTO notes VALUES ('pending')");
    await this.runSql(browser, "SELECT name FROM notes");
    await browser.$("td=pending").waitForDisplayed({ timeout: 5_000 });
    assert.equal(await browser.$("button=Enable auto-commit").isEnabled(), false);
    await browser.$("button=Terminal").click();
    await browser.$("button=Database").click();
    await browser.$("td=pending").waitForDisplayed({ timeout: 5_000 });
    assert.equal(
      await browser.$('[aria-label="SQL statement"]').getValue(),
      "SELECT name FROM notes",
    );
    this.#proof.sessionSurvivesPanelSwitch = true;
    const selector = browser.$('[aria-label="Database provider"]');
    await selector.selectByAttribute("value", "local-key-value");
    await browser.$('[aria-label="Local key browser"]').waitForDisplayed({ timeout: 5_000 });
    const secondary = browser.$('button[role="option"][title^="database-secondary"]');
    await secondary.click();
    await browser.waitUntil(
      async () => (await browser.$("body").getText()).includes(
        "Commit, roll back, or explicitly disconnect the database",
      ),
      { timeout: 5_000 },
    );
    assert.equal(
      JSON.parse(await readFile(path.join(this.#lease!.paths.ideHome, "workspaces.json"), "utf8"))
        .currentWorkspaceId,
      this.#primaryId,
    );
    assert.equal(await secondary.getAttribute("aria-selected"), "false");
    await selector.selectByAttribute("value", "jdbc");
    await browser.$("td=pending").waitForDisplayed({ timeout: 5_000 });
    this.#proof.pendingWorkspaceSwitchRefused = true;
    await this.#application.requestNativeWindowClose();
    await browser.waitUntil(
      async () =>
        (await browser.$("body").getText()).includes(
          "Commit, roll back, or explicitly disconnect the database before closing the IDE",
        ),
      { timeout: 5_000 },
    );
    await this.#application.assertRunning();
    await browser.$("td=pending").waitForDisplayed({ timeout: 5_000 });
    this.#proof.pendingCloseRefused = true;
    await this.runSql(browser, "SELECT name FROM notes");
    await browser.$("td=pending").waitForDisplayed({ timeout: 5_000 });
    await browser.$("button=Rollback").click();
    await browser.waitUntil(
      async () =>
        (await browser.$('[aria-label="Database transaction outcome"]').getText()).includes(
          "Rollback confirmed",
        ),
      { timeout: 5_000 },
    );
    this.#proof.rollbackConfirmed = true;
    await this.runSql(browser, "SELECT COUNT(*) FROM notes");
    await browser.$("td=0").waitForDisplayed({ timeout: 5_000 });
    await this.runSql(browser, "INSERT INTO notes VALUES ('committed')");
    await browser.$("button=Commit").click();
    await browser.waitUntil(
      async () =>
        (await browser.$('[aria-label="Database transaction outcome"]').getText()).includes(
          "Commit confirmed",
        ),
      { timeout: 5_000 },
    );
    this.#proof.commitConfirmed = true;
    await this.runSql(browser, "INSERT INTO notes VALUES ('discarded')");
    await browser.$("button=Rollback and disconnect").click();
    await browser.$("button=Connect and inspect schema").waitForDisplayed({ timeout: 5_000 });
    assert.equal(await browser.$('[aria-label="Database error"]').isExisting(), false);
    this.#proof.explicitDisconnectRollsBack = true;
    await browser.$('[aria-label="JDBC driver JAR"]').setValue("drivers/h2.jar");
    await browser.$('[aria-label="JDBC URL"]').setValue(`jdbc:h2:file:${this.#databasePath}`);
    await browser.$('[aria-label="Database username"]').setValue("sa");
    await browser.$('[aria-label="Trust JDBC driver and database operations"]').click();
    await browser.$("button=Connect and inspect schema").click();
    await browser.$("h3*=H2 2.4.240").waitForDisplayed({ timeout: 15_000 });
    await this.runSql(browser, "SELECT name FROM notes");
    const rows = await browser.$$('[aria-label="SQL results"] tbody tr');
    assert.equal(rows.length, 1);
    assert.equal(await rows[0].getText(), "committed");
    this.#proof.committedDataSurvivesReconnect = true;
    await secondary.click();
    await browser.waitUntil(
      async () => (await secondary.getAttribute("aria-selected")) === "true",
      { timeout: 15_000 },
    );
    assert.equal(
      JSON.parse(await readFile(path.join(this.#lease!.paths.ideHome, "workspaces.json"), "utf8"))
        .currentWorkspaceId,
      this.#secondaryId,
    );
    await browser
      .$('[role="treeitem"][data-path="sentinel.txt"]')
      .waitForDisplayed({ timeout: 10_000 });
    await browser.$("button=Database").click();
    assert.equal(await browser.$('[aria-label="Database schema"]').isExisting(), false);
    assert.equal(await browser.$('[aria-label="Database password"]').getValue(), "");
    assert.equal(
      await readFile(path.join(this.#secondaryPath, "sentinel.txt"), "utf8"),
      "Untouched database destination",
    );
    this.#proof.cleanWorkspaceSwitchAccepted = true;
  }

  async stopRunningQuery(): Promise<void> {
    const browser = this.#application?.browser();
    assert.ok(browser && this.#application && this.#lease && this.#databasePath);
    await this.runSql(
      browser,
      "CREATE ALIAS IDE_PAUSE AS $$ void pause(String file) throws Exception { java.nio.file.Files.writeString(java.nio.file.Path.of(file), Long.toString(ProcessHandle.current().pid())); Thread.sleep(60000); } $$",
    );
    const marker = path.join(this.#lease.paths.root, "query-running");
    await browser.$('[aria-label="Use bound SQL parameters"]').click();
    await browser.$("button=Add SQL parameter").click();
    await browser.$('[aria-label="SQL parameter 1 value"]').setValue(marker);
    const statement = "CALL IDE_PAUSE(?)";
    await browser.$('[aria-label="SQL statement"]').setValue(statement);
    await browser.$("button=Run SQL").click();
    await browser.waitUntil(
      async () => {
        try {
          return Number(await readFile(marker, "utf8")) > 0;
        } catch {
          return false;
        }
      },
      { timeout: 10_000 },
    );
    const workerPid = Number(await readFile(marker, "utf8"));
    assert.ok(Number.isSafeInteger(workerPid) && workerPid > 0);
    const workerCommand = (await readFile(`/proc/${workerPid}/cmdline`, "utf8")).split("\0");
    assert.ok(workerCommand.includes("IdeDatabaseBridge") && workerCommand.includes("session"));
    this.#proof.queryEnteredDriver = true;
    await browser.$("button=Stop and disconnect").waitForEnabled({ timeout: 5_000 });
    await browser.$("button=Stop and disconnect").click();
    await browser.$("button=Connect and inspect schema").waitForDisplayed({ timeout: 5_000 });
    const error = await browser.$('[aria-label="Database error"]').getText();
    assert.ok(error.includes("JDBC worker has stopped"), error);
    assert.ok(error.includes("database outcome is not confirmed"), error);
    this.#proof.stopConfirmed = true;
    this.#proof.stopReportsUnknownOutcome = true;
    await assert.rejects(stat(`/proc/${workerPid}`));
    this.#proof.stoppedWorkerGone = true;
    assert.equal(await browser.$('[aria-label="SQL statement"]').getValue(), statement);
    assert.equal(await browser.$('[aria-label="SQL parameter 1 value"]').getValue(), marker);
    assert.equal(await browser.$('[aria-label="Database password"]').getValue(), "");
    this.#proof.queryDraftRetainedAfterStop = true;
    await browser.$('[aria-label="JDBC driver JAR"]').setValue("drivers/h2.jar");
    await browser.$('[aria-label="JDBC URL"]').setValue(`jdbc:h2:file:${this.#databasePath}`);
    await browser.$('[aria-label="Database username"]').setValue("sa");
    await browser.$('[aria-label="Trust JDBC driver and database operations"]').click();
    await browser.$("button=Connect and inspect schema").click();
    await browser.$("h3*=H2 2.4.240").waitForDisplayed({ timeout: 15_000 });
    await browser.$('[aria-label="Use bound SQL parameters"]').click();
    await this.runSql(browser, "SELECT 1");
    await browser.$("td=1").waitForDisplayed({ timeout: 5_000 });
    this.#proof.reconnectAfterStop = true;
  }

  async estimateQueryPlans(): Promise<void> {
    this.#planCase = true;
    const browser = this.#application?.browser();
    assert.ok(browser && this.#application && this.#lease);
    await this.runSql(
      browser,
      "CREATE TABLE plan_notes(id INTEGER PRIMARY KEY, name VARCHAR(100))",
    );
    await this.runSql(browser, "INSERT INTO plan_notes VALUES(1, 'original')");
    await browser.$("button=Begin transaction").click();
    await browser.waitUntil(
      async () =>
        (await browser.$('[aria-label="Database transaction"]').getText()).includes(
          "Auto-commit off",
        ),
      { timeout: 5000 },
    );
    await this.runSql(browser, "INSERT INTO plan_notes VALUES(2, 'pending')");
    const statement = browser.$('[aria-label="SQL statement"]');
    const estimate = async (sql: string) => {
      const previous = (await browser.$('[aria-label="SQL result"]').isExisting())
        ? await browser.$('[aria-label="SQL result"]').getAttribute("data-request-id")
        : null;
      await statement.setValue(sql);
      await browser.$("button=Estimate plan").waitForEnabled({ timeout: 5000 });
      await browser.$("button=Estimate plan").click();
      await browser.waitUntil(
        async () => {
          const error = browser.$('[aria-label="Database error"]');
          if (await error.isExisting()) throw new Error(await error.getText());
          const plan = browser.$('[aria-label="Estimated SQL plan"]');
          return (
            (await plan.isExisting()) &&
            (await browser.$('[aria-label="SQL result"]').getAttribute("data-request-id")) !==
              previous
          );
        },
        { timeout: 15000, timeoutMsg: "The real JDBC estimated plan was not displayed" },
      );
      assert.equal(await statement.getValue(), sql);
      return browser.$('[aria-label="Estimated SQL plan"]').getText();
    };
    assert.match(await estimate("SELECT name FROM plan_notes WHERE id=1"), /PRIMARY_KEY/);
    this.#proof.estimatedPlanShown = true;
    await browser.$('[aria-label="Use bound SQL parameters"]').click();
    await browser.$("button=Add SQL parameter").click();
    await browser.$('[aria-label="SQL parameter 1 type"]').selectByAttribute("value", "integer");
    await browser.$('[aria-label="SQL parameter 1 value"]').setValue("2");
    assert.match(await estimate("SELECT name FROM plan_notes WHERE id=?"), /PRIMARY_KEY/);
    assert.equal(await browser.$('[aria-label="SQL parameter 1 value"]').getValue(), "2");
    this.#proof.boundPlanPreserved = true;
    assert.match(await estimate("DELETE FROM plan_notes WHERE id=?"), /DELETE/);
    const destination = path.join(this.#lease.paths.root, "estimated-plan.json");
    await browser.$('[aria-label="Result export format"]').selectByAttribute("value", "json");
    await browser.$("button=Export captured result as…").click();
    await this.#application.chooseSqlResultExport(destination);
    await browser.waitUntil(
      async () =>
        (await browser.$('[aria-label="SQL result export status"]').getText()).includes(
          "Exported 1 captured rows",
        ),
      { timeout: 5000 },
    );
    const exported = JSON.parse(await readFile(destination, "utf8"));
    assert.equal(exported.columns[0].name, "PLAN");
    assert.match(exported.rows[0][0], /DELETE/);
    this.#proof.estimatedPlanExported = true;
    await browser.$('[aria-label="Use bound SQL parameters"]').click();
    for (const [sql, expected] of [
      ["SELECT 1; DELETE FROM plan_notes", "one SQL statement"],
      ["ANALYZE DELETE FROM plan_notes", "do not include EXPLAIN or ANALYZE"],
    ]) {
      await statement.setValue(sql);
      await browser.$("button=Estimate plan").click();
      await browser.waitUntil(
        async () =>
          (await browser.$('[aria-label="Database error"]').isExisting()) &&
          (await browser.$('[aria-label="Database error"]').getText()).includes(expected),
        { timeout: 10000 },
      );
      assert.equal(await browser.$('[aria-label="Estimated SQL plan"]').isExisting(), false);
      assert.equal(await statement.getValue(), sql);
    }
    this.#proof.multiplePlanStatementsRefused = true;
    this.#proof.analyzePlanRefused = true;
    await this.runSql(browser, "SELECT id, name FROM plan_notes ORDER BY id");
    await browser.$("td=original").waitForDisplayed({ timeout: 5000 });
    await browser.$("td=pending").waitForDisplayed({ timeout: 5000 });
    assert.equal((await browser.$('[aria-label="SQL results"]').$$("tbody tr")).length, 2);
    this.#proof.planDidNotApplyChanges = true;
    assert.match(
      await browser.$('[aria-label="Database transaction"]').getText(),
      /Auto-commit off/,
    );
    this.#proof.planRetainedTransaction = true;
    await browser.$("button=Rollback").click();
    await browser.waitUntil(
      async () =>
        (await browser.$('[aria-label="Database transaction outcome"]').getText()).includes(
          "Rollback confirmed",
        ),
      { timeout: 5000 },
    );
    await this.runSql(browser, "SELECT id, name FROM plan_notes ORDER BY id");
    await browser.$("td=original").waitForDisplayed({ timeout: 5000 });
    assert.equal((await browser.$('[aria-label="SQL results"]').$$("tbody tr")).length, 1);
    this.#proof.planRefusalRecovered = true;
    await browser.$("button=Rollback and disconnect").click();
    await browser.waitUntil(
      async () =>
        (await browser.$('[aria-label="SQL database"]').getText()).includes(
          "Database disconnected.",
        ),
      { timeout: 5000 },
    );
  }

  async captureFailure(): Promise<void> {
    if (!this.#lease || !this.#application) return;
    try {
      await this.#application
        .browser()
        .saveScreenshot(path.join(this.#lease.runnerArtifactPath, "jdbc-parameters-failure.png"));
      await writeFile(
        path.join(this.#lease.runnerArtifactPath, "jdbc-parameters-failure.html"),
        await this.#application.browser().$('[aria-label="SQL database"]').getHTML(),
      );
    } catch {
      /* Keep the original assertion when the window already exited. */
    }
  }

  async closeNormally(): Promise<void> {
    assert.ok(this.#application && this.#lease && this.#workspaceSnapshot !== undefined);
    await this.#application.closeNativeWindow();
    if (this.#keyValue) await this.#keyValue.waitForClientCount(1);
    this.#proof.cleanExit = true;
    assert.equal(await snapshotWorkspace(this.#lease.paths.workspace), this.#workspaceSnapshot);
    this.#proof.workspaceUnchanged = true;
  }

  async dispose(): Promise<void> {
    let cleanupError: unknown;
    try {
      if (this.#application && !this.#proof.cleanExit) {
        const browser = this.#application.browser();
        const disconnect = browser.$("button=Rollback and disconnect");
        if ((await disconnect.isExisting()) && (await disconnect.isEnabled())) {
          await disconnect.click();
          await browser.$("button=Connect and inspect schema").waitForDisplayed({ timeout: 5_000 });
        }
        await this.#application.closeNativeWindow();
      }
    } catch (error) {
      cleanupError = error;
    }
    try {
      await this.#application?.dispose();
    } catch (error) {
      cleanupError ??= error;
    }
    try { await this.#keyValue?.stop(); } catch (error) { cleanupError ??= error; }
    const evidencePath = this.#lease?.runnerArtifactPath;
    try {
      await this.#lease?.dispose();
      if (evidencePath) {
        await writeFile(
          path.join(
            evidencePath,
            this.#planCase
              ? "java-database-plans-native-evidence.json"
              : this.#schemaSuggestionsCase
                ? "java-database-schema-suggestions-native-evidence.json"
                : this.#proof.queryEnteredDriver
                  ? "java-database-stop-native-evidence.json"
                  : this.#proof.manualTransactionVisible
                    ? "java-database-transactions-native-evidence.json"
                    : this.#proof.boundStringPreserved
                      ? "java-database-parameters-native-evidence.json"
                      : "java-database-native-evidence.json",
          ),
          `${JSON.stringify({ ...this.#proof, failure: this.#failure ? String(this.#failure) : null }, null, 2)}\n`,
          "utf8",
        );
      }
    } catch (error) {
      cleanupError ??= error;
    }
    if (cleanupError) throw cleanupError;
  }
}
