import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import {
  access,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";

import { remote } from "webdriverio";
import { signalDriverProcessGroup } from "./native-driver-process.js";
import {
  NativeEditorPathIdentity, NATIVE_PATH_LITERAL, NATIVE_PATH_LITERAL_CONTENT,
  NATIVE_PATH_DRAFT, NATIVE_PATH_DRAFT_CONTENT, NATIVE_PATH_SIBLING,
} from "./native-editor-path-identity.js";
import { requestOwnedNativeWindowClose } from "./native-desktop-application.js";
import { captureOwnedApplication, signalOwnedApplication, type OwnedApplicationIdentity } from "./native-application-process-identity.js";
import {
  nativeStartupDomObservation,
  recordNativeStartupObservation,
} from "./native-startup-observation.js";

import {
  NativeScenarioEnvironmentLease,
  type NativeScenarioEnvironmentEvidence,
} from "./native-scenario-environment.js";

export const NATIVE_OPEN_PROOF_FILE = "native-open-proof.ts";
export const NATIVE_OPEN_PROOF_CONTENT =
  'export const nativeOpenProof = "REQ-DESKTOP-FILE-OPEN-001";';
export const NATIVE_QUICK_OPEN_FILE = "src/main/java/example/deep/MainController.java";
export const NATIVE_QUICK_OPEN_CONTENT =
  "package example.deep;\n\npublic final class MainController {}";

export const NATIVE_UNREALSCRIPT_FILE = "Example.uc";
export const NATIVE_UNREALSCRIPT_CONTENT = "class X2Example extends Object;\nvar int Damage; // example";

const DRIVER_START_TIMEOUT_MS = 10_000;
const SESSION_START_TIMEOUT_MS = 20_000;
const PROCESS_EXIT_TIMEOUT_MS = 5_000;
const APPIMAGE_EXIT_TIMEOUT_MS = 15_000;
const DIAGNOSTIC_LIMIT = 16 * 1024;

interface DriverExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

interface NativeEvidence {
  target: "desktop/tauri-webdriver";
  artifactKind: "release-no-bundle" | "appimage";
  nativeGui: true;
  e2e: true;
  fixture?: string;
  applicationProcessObserved?: boolean;
  fileExplorerReady?: boolean;
  accessibleFileItem?: string;
  quickOpenDialog?: boolean;
  quickOpenResult?: string;
  selectedPath?: string;
  selectedPathSource?: string;
  activeEditorTab?: string;
  monacoContentMatched?: boolean;
  responsive?: boolean;
  windowClosed?: boolean;
  executableExited?: boolean;
  sandboxConfined?: boolean;
  scenarioEnvironment?: Readonly<NativeScenarioEnvironmentEvidence>;
}

function isContained(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative === "" ||
    (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`))
  );
}

function requiredAbsoluteEnvironment(name: string): string {
  const value = process.env[name];
  if (!value || !path.isAbsolute(value)) {
    throw new Error(`Native desktop Story requires absolute ${name}`);
  }
  return path.normalize(value);
}

function cssAttribute(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function bounded<T>(operation: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeout: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error(`${label} exceeded ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function freeTcpPort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not reserve a native desktop Story TCP port"));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function processExists(processId: number): Promise<boolean> {
  try {
    await access(`/proc/${processId}`, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function childProcessIds(processId: number): Promise<number[]> {
  try {
    const children = await readFile(`/proc/${processId}/task/${processId}/children`, "utf8");
    return children.trim().split(/\s+/).filter(Boolean).map(Number).filter(Number.isInteger);
  } catch {
    return [];
  }
}

async function descendants(processId: number): Promise<number[]> {
  const result: number[] = [];
  const pending = [processId];
  const visited = new Set<number>();
  while (pending.length > 0) {
    const current = pending.shift();
    if (current === undefined || visited.has(current)) continue;
    visited.add(current);
    for (const child of await childProcessIds(current)) {
      result.push(child);
      pending.push(child);
    }
  }
  return result;
}

async function findExecutableDescendant(
  processId: number,
  executablePath: string,
): Promise<number | undefined> {
  for (const descendant of await descendants(processId)) {
    try {
      if (process.env.IDE_STORY_NATIVE_GUI_ARTIFACT_KIND !== "appimage" &&
          (await readlink(`/proc/${descendant}/exe`)) === executablePath) return descendant;
      if (process.env.IDE_STORY_NATIVE_GUI_ARTIFACT_KIND === "appimage") {
        const name = (await readFile(`/proc/${descendant}/comm`, "utf8")).trim();
        const environment = (await readFile(`/proc/${descendant}/environ`, "utf8")).split("\0");
        if (name === "ide-desktop" && environment.includes(`APPIMAGE=${executablePath}`)) return descendant;
      }
    } catch {
      // A process may exit between discovery and inspection.
    }
  }
  return undefined;
}

export class NativeDesktopFileOpenSession {
  readonly #sandbox = requiredAbsoluteEnvironment("IDE_STORY_NATIVE_GUI_SANDBOX_PATH");
  readonly #tauriDriverPath = requiredAbsoluteEnvironment("IDE_STORY_NATIVE_GUI_TAURI_DRIVER_PATH");
  readonly #webKitWebDriverPath = requiredAbsoluteEnvironment(
    "IDE_STORY_NATIVE_GUI_WEBKIT_WEBDRIVER_PATH",
  );
  readonly #applicationPath = requiredAbsoluteEnvironment("IDE_STORY_NATIVE_GUI_APPLICATION_PATH");
  readonly #evidence: NativeEvidence = {
    target: "desktop/tauri-webdriver",
    artifactKind: process.env.IDE_STORY_NATIVE_GUI_ARTIFACT_KIND === "appimage" ? "appimage" : "release-no-bundle",
    nativeGui: true,
    e2e: true,
  };
  #lease?: NativeScenarioEnvironmentLease;
  #fixtureName?: string;
  #fixtureRelativePath?: string;
  #fixtureContent?: string;
  #additionalFixtureContents = new Map<string, string>();
  #pathIdentity?: NativeEditorPathIdentity;
  #driver?: ChildProcess;
  #driverExit?: Promise<DriverExit>;
  #driverDiagnostic = "";
  #browser?: Awaited<ReturnType<typeof remote>>;
  #applicationIdentity?: OwnedApplicationIdentity;
  #clickDeadline?: number;
  #sessionDeleted = false;

  async assertSandboxReady(requirement: "REQ-DESKTOP-FILE-OPEN-001" | "REQ-XCOM2-UNREALSCRIPT-EDITOR-001" | "REQ-IDE-EDITOR-PATH-IDENTITY-001" = "REQ-DESKTOP-FILE-OPEN-001"): Promise<void> {
    assert.equal(
      process.env.IDE_STORY_NATIVE_GUI_TARGET,
      "desktop/tauri-webdriver",
      "native GUI target must come from the owned runner",
    );
    assert.equal(this.#lease, undefined, "native file-open scenario environment already allocated");
    this.#lease = await NativeScenarioEnvironmentLease.acquire(requirement);
    assert.equal(this.#lease.runnerSandbox, this.#sandbox);
    await this.#lease.assertConfiguredPathsConfined();
    assert.deepEqual(
      await readdir(this.workspace()),
      [],
      "the authorized workspace must start empty",
    );
  }

  async createFixture(fileName: string): Promise<void> {
    assert.equal(fileName, NATIVE_OPEN_PROOF_FILE);
    assert.match(fileName, /^[A-Za-z0-9._-]+$/, "fixture must be a root basename");
    assert.equal(this.#fixtureName, undefined, "native file-open fixture already exists");
    const fixturePath = path.join(this.workspace(), fileName);
    assert.ok(isContained(this.workspace(), fixturePath));
    await writeFile(fixturePath, "", { encoding: "utf8", flag: "wx" });
    this.#fixtureName = fileName;
    this.#fixtureRelativePath = fileName;
    this.#evidence.fixture = fileName;
  }

  async createUnrealScriptFixture(): Promise<void> {
    assert.equal(this.#fixtureName, undefined, "native file-open fixture already exists");
    const fixturePath = path.join(this.workspace(), NATIVE_UNREALSCRIPT_FILE);
    await writeFile(fixturePath, NATIVE_UNREALSCRIPT_CONTENT, { encoding: "utf8", flag: "wx" });
    this.#fixtureName = NATIVE_UNREALSCRIPT_FILE;
    this.#fixtureRelativePath = NATIVE_UNREALSCRIPT_FILE;
    this.#fixtureContent = NATIVE_UNREALSCRIPT_CONTENT;
    this.#evidence.fixture = NATIVE_UNREALSCRIPT_FILE;
  }

  async createPathIdentityFixture(): Promise<void> {
    assert.equal(this.#fixtureName, undefined, "native file-open fixture already exists");
    const fixture = new NativeEditorPathIdentity(
      this.workspace(), () => this.browser(), NATIVE_UNREALSCRIPT_CONTENT,
      () => this.assertUnrealScriptHighlighting(),
    );
    await fixture.create();
    this.#pathIdentity = fixture;
    this.#fixtureName = NATIVE_PATH_LITERAL;
    this.#fixtureRelativePath = NATIVE_PATH_LITERAL;
    this.#fixtureContent = NATIVE_PATH_LITERAL_CONTENT;
    this.#additionalFixtureContents.set(NATIVE_PATH_DRAFT, NATIVE_PATH_DRAFT_CONTENT);
    this.#additionalFixtureContents.set(NATIVE_PATH_SIBLING, NATIVE_UNREALSCRIPT_CONTENT);
    this.#evidence.fixture = NATIVE_PATH_LITERAL;
  }

  async editPathIdentityDraft(): Promise<void> { await this.pathIdentity().editDraft(); }
  async verifyAndRestorePathIdentityDraft(): Promise<void> { await this.pathIdentity().verifyAndRestoreDraft(); }
  async selectLiteralBackslashFile(): Promise<void> { await this.pathIdentity().selectLiteralBackslashFile(); }
  async assertLiteralFileRefused(): Promise<void> { await this.pathIdentity().assertLiteralFileRefused(); }
  async openPathIdentitySibling(): Promise<void> { await this.pathIdentity().openSibling(); }
  async assertPathIdentitySibling(): Promise<void> { await this.pathIdentity().assertSibling(); }

  private pathIdentity(): NativeEditorPathIdentity {
    if (!this.#pathIdentity) throw new Error("native path identity fixture is unavailable");
    return this.#pathIdentity;
  }

  async assertUnrealScriptHighlighting(): Promise<void> {
    let observed: { text: string; color: string }[] = [];
    try {
      await this.browser().waitUntil(async () => {
        observed = await this.browser().execute(() =>
          Array.from(document.querySelectorAll(".monaco-editor .view-lines .view-line span[class*=mtk]"))
            .map(span => ({ text: (span.textContent ?? "").replaceAll("\u00a0", " "), color: getComputedStyle(span).color }))
        );
        const keyword = observed.find(span => span.text.trim() === "class");
        const identifier = observed.find(span => span.text.includes("X2Example"));
        const comment = observed.find(span => span.text.includes("// example"));
        return Boolean(keyword && identifier && comment && keyword.color !== identifier.color && comment.color !== identifier.color);
      }, { timeout: 10_000, interval: 100 });
    } catch (error) {
      throw new Error(`UnrealScript highlighting did not match the fixture: ${JSON.stringify(observed)}`, { cause: error });
    }
  }

  async createNestedJavaFixture(filePath: string): Promise<void> {
    assert.equal(filePath, NATIVE_QUICK_OPEN_FILE);
    assert.equal(this.#fixtureName, undefined, "native file-open fixture already exists");
    const fixturePath = path.join(this.workspace(), filePath);
    assert.ok(isContained(this.workspace(), fixturePath));
    await mkdir(path.dirname(fixturePath), { recursive: true });
    await writeFile(fixturePath, "", { encoding: "utf8", flag: "wx" });
    this.#fixtureName = path.basename(filePath);
    this.#fixtureRelativePath = filePath;
    this.#evidence.fixture = filePath;
  }

  async setExactFixtureContent(content: string): Promise<void> {
    const expectedContent =
      this.#fixtureRelativePath === NATIVE_QUICK_OPEN_FILE
        ? NATIVE_QUICK_OPEN_CONTENT
        : NATIVE_OPEN_PROOF_CONTENT;
    assert.equal(content, expectedContent);
    const fixturePath = this.fixturePath();
    await writeFile(fixturePath, content, { encoding: "utf8", flag: "w" });
    assert.equal(await readFile(fixturePath, "utf8"), content);
    this.#fixtureContent = content;
  }

  async launch(): Promise<void> {
    assert.ok(this.#fixtureContent, "fixture content is not ready");
    assert.equal(this.#driver, undefined, "native desktop session already launched");
    await Promise.all([
      access(this.#tauriDriverPath, fsConstants.X_OK),
      access(this.#webKitWebDriverPath, fsConstants.X_OK),
      access(this.#applicationPath, fsConstants.X_OK),
    ]);

    const [port, nativePort] = await Promise.all([freeTcpPort(), freeTcpPort()]);
    assert.notEqual(port, nativePort);
    const driver = spawn(
      this.#tauriDriverPath,
      [
        "--port",
        String(port),
        "--native-port",
        String(nativePort),
        "--native-host",
        "127.0.0.1",
        "--native-driver",
        this.#webKitWebDriverPath,
      ],
      { detached: process.platform !== "win32", env: process.env, stdio: ["ignore", "pipe", "pipe"] },
    );
    this.#driver = driver;
    const capture = (chunk: Buffer): void => {
      this.#driverDiagnostic = `${this.#driverDiagnostic}${chunk.toString("utf8")}`.slice(
        -DIAGNOSTIC_LIMIT,
      );
    };
    driver.stdout?.on("data", capture);
    driver.stderr?.on("data", capture);
    this.#driverExit = new Promise((resolve, reject) => {
      driver.once("error", reject);
      driver.once("exit", (code, signal) => resolve({ code, signal }));
    });

    try {
      await this.#waitForDriver(port);
      this.#browser = await Promise.race([
        remote({
          hostname: "127.0.0.1",
          port,
          path: "/",
          logLevel: "silent",
          connectionRetryCount: 0,
          connectionRetryTimeout: SESSION_START_TIMEOUT_MS,
          capabilities: {
            "tauri:options": { application: this.#applicationPath },
          } as Parameters<typeof remote>[0]["capabilities"],
        }),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error("WebdriverIO wry session start exceeded 20000ms")),
            SESSION_START_TIMEOUT_MS,
          ),
        ),
      ]);
      const pid = await this.#waitForApplicationProcess();
      this.#applicationIdentity = await captureOwnedApplication(pid, {
        executable: await readlink(`/proc/${pid}/exe`), sandbox: this.#sandbox,
        workspace: this.workspace(), ideHome: this.lease().paths.ideHome,
      });
      this.#evidence.applicationProcessObserved = true;
    } catch (error) {
      await this.dispose();
      throw new Error(`${String(error)}\n${this.redactedDiagnostics()}`);
    }
  }

  async waitForFileExplorer(): Promise<void> {
    const explorer = await this.browser().$('[role="tree"][aria-label="File Explorer"]');
    try {
      await explorer.waitForDisplayed({ timeout: 15_000, interval: 100 });
    } catch (error) {
      const startup = await this.recordStartup("timeout");
      this.#driverDiagnostic += `\nStartup DOM: ${JSON.stringify(startup)}`;
      throw new Error(`${String(error)}\n${this.redactedDiagnostics()}`, { cause: error });
    }
    assert.equal(await explorer.getAttribute("role"), "tree");
    assert.equal(await explorer.getAttribute("aria-label"), "File Explorer");
    this.#evidence.fileExplorerReady = true;
    await this.recordStartup("ready");
  }

  async openGoToFile(fromEmptyEditor: boolean): Promise<void> {
    if (fromEmptyEditor) {
      const welcome = this.browser().$('[data-testid="welcome-page"]');
      const button = welcome.$("button=Go to File");
      await button.waitForDisplayed({ timeout: 5_000 });
      assert.equal(await button.getComputedLabel(), "Go to File");
      await button.click();
    } else {
      await this.browser().keys(["Control", "p"]);
    }
    const dialog = this.browser().$('[role="dialog"][aria-label="Go to File"]');
    await dialog.waitForDisplayed({ timeout: 5_000, interval: 50 });
    assert.equal(await dialog.getAttribute("aria-modal"), "true");
    this.#evidence.quickOpenDialog = true;
  }

  async searchQuickOpen(query: string, filePath: string): Promise<void> {
    assert.equal(query, "MainController");
    assert.equal(filePath, NATIVE_QUICK_OPEN_FILE);
    const input = this.browser().$('[role="combobox"][aria-label="Search workspace files"]');
    await input.setValue(query);
    const result = this.browser().$(`[role="option"][data-path="${cssAttribute(filePath)}"]`);
    await result.waitForDisplayed({ timeout: 5_000, interval: 50 });
    const label = await result.getComputedLabel();
    assert.ok(label.includes(filePath), `Quick Open result did not expose ${filePath}: ${label}`);
    this.#evidence.quickOpenResult = filePath;
  }

  async selectQuickOpenResult(filePath: string): Promise<void> {
    assert.equal(filePath, NATIVE_QUICK_OPEN_FILE);
    const result = this.browser().$(`[role="option"][data-path="${cssAttribute(filePath)}"]`);
    this.#clickDeadline = Date.now() + 15_000;
    await result.click();
  }

  private recordStartup(outcome: "ready" | "timeout") {
    return recordNativeStartupObservation({
      sandbox: this.#sandbox,
      outcome,
      applicationPid: this.#applicationIdentity?.pid,
      capture: () => this.browser().execute(nativeStartupDomObservation),
    });
  }

  async assertAccessibleFileItem(fileName: string): Promise<void> {
    assert.equal(fileName, this.#fixtureName);
    const item = await this.fileItem(fileName);
    await item.waitForDisplayed({ timeout: 15_000, interval: 100 });
    assert.equal(await item.getAttribute("role"), "treeitem");
    assert.equal(await item.getComputedLabel(), fileName);
    this.#evidence.accessibleFileItem = fileName;
  }

  async clickFileItem(): Promise<void> {
    const item = await this.fileItem(this.requiredFixtureName());
    this.#clickDeadline = Date.now() + 15_000;
    await item.click();
  }

  async assertSelectedPathWithin(seconds: number, fileName: string): Promise<void> {
    this.assertSharedDeadline(seconds, fileName);
    const item = await this.fileItem(fileName);
    await this.browser().waitUntil(
      async () => (await item.getAttribute("aria-selected")) === "true",
      {
        timeout: this.remainingClickTime(),
        interval: 50,
        timeoutMsg: `${fileName} did not expose selected file-tree state within ${seconds}s`,
      },
    );
    const selectedSourcePath = await item.getAttribute("data-path");
    if (selectedSourcePath === null) throw new Error("selected file item has no data-path");
    const selectedPath = path.resolve(this.workspace(), selectedSourcePath);
    assert.equal(selectedPath, this.fixturePath());
    this.#evidence.selectedPath = selectedPath;
    this.#evidence.selectedPathSource = selectedSourcePath;
  }

  async assertActiveTabWithin(seconds: number, fileName: string): Promise<void> {
    this.assertSharedDeadline(seconds, fileName);
    const selector = `[role="tab"][data-path="${cssAttribute(fileName)}"]`;
    const tab = await this.browser().$(selector);
    const tabLabel = path.posix.basename(fileName);
    let observedTabs = "[]";
    try {
      await this.browser().waitUntil(
        async () => {
          const tabs = await this.browser().$$('[role="tab"]').getElements();
          observedTabs = JSON.stringify(
            await Promise.all(
              tabs.slice(0, 20).map(async (candidate) => ({
                path: await candidate.getAttribute("data-path"),
                selected: await candidate.getAttribute("aria-selected"),
                label: (await candidate.getComputedLabel()).slice(0, 100),
              })),
            ),
          ).slice(0, 4_096);
          return (await tab.isDisplayed()) && (await tab.getAttribute("aria-selected")) === "true";
        },
        {
          timeout: this.remainingClickTime(),
          interval: 50,
          timeoutMsg: `${fileName} did not become the selected editor tab within ${seconds}s`,
        },
      );
    } catch (error) {
      const alerts = await this.browser().$$('[role="alert"]').getElements();
      const alertDiagnostics = JSON.stringify(
        await Promise.all(
          alerts.slice(0, 10).map(async (alert) => (await alert.getText()).slice(0, 200)),
        ),
      ).slice(0, 2_048);
      const openingPlaceholder = await this.browser()
        .$('[data-testid="editor-opening-placeholder"]')
        .isExisting();
      const failurePlaceholder = await this.browser()
        .$('[data-testid="editor-failure-placeholder"]')
        .isExisting();
      throw new Error(
        `${String(error)}; bounded tab diagnostics: ${observedTabs}; alerts: ${alertDiagnostics}; opening: ${openingPlaceholder}; failure: ${failurePlaceholder}`,
      );
    }
    assert.equal(await tab.getAttribute("data-path"), fileName);
    assert.equal(await tab.getAttribute("aria-selected"), "true");
    assert.equal(await tab.getComputedLabel(), `${tabLabel} Close ${fileName}`);
    const declaredAccessibleName =
      (await tab.getAttribute("aria-label")) ?? (await tab.getAttribute("title"));
    assert.equal(declaredAccessibleName, fileName);
    this.#evidence.activeEditorTab = fileName;
  }

  async assertMonacoContentWithin(seconds: number, fileName: string): Promise<void> {
    this.assertSharedDeadline(seconds, fileName);
    const label = `Code editor for ${fileName}`;
    const editor = await this.browser().$(`[role="textbox"][aria-label^="${cssAttribute(label)}"]`);
    await editor.waitForDisplayed({ timeout: this.remainingClickTime(), interval: 50 });
    await this.browser().waitUntil(
      async () => {
        const inputValue = await editor.getValue();
        const renderedValue = await this.browser().execute(() =>
          Array.from(document.querySelectorAll(".monaco-editor .view-lines .view-line"))
            .map((line) => line.textContent ?? "")
            .join("\n")
            .replaceAll("\u00a0", " "),
        );
        return inputValue === this.#fixtureContent || renderedValue === this.#fixtureContent;
      },
      {
        timeout: this.remainingClickTime(),
        interval: 50,
        timeoutMsg: `${fileName} did not expose its exact logical Monaco content within ${seconds}s`,
      },
    );
    const editorLabel = await editor.getAttribute("aria-label");
    assert.ok(editorLabel?.startsWith(label));
    this.#evidence.monacoContentMatched = true;
  }

  async assertNoOpeningOrFailure(): Promise<void> {
    assert.equal(
      await this.browser().$('[data-testid="editor-opening-placeholder"]').isExisting(),
      false,
    );
    assert.equal(
      await this.browser().$('[data-testid="editor-failure-placeholder"]').isExisting(),
      false,
    );
    const alerts = await this.browser().$$('[role="alert"]');
    for (const alert of alerts) {
      const text = await alert.getText();
      assert.doesNotMatch(text, /Problema apertura file|Editor could not be opened/i);
    }
  }

  async assertResponsive(): Promise<void> {
    const response = await Promise.race([
      this.browser().execute(() => ({
        readyState: document.readyState,
        visible: document.visibilityState === "visible",
        width: document.documentElement.clientWidth,
        height: document.documentElement.clientHeight,
      })),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error("native window responsiveness check exceeded 2000ms")),
          2_000,
        ),
      ),
    ]);
    assert.equal(response.readyState, "complete");
    assert.equal(response.visible, true);
    assert.ok(response.width > 0 && response.height > 0);
    this.#evidence.responsive = true;
  }

  async closeNativeWindow(): Promise<void> {
    assert.ok((await bounded(this.browser().getWindowHandles(), 2_000, "window handle query")).length > 0);
    assert.ok(this.#applicationIdentity, "native application identity unavailable");
    await requestOwnedNativeWindowClose(this.#applicationIdentity);
    this.#evidence.windowClosed = true;
  }

  async assertExecutableExited(): Promise<void> {
    try {
      assert.equal(this.#evidence.windowClosed, true, "native window has not been closed");
      const processId = this.#applicationIdentity?.pid;
      assert.ok(processId, "release executable process was not observed");
      const timeout = this.#evidence.artifactKind === "appimage" ? APPIMAGE_EXIT_TIMEOUT_MS : PROCESS_EXIT_TIMEOUT_MS;
      const deadline = Date.now() + timeout;
      while (await processExists(processId)) {
        if (Date.now() >= deadline) {
          const status: string = await readFile(`/proc/${processId}/status`, "utf8").catch(() => "unavailable");
          const state: string = status.match(/^State:\s*(.+)$/m)?.[1] ?? "unavailable";
          assert.fail(`desktop executable process ${processId} did not exit after its window closed (state: ${state})\n${this.redactedDiagnostics()}`);
        }
        await wait(50);
      }
      this.#evidence.executableExited = true;
    } finally {
      await this.#lease?.restoreEnvironment();
    }
  }

  async assertSandboxConfinement(): Promise<void> {
    await this.assertExecutableExited();
    assert.deepEqual(
      (await this.listWorkspaceFiles()).sort(),
      [".ide/workspace.json", this.requiredFixtureRelativePath(), ...this.#additionalFixtureContents.keys()].sort(),
    );
    assert.equal(await readFile(this.fixturePath(), "utf8"), this.#fixtureContent);
    for (const [file, content] of this.#additionalFixtureContents) {
      assert.equal(await readFile(path.join(this.workspace(), file), "utf8"), content);
    }
    const workspaceStateDirectory = path.join(this.workspace(), ".ide");
    assert.ok(isContained(this.#sandbox, await realpath(workspaceStateDirectory)));
    assert.deepEqual(await readdir(workspaceStateDirectory), ["workspace.json"]);
    const workspaceMetadataValue: unknown = JSON.parse(
      await readFile(path.join(workspaceStateDirectory, "workspace.json"), "utf8"),
    );
    assert.ok(
      typeof workspaceMetadataValue === "object" && workspaceMetadataValue !== null,
      "workspace metadata must be an object",
    );
    const workspaceMetadata = workspaceMetadataValue as Record<string, unknown>;
    assert.deepEqual(Object.keys(workspaceMetadata).sort(), [
      "createdAt",
      "id",
      "name",
      "path",
      "updatedAt",
    ]);
    assert.match(String(workspaceMetadata.id), /^ws-[0-9a-f]{16}$/);
    assert.equal(workspaceMetadata.path, this.workspace());
    assert.equal(workspaceMetadata.name, path.basename(this.workspace()));
    assert.match(String(workspaceMetadata.createdAt), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.equal(workspaceMetadata.updatedAt, workspaceMetadata.createdAt);
    const application = await stat(this.#applicationPath);
    assert.equal(application.isFile(), true);
    const lease = this.lease();
    await lease.assertConfiguredPathsConfined();
    assert.equal(lease.evidence().environmentRestored, true);
    this.#evidence.sandboxConfined = true;
  }

  evidence(): Readonly<NativeEvidence> {
    return { ...this.#evidence, scenarioEnvironment: this.#lease?.evidence() };
  }

  redactedDiagnostics(): string {
    const redacted = this.#driverDiagnostic
      .replaceAll(this.#sandbox, "<SANDBOX>")
      .replaceAll(this.#applicationPath, "<APPLICATION>")
      .replaceAll(this.#fixtureContent ?? "\u0000", "<FIXTURE_CONTENT>")
      .replace(/\b(password|token|secret)=\S+/gi, "$1=<REDACTED>")
      .replace(/\/(?:[^\s:'\"]+\/?)+/g, "<PATH>");
    return redacted.slice(-DIAGNOSTIC_LIMIT);
  }

  async dispose(): Promise<void> {
    try {
      const browser = this.#browser;
      this.#browser = undefined;
      if (browser && !this.#sessionDeleted) {
        try {
          await bounded(browser.deleteSession(), 2_000, "WebdriverIO session cleanup");
          this.#sessionDeleted = true;
        } catch {
          // Cleanup continues with the owned driver process.
        }
      }

      const driver = this.#driver;
      const driverExit = this.#driverExit;
      this.#driver = undefined;
      this.#driverExit = undefined;
      if (driver && driverExit) {
        if (driver.exitCode === null && driver.signalCode === null) signalDriverProcessGroup(driver, "SIGTERM");
        await Promise.race([driverExit.catch(() => undefined), wait(2_000)]);
        // The parent may have exited while its descendants still hold output pipes.
        signalDriverProcessGroup(driver, "SIGKILL");
        await Promise.race([driverExit.catch(() => undefined), wait(1_000)]);
      }

      const identity = this.#applicationIdentity;
      if (identity && (await processExists(identity.pid))) {
        try {
          await signalOwnedApplication(identity, "SIGTERM");
        } catch (error) {
          if (!["ESRCH", "ENOENT"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        }
        await wait(250);
        if (await processExists(identity.pid)) {
          try {
            await signalOwnedApplication(identity, "SIGKILL");
          } catch (error) {
            if (!["ESRCH", "ENOENT"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
          }
        }
      }
    } finally {
      await this.#lease?.dispose();
    }
  }

  private browser(): Awaited<ReturnType<typeof remote>> {
    if (!this.#browser) throw new Error("native WebdriverIO wry session has not been launched");
    return this.#browser;
  }

  private lease(): NativeScenarioEnvironmentLease {
    if (!this.#lease) throw new Error("native file-open scenario environment is unavailable");
    return this.#lease;
  }

  private workspace(): string {
    return this.lease().paths.workspace;
  }

  private requiredFixtureName(): string {
    if (!this.#fixtureName) throw new Error("native desktop fixture has not been declared");
    return this.#fixtureName;
  }

  private requiredFixtureRelativePath(): string {
    if (!this.#fixtureRelativePath)
      throw new Error("native desktop fixture path has not been declared");
    return this.#fixtureRelativePath;
  }

  private fixturePath(): string {
    return path.join(this.workspace(), this.requiredFixtureRelativePath());
  }

  private fileItem(fileName: string): ReturnType<Awaited<ReturnType<typeof remote>>["$"]> {
    return this.browser().$(`[role="treeitem"][data-path="${cssAttribute(fileName)}"]`);
  }

  private assertSharedDeadline(seconds: number, fileName: string): void {
    assert.equal(seconds, 15);
    assert.ok(
      fileName === this.requiredFixtureName() || fileName === this.requiredFixtureRelativePath(),
    );
    assert.ok(this.#clickDeadline, "file item has not been clicked");
  }

  private async listWorkspaceFiles(relativeDirectory = ""): Promise<string[]> {
    const absoluteDirectory = path.join(this.workspace(), relativeDirectory);
    const result: string[] = [];
    for (const entry of await readdir(absoluteDirectory, { withFileTypes: true })) {
      const relativePath = path.posix.join(relativeDirectory, entry.name);
      if (entry.isDirectory()) {
        result.push(...(await this.listWorkspaceFiles(relativePath)));
      } else if (entry.isFile()) {
        result.push(relativePath);
      }
    }
    return result;
  }

  private remainingClickTime(): number {
    const remaining = (this.#clickDeadline ?? 0) - Date.now();
    assert.ok(remaining > 0, "the shared 15-second file-open deadline has expired");
    return remaining;
  }

  async #waitForDriver(port: number): Promise<void> {
    const deadline = Date.now() + DRIVER_START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const exited = this.#driverExit
        ? await Promise.race([
            this.#driverExit.then((result) => result),
            wait(0).then(() => undefined),
          ])
        : undefined;
      if (exited) {
        throw new Error(`tauri-driver exited before readiness: ${JSON.stringify(exited)}`);
      }
      try {
        const response = await fetch(`http://127.0.0.1:${port}/status`, {
          signal: AbortSignal.timeout(500),
        });
        if (response.ok) return;
      } catch {
        // Retry until the bounded readiness deadline.
      }
      await wait(50);
    }
    throw new Error(`tauri-driver did not become ready within ${DRIVER_START_TIMEOUT_MS}ms`);
  }

  async #waitForApplicationProcess(): Promise<number> {
    const driverProcessId = this.#driver?.pid;
    assert.ok(driverProcessId, "tauri-driver process ID is unavailable");
    const deadline = Date.now() + SESSION_START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const processId = await findExecutableDescendant(driverProcessId, this.#applicationPath);
      if (processId !== undefined) return processId;
      await wait(50);
    }
    throw new Error("desktop application process was not observed under tauri-driver");
  }
}
