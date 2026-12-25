import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import {
  access,
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  readlink,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { remote } from "webdriverio";
import { ownedApplicationDescendant, requestOwnedNativeWindowClose } from "./native-desktop-application.js";
import { captureOwnedApplication } from "./native-application-process-identity.js";
import { linuxChildProcessIds } from "./linux-process-tree.mjs";

import {
  NATIVE_JAVA_IMPORT_FIRST_PLAN,
  NATIVE_JAVA_IMPORT_COMMENT_FIXTURE,
  NATIVE_JAVA_IMPORT_FIXTURE,
  NATIVE_JAVA_IMPORT_PRIMARY_FILE,
  NATIVE_JAVA_IMPORT_SECOND_PLAN,
  NATIVE_JAVA_IMPORT_TARGET_DIRECTORY,
  NATIVE_JAVA_IMPORT_TRANSACTION,
  nativeClipboardOwnerScript,
  nativeRefactorKitDaemonScript,
} from "../fixtures/native-refactorkit-java-import-fixtures.js";

/** WebdriverIO resolves a selector either eagerly or as a chain, so helpers accept both. */
type NativeBrowser = Awaited<ReturnType<typeof remote>>;
type NativeElement = WebdriverIO.Element | ReturnType<NativeBrowser["$"]>;

const PYTHON_PATH = "/usr/bin/python3";
const DRIVER_START_TIMEOUT_MS = 10_000;
const SESSION_START_TIMEOUT_MS = 20_000;
const PROCESS_EXIT_TIMEOUT_MS = 5_000;
const PREVIEW_DEADLINE_MS = 20_000;
const APPLY_DEADLINE_MS = 20_000;
const EXTERNAL_IMPORT_EDIT = "package example.imports;\n// external edit\npublic class ClipboardImportProof {}\n";
const VALID_MAVEN_DESCRIPTOR = '<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion><groupId>example</groupId><artifactId>native-story</artifactId><version>1.0</version></project>\n';
const DIAGNOSTIC_LIMIT = 16 * 1024;
const OVERRIDDEN_ENVIRONMENT = [
  "HOME",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_RUNTIME_DIR",
  "IDE_HOME",
  "IDE_WORKSPACE_ROOT",
  "TMPDIR",
  "TEMP",
  "TMP",
  "IDE_STORY_NATIVE_GUI_ARTIFACT_PATH",
  "IDE_REFACTORKIT_DAEMON",
  "IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE",
] as const;

interface DriverExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

interface TranscriptEvent {
  readonly id: number;
  readonly method: string;
  readonly plan?: string;
  readonly target?: string;
  readonly length?: number;
  readonly sha256?: string;
  readonly params?: Readonly<{ planId: string }>;
  readonly change?: "create";
  readonly primary?: boolean;
  readonly writeCount?: number;
}

interface WorkspaceTreeEntry {
  readonly path: string;
  readonly kind: "directory" | "file";
  readonly length?: number;
  readonly sha256?: string;
}

interface FixtureState {
  readonly pid: number;
  readonly status: string;
  readonly sequence?: number;
  readonly writeCount?: number;
  readonly length?: number;
  readonly sha256?: string;
}

interface NativeJavaImportEvidence {
  readonly requirement: "REQ-REFACTORKIT-JAVA-IMPORT-002";
  readonly target: "desktop/tauri-webdriver";
  readonly nativeGui: true;
  readonly e2e: true;
  readonly artifactKind: "release-no-bundle" | "appimage";
  providerKind?: "packaged-legacy" | "packaged-comments";
  scenario?: string;
  fixtureLength?: number;
  fixtureSha256?: string;
  applicationSha256?: string;
  transcriptSha256?: string;
  firstPlan?: string;
  secondPlan?: string;
  transaction?: string;
  nativePreviews?: number;
  daemonWrites?: number;
  workspaceEntriesBeforeApply?: number;
  workspaceEntriesAfterApply?: number;
  selectedTab?: string;
  monacoContentMatched?: boolean;
  applicationExited?: boolean;
  daemonExited?: boolean;
  clipboardOwnerExited?: boolean;
  driverExited?: boolean;
  configuredPathsAndMarkedProcessesConfined?: boolean;
  environmentRestored?: boolean;
}

interface ScenarioPaths {
  readonly root: string;
  readonly home: string;
  readonly xdgConfig: string;
  readonly xdgCache: string;
  readonly xdgData: string;
  readonly xdgState: string;
  readonly xdgRuntime: string;
  readonly ideHome: string;
  readonly temporary: string;
  readonly workspace: string;
  readonly daemon: string;
  readonly daemonExecutable: string;
  readonly daemonState: string;
  readonly transcript: string;
  readonly clipboard: string;
  readonly clipboardExecutable: string;
  readonly clipboardState: string;
  readonly evidence: string;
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
  if (!value || !path.isAbsolute(value))
    throw new Error(`Native Java-import Story requires ${name}`);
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
        reject(new Error("Could not reserve a native Java-import Story port"));
        return;
      }
      server.close((error) => (error ? reject(error) : resolve(address.port)));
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
  return linuxChildProcessIds(processId);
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
      if ((await readlink(`/proc/${descendant}/exe`)) === executablePath) return descendant;
    } catch {
      // Processes may exit between discovery and inspection.
    }
  }
  return undefined;
}

async function sha256File(filePath: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(filePath))
    .digest("hex");
}

async function terminateProcess(child: ChildProcess | undefined): Promise<DriverExit | undefined> {
  if (!child) return undefined;
  const exit = new Promise<DriverExit>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve({ code: child.exitCode, signal: child.signalCode });
      return;
    }
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  let result = await Promise.race([exit, wait(2_000).then(() => undefined)]);
  if (!result && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  result = await Promise.race([exit, wait(1_000).then(() => undefined)]);
  return result;
}

export class NativeRefactorKitJavaImportSession {
  readonly #runnerSandbox = requiredAbsoluteEnvironment("IDE_STORY_NATIVE_GUI_SANDBOX_PATH");
  readonly #scenarioRoot = requiredAbsoluteEnvironment("IDE_STORY_NATIVE_GUI_SCENARIO_ROOT");
  readonly #applicationPath = requiredAbsoluteEnvironment("IDE_STORY_NATIVE_GUI_APPLICATION_PATH");
  readonly #tauriDriverPath = requiredAbsoluteEnvironment("IDE_STORY_NATIVE_GUI_TAURI_DRIVER_PATH");
  readonly #webKitWebDriverPath = requiredAbsoluteEnvironment(
    "IDE_STORY_NATIVE_GUI_WEBKIT_WEBDRIVER_PATH",
  );
  readonly #pythonPath = requiredAbsoluteEnvironment("IDE_STORY_NATIVE_GUI_PYTHON_PATH");
  readonly #originalEnvironment = new Map<string, string | undefined>();
  readonly #evidence: NativeJavaImportEvidence = {
    requirement: "REQ-REFACTORKIT-JAVA-IMPORT-002",
    target: "desktop/tauri-webdriver",
    nativeGui: true,
    e2e: true,
    artifactKind: process.env.IDE_STORY_NATIVE_GUI_ARTIFACT_KIND === "appimage" ? "appimage" : "release-no-bundle",
  };
  #paths?: ScenarioPaths;
  #clipboardOwner?: ChildProcess;
  #clipboardExit?: Promise<DriverExit>;
  #driver?: ChildProcess;
  #driverExit?: Promise<DriverExit>;
  #driverDiagnostic = "";
  #browser?: Awaited<ReturnType<typeof remote>>;
  #applicationProcessId?: number;
  #daemonProcessId?: number;
  #realDaemonJava?: string;
  #clipboardProcessId?: number;
  #driverProcessId?: number;
  #previewCountBeforeLastAction?: number;
  #workspaceTreeBeforeApply?: readonly WorkspaceTreeEntry[];
  #appliedCommentSource?: string;
  #controlledApplyNumber = 1;
  #heldTransaction?: string;
  #xcomAuthority?: { workspaceId: string; monitorGeneration: number };
  readonly #sandboxMarkedProcessIds = new Set<number>();
  #previewDeadline?: number;
  #applyDeadline?: number;
  #environmentRestored = false;
  #disposed = false;

  async allocateScenarioSandbox(): Promise<void> {
    assert.equal(process.env.IDE_STORY_NATIVE_GUI_TARGET, "desktop/tauri-webdriver");
    assert.equal(this.#pythonPath, PYTHON_PATH);
    assert.ok(isContained(this.#runnerSandbox, this.#scenarioRoot));
    const root = await mkdtemp(path.join(this.#scenarioRoot, "req-refactorkit-java-import-002-"));
    const paths: ScenarioPaths = {
      root,
      home: path.join(root, "home"),
      xdgConfig: path.join(root, "xdg/config"),
      xdgCache: path.join(root, "xdg/cache"),
      xdgData: path.join(root, "xdg/data"),
      xdgState: path.join(root, "xdg/state"),
      xdgRuntime: path.join(root, "xdg/runtime"),
      ideHome: path.join(root, "ide-home"),
      temporary: path.join(root, "tmp"),
      workspace: path.join(root, "workspace"),
      daemon: path.join(root, "daemon"),
      daemonExecutable: path.join(root, "daemon/refactorkit-daemon"),
      daemonState: path.join(root, "daemon/state.json"),
      transcript: path.join(root, "transcript/daemon.jsonl"),
      clipboard: path.join(root, "clipboard"),
      clipboardExecutable: path.join(root, "clipboard/x11-owner"),
      clipboardState: path.join(root, "clipboard/state.json"),
      evidence: path.join(root, "evidence"),
    };
    for (const directory of [
      paths.home,
      paths.xdgConfig,
      paths.xdgCache,
      paths.xdgData,
      paths.xdgState,
      paths.xdgRuntime,
      paths.ideHome,
      paths.temporary,
      paths.workspace,
      paths.daemon,
      path.dirname(paths.transcript),
      paths.clipboard,
      paths.evidence,
    ]) {
      assert.ok(isContained(root, directory));
      await mkdir(directory, { recursive: true });
    }
    await chmod(paths.xdgRuntime, 0o700);
    this.#paths = paths;
    this.#evidence.scenario = path.basename(root);

    for (const name of OVERRIDDEN_ENVIRONMENT) {
      this.#originalEnvironment.set(name, process.env[name]);
    }
    const overrides: Record<(typeof OVERRIDDEN_ENVIRONMENT)[number], string> = {
      HOME: paths.home,
      XDG_CONFIG_HOME: paths.xdgConfig,
      XDG_CACHE_HOME: paths.xdgCache,
      XDG_DATA_HOME: paths.xdgData,
      XDG_STATE_HOME: paths.xdgState,
      XDG_RUNTIME_DIR: paths.xdgRuntime,
      IDE_HOME: paths.ideHome,
      IDE_WORKSPACE_ROOT: paths.workspace,
      TMPDIR: paths.temporary,
      TEMP: paths.temporary,
      TMP: paths.temporary,
      IDE_STORY_NATIVE_GUI_ARTIFACT_PATH: paths.evidence,
      IDE_REFACTORKIT_DAEMON: paths.daemonExecutable,
      IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE: "1",
    };
    for (const [name, value] of Object.entries(overrides)) process.env[name] = value;

    assert.ok(isContained(this.#runnerSandbox, await realpath(root)));
    assert.deepEqual((await readdir(paths.workspace)).sort(), []);
  }

  async createWorkspace(packageDirectory: string): Promise<void> {
    assert.equal(packageDirectory, NATIVE_JAVA_IMPORT_TARGET_DIRECTORY);
    const paths = this.paths();
    await mkdir(path.join(paths.workspace, packageDirectory), { recursive: true });
    await writeFile(
      path.join(paths.workspace, "pom.xml"),
      "<project><modelVersion>4.0.0</modelVersion><artifactId>native-story</artifactId></project>\n",
      { encoding: "utf8", flag: "wx" },
    );
  }

  async createPersistentWorkspaceIdentity(): Promise<void> {
    const workspace = this.paths().workspace;
    await mkdir(path.join(workspace, ".ide"));
    await writeFile(path.join(workspace, ".ide", "workspace.json"), JSON.stringify({
      id: "persistent-import-workspace",
      path: workspace,
      name: "Import workspace",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    }), { encoding: "utf8", flag: "wx" });
  }

  async assertPersistentWorkspaceIdentity(): Promise<void> {
    const registry = JSON.parse(await readFile(path.join(this.paths().ideHome, "workspaces.json"), "utf8"));
    assert.equal(registry.currentWorkspaceId, "persistent-import-workspace");
    assert.ok(registry.workspaces.some((workspace: { id: string; rootPath: string }) =>
      workspace.id === "persistent-import-workspace" && workspace.rootPath === this.paths().workspace));
  }

  async assertPathAbsent(relativePath: string): Promise<void> {
    assert.equal(relativePath, NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    await assert.rejects(stat(path.join(this.paths().workspace, relativePath)), { code: "ENOENT" });
  }

  async startClipboardOwner(source: string): Promise<void> {
    assert.ok([NATIVE_JAVA_IMPORT_FIXTURE, NATIVE_JAVA_IMPORT_COMMENT_FIXTURE].includes(source));
    assert.equal(this.#clipboardOwner, undefined, "clipboard owner already started");
    const paths = this.paths();
    await writeFile(
      paths.clipboardExecutable,
      nativeClipboardOwnerScript({ fixture: source, statePath: paths.clipboardState }),
      { encoding: "utf8", flag: "wx" },
    );
    await chmod(paths.clipboardExecutable, 0o700);
    const child = spawn(this.#pythonPath, [paths.clipboardExecutable], {
      cwd: paths.clipboard,
      env: process.env,
      stdio: ["ignore", "ignore", "pipe"],
    });
    this.#clipboardOwner = child;
    child.stderr?.on("data", (chunk: Buffer) => this.captureDiagnostic(chunk));
    this.#clipboardExit = new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => resolve({ code, signal }));
    });
    const state = await this.waitForState(paths.clipboardState, ({ status }) => status === "owned");
    assert.equal(state.pid, child.pid);
    this.#clipboardProcessId = state.pid;
    await this.assertSandboxMarkedProcess(state.pid);
    assert.equal(state.length, Buffer.byteLength(source));
    assert.equal(state.sha256, createHash("sha256").update(source).digest("hex"));
    this.#evidence.fixtureLength = state.length;
    this.#evidence.fixtureSha256 = state.sha256;
  }

  async createDaemonFixture(preservesLeadingSourceComments = true): Promise<void> {
    const paths = this.paths();
    await writeFile(
      paths.daemonExecutable,
      nativeRefactorKitDaemonScript({
        fixture: NATIVE_JAVA_IMPORT_FIXTURE,
        workspacePath: paths.workspace,
        transcriptPath: paths.transcript,
        statePath: paths.daemonState,
        preservesLeadingSourceComments,
      }),
      { encoding: "utf8", flag: "wx" },
    );
    await chmod(paths.daemonExecutable, 0o700);
    await access(paths.daemonExecutable, fsConstants.X_OK);
  }

  async createRealLegacyDaemon(providerKind: "packaged-legacy" | "packaged-comments" = "packaged-legacy", holdApplyResponses = false): Promise<void> {
    const configured = requiredAbsoluteEnvironment("IDE_STORY_REAL_REFACTORKIT_DAEMON");
    const launcher = await realpath(configured);
    const runtimeJava = await realpath(path.join(path.dirname(launcher), "../runtime/bin/java"));
    await Promise.all([access(launcher, fsConstants.X_OK), access(runtimeJava, fsConstants.X_OK)]);
    const existing = path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_TARGET_DIRECTORY, "Existing.java");
    await writeFile(existing, "package example.imports; public final class Existing {}\n", { encoding: "utf8", flag: "wx" });
    const quoted = `'${launcher.replaceAll("'", "'\\''")}'`;
    const stderr = path.join(this.paths().daemon, "provider-stderr.log");
    const pid = path.join(this.paths().daemon, "provider.pid");
    const shellPath = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
    const proxy = fileURLToPath(new URL("../fixtures/hold-refactorkit-responses.py", import.meta.url));
    const command = holdApplyResponses
      ? `${shellPath(PYTHON_PATH)} ${shellPath(proxy)} ${quoted} ${shellPath(this.paths().daemon)}`
      : quoted;
    await writeFile(this.paths().daemonExecutable,
      `#!/bin/sh\nprintf '%s' "$$" > ${shellPath(pid)}\nexec ${command} 2> ${shellPath(stderr)}\n`,
      { encoding: "utf8", flag: "wx" });
    await chmod(this.paths().daemonExecutable, 0o700);
    this.#realDaemonJava = runtimeJava;
    this.#evidence.providerKind = providerKind;
  }

  async makeMavenProjectValid(): Promise<void> {
    await writeFile(path.join(this.paths().workspace, "pom.xml"),
      VALID_MAVEN_DESCRIPTOR,
      "utf8");
  }

  async assertCommentPreservingCapability(): Promise<void> {
    const observed = await this.browser().execute(async () => {
      const invoke = (window as unknown as { __TAURI_INTERNALS__: {
        invoke(command: string): Promise<{ javaImportExternalClass: { supported: boolean; preview: boolean; apply: boolean } }>;
      } }).__TAURI_INTERNALS__.invoke;
      return (await invoke("get_refactorkit_capabilities")).javaImportExternalClass;
    });
    assert.equal(observed.supported, true);
    assert.equal(observed.preview, true);
    assert.equal(observed.apply, true);
  }

  async captureXcomAuthority(): Promise<void> {
    const snapshot = await this.browser().execute(async () => {
      const invoke = (window as unknown as { __TAURI_INTERNALS__: {
        invoke(command: string): Promise<{ workspaceId: string; generation: number }>;
      } }).__TAURI_INTERNALS__.invoke;
      return await invoke("get_xcom2_setup_monitor_snapshot");
    });
    assert.equal(snapshot.workspaceId, "persistent-import-workspace");
    assert.ok(Number.isSafeInteger(snapshot.generation) && snapshot.generation > 0);
    this.#xcomAuthority = { workspaceId: snapshot.workspaceId, monitorGeneration: snapshot.generation };
  }

  async dirtyExistingJavaBuffer(): Promise<void> {
    const directory = await this.directoryItem(NATIVE_JAVA_IMPORT_TARGET_DIRECTORY);
    if ((await directory.getAttribute("aria-expanded")) !== "true") await directory.click();
    const existing = await this.browser().$(`[role="treeitem"][data-path="${cssAttribute(`${NATIVE_JAVA_IMPORT_TARGET_DIRECTORY}/Existing.java`)}"]`);
    await existing.waitForDisplayed({ timeout: 10_000, interval: 50 });
    await existing.click();
    const tab = await this.browser().$(`[role="tab"][data-path="${cssAttribute(`${NATIVE_JAVA_IMPORT_TARGET_DIRECTORY}/Existing.java`)}"]`);
    await tab.waitForDisplayed({ timeout: 10_000, interval: 50 });
    await this.browser().$(".monaco-editor .view-lines .view-line").click();
    await this.browser().keys(["Control", "End"]);
    await this.browser().keys(" // unsaved existing edit");
    await this.browser().waitUntil(async () => (await tab.$('[aria-label="Unsaved changes"]').isExisting()),
      { timeout: 10_000, interval: 50 });
  }

  private async waitForControlledResponse(label: string): Promise<void> {
    const held = path.join(this.paths().daemon, `${label}.held`);
    await this.browser().waitUntil(async () => {
      try { await access(held); return true; } catch { return false; }
    }, { timeout: 20_000, interval: 50 });
    assert.equal(await readFile(held, "utf8"), "response received\n");
  }

  private async releaseControlledResponse(label: string): Promise<void> {
    await writeFile(path.join(this.paths().daemon, `${label}.release`), "release", { flag: "wx" });
  }

  private async closeHeldReview(): Promise<void> {
    await bounded((async () => {
      await (await (await this.reviewDialog()).$("button=Cancel")).click();
      await this.browser().waitUntil(async () => !(await (await this.reviewDialog()).isExisting()),
        { timeout: 4_000, interval: 50 });
    })(), 5_000, "close review while provider response is held");
  }

  async assertHeldPreview(): Promise<void> {
    await this.waitForControlledResponse("preview-1");
    const dialog = await this.reviewDialog();
    assert.match(await bounded(dialog.getText(), 5_000, "read pending preview"), /Generating a safe RefactorKit preview/u);
    assert.equal(await (await dialog.$("button=Cancel")).isEnabled(), true);
    await this.assertPathAbsent(NATIVE_JAVA_IMPORT_PRIMARY_FILE);
  }

  async cancelAndReleasePreview(): Promise<void> {
    await this.closeHeldReview();
    try {
      await bounded((async () => {
        const settings = await this.browser().$("button=Settings");
        await settings.click();
        const dialog = await this.browser().$('[role="dialog"][aria-modal="true"]');
        await dialog.waitForDisplayed({ timeout: 3_000, interval: 50 });
        assert.equal(await dialog.getComputedLabel(), "Settings");
        const tab = await dialog.$('[role="tab"]*=XCOM 2');
        await tab.click();
        const loading = await dialog.$('[role="status"]=Loading Steam setup status…');
        await loading.waitForDisplayed({ timeout: 3_000, interval: 50 });
        assert.ok(this.#xcomAuthority);
        await this.browser().execute((authority) => {
          const target = window as unknown as { __xcomPrepareProbe?: string; __TAURI_INTERNALS__: {
            invoke(command: string, args: object): Promise<unknown>;
          } };
          target.__xcomPrepareProbe = "pending";
          void target.__TAURI_INTERNALS__.invoke("prepare_xcom2_setup_transaction", authority)
            .then(() => { target.__xcomPrepareProbe = "succeeded"; }, () => { target.__xcomPrepareProbe = "refused"; });
        }, this.#xcomAuthority);
        await wait(250);
        assert.equal(await this.browser().execute(() => (window as unknown as { __xcomPrepareProbe?: string }).__xcomPrepareProbe), "pending");
        await (await dialog.$('[aria-label="Close settings"]')).click();
        await this.browser().waitUntil(async () => !(await dialog.isExisting()),
          { timeout: 3_000, interval: 50 });
        await assert.rejects(access(path.join(this.paths().daemon, "preview-1.release")), { code: "ENOENT" });
      })(), 5_000, "interact with settings while the workspace lock is held");
    } finally {
      await this.releaseControlledResponse("preview-1");
    }
  }

  async assertHeldDiscardResponsive(): Promise<void> {
    await this.waitForControlledResponse("discard-1");
    const response = JSON.parse(await readFile(path.join(this.paths().daemon, "discard-1.response"), "utf8")) as {
      result?: { discarded?: unknown; planId?: unknown };
    };
    assert.equal(response.result?.discarded, true);
    assert.equal(response.result?.planId, await readFile(path.join(this.paths().daemon, "preview-1.plan"), "utf8"));
    assert.equal(await (await this.reviewDialog()).isExisting(), false);
    await bounded((async () => {
      const explorer = await this.browser().$("button=Workspace Explorer");
      const before = await explorer.getAttribute("aria-expanded");
      await explorer.click();
      assert.notEqual(await explorer.getAttribute("aria-expanded"), before);
      await explorer.click();
      assert.equal(await explorer.getAttribute("aria-expanded"), before);
    })(), 5_000, "interact while discard response is held");
    await this.assertPathAbsent(NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    await this.releaseControlledResponse("discard-1");
    const forwarded = path.join(this.paths().daemon, "discard-1.forwarded");
    await this.browser().waitUntil(async () => {
      try { await access(forwarded); return true; } catch { return false; }
    }, { timeout: 10_000, interval: 50 });
    await this.browser().waitUntil(async () =>
      (await this.browser().execute(() => (window as unknown as { __xcomPrepareProbe?: string }).__xcomPrepareProbe)) === "refused",
    { timeout: 10_000, interval: 50, timeoutMsg: "native setup preparation did not refuse missing Steam" });
  }

  async assertVisibleXcomPrepareRefusal(): Promise<void> {
    await (await this.browser().$("button=Settings")).click();
    const dialog = await this.browser().$('[role="dialog"][aria-modal="true"]');
    await dialog.waitForDisplayed({ timeout: 5_000, interval: 50 });
    await (await dialog.$('[role="tab"]*=XCOM 2')).click();
    const prepare = await dialog.$("button=Prepare SDK Setup");
    await prepare.scrollIntoView();
    await prepare.waitForClickable({ timeout: 15_000, interval: 50 });
    await prepare.click();
    await this.browser().waitUntil(async () => {
      if (!(await prepare.isEnabled())) return false;
      const alerts = await dialog.$$('[role="alert"]').getElements();
      for (const alert of alerts) {
        if ((await alert.getText()).includes("Could not prepare XCOM 2 setup. Refresh Steam status and try again.")) {
          return await alert.isDisplayed();
        }
      }
      return false;
    }, { timeout: 15_000, interval: 50 });
    await (await dialog.$('[aria-label="Close settings"]')).click();
    await this.browser().waitUntil(async () => !(await dialog.isExisting()), { timeout: 5_000, interval: 50 });
  }

  async assertCorruptXcomJournalRefused(): Promise<void> {
    const paths = this.paths();
    const steamapps = path.join(paths.home, ".local/share/Steam/steamapps");
    const game = path.join(steamapps, "common/XCOM2");
    const sdk = path.join(steamapps, "common/XCOM2SDK");
    await mkdir(path.join(game, "XCom2-WarOfTheChosen/XComGame/CookedPCConsole"), { recursive: true });
    await mkdir(path.join(sdk, "XComGame/Config"), { recursive: true });
    const sdkFile = path.join(sdk, "XComGame/Config/DefaultEngine.ini");
    await writeFile(sdkFile, "fixture configuration\n", { flag: "wx" });
    for (const [id, install, build] of [["268500", "XCOM2", "8270065"], ["602410", "XCOM2SDK", "3197185"]]) {
      await writeFile(path.join(steamapps, `appmanifest_${id}.acf`),
        `"AppState" { "appid" "${id}" "installdir" "${install}" "StateFlags" "4" "buildid" "${build}" "BytesDownloaded" "100" "BytesToDownload" "100" "BytesStaged" "100" "BytesToStage" "100" }`,
        { flag: "wx" });
    }
    const journalDirectory = path.join(paths.xdgState, "ide/xcom2-setup/transactions/broken-1");
    await mkdir(journalDirectory, { recursive: true });
    const journal = path.join(journalDirectory, "journal.json");
    await writeFile(journal, "invalid journal\n", { flag: "wx" });

    await (await this.browser().$("button=Settings")).click();
    const dialog = await this.browser().$('[role="dialog"][aria-modal="true"]');
    await dialog.waitForDisplayed({ timeout: 5_000, interval: 50 });
    await (await dialog.$('[role="tab"]*=XCOM 2')).click();
    const refresh = await dialog.$("button=Refresh history");
    await refresh.scrollIntoView();
    await this.assertXcomHistoryFailure(dialog, refresh);
    await this.repeatXcomHistoryFailure(dialog, refresh, 2);
    assert.equal(await readFile(journal, "utf8"), "invalid journal\n");
    assert.equal(await readFile(sdkFile, "utf8"), "fixture configuration\n");
    await (await dialog.$('[aria-label="Close settings"]')).click();
    await this.browser().waitUntil(async () => !(await dialog.isExisting()), { timeout: 5_000, interval: 50 });
  }

  private async assertXcomHistoryFailure(
    dialog: NativeElement,
    refresh: NativeElement,
  ): Promise<void> {
    const modal = (await dialog) as WebdriverIO.Element;
    const button = (await refresh) as WebdriverIO.Element;
    await this.browser().waitUntil(async () => {
      if (!(await button.isEnabled())) return false;
      const alerts = await modal.$$('[role="alert"]').getElements();
      for (const alert of alerts) {
        if ((await alert.getText()).includes("XCOM 2 setup history is incomplete or unreadable.")) return await alert.isDisplayed();
      }
      return false;
    }, { timeout: 12_000, interval: 50 });
  }

  private async repeatXcomHistoryFailure(
    dialog: NativeElement,
    refresh: NativeElement,
    count: number,
  ): Promise<void> {
    const button = (await refresh) as WebdriverIO.Element;
    await this.browser().execute(() => {
      const target = window as unknown as {
        __journalReadStarted?: boolean;
        __restoreJournalObserver?: () => void;
      };
      target.__journalReadStarted = false;
      const observer = new MutationObserver(() => {
        if ([...document.querySelectorAll('[role="status"]')]
          .some((item) => item.textContent?.includes("Loading transaction state…"))) {
          target.__journalReadStarted = true;
        }
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      target.__restoreJournalObserver = () => observer.disconnect();
    });
    try {
      for (let attempt = 0; attempt < count; attempt += 1) {
        await this.browser().execute(() => { (window as unknown as { __journalReadStarted?: boolean }).__journalReadStarted = false; });
        await button.click();
        await this.browser().waitUntil(async () =>
          (await this.browser().execute(() => (window as unknown as { __journalReadStarted?: boolean }).__journalReadStarted)) === true,
        { timeout: 12_000, interval: 50, timeoutMsg: "History refresh did not enter its loading state" });
        await this.assertXcomHistoryFailure(dialog, refresh);
      }
    } finally {
      await this.browser().execute(() => (window as unknown as { __restoreJournalObserver?: () => void }).__restoreJournalObserver?.());
    }
  }

  async assertOversizedXcomJournalRefused(): Promise<void> {
    const journal = path.join(this.paths().xdgState, "ide/xcom2-setup/transactions/broken-1/journal.json");
    const handle = await open(journal, "w");
    try { await handle.truncate(16 * 1024 * 1024 + 1); } finally { await handle.close(); }
    const originalHash = createHash("sha256").update(await readFile(journal)).digest("hex");
    await (await this.browser().$("button=Settings")).click();
    const dialog = await this.browser().$('[role="dialog"][aria-modal="true"]');
    await dialog.waitForDisplayed({ timeout: 5_000, interval: 50 });
    await (await dialog.$('[role="tab"]*=XCOM 2')).click();
    const refresh = await dialog.$("button=Refresh history");
    await refresh.scrollIntoView();
    await this.assertXcomHistoryFailure(dialog, refresh);
    await this.repeatXcomHistoryFailure(dialog, refresh, 1);
    assert.equal((await stat(journal)).size, 16 * 1024 * 1024 + 1);
    assert.equal(createHash("sha256").update(await readFile(journal)).digest("hex"), originalHash);
    assert.equal(await readFile(path.join(this.paths().home, ".local/share/Steam/steamapps/common/XCOM2SDK/XComGame/Config/DefaultEngine.ini"), "utf8"), "fixture configuration\n");
    await (await dialog.$('[aria-label="Close settings"]')).click();
    await this.browser().waitUntil(async () => !(await dialog.isExisting()), { timeout: 5_000, interval: 50 });
  }

  async startHeldRollback(): Promise<void> {
    const dialog = await this.reviewDialog();
    const undo = await dialog.$("button=Undo Import");
    await undo.waitForEnabled({ timeout: 10_000, interval: 50 });
    await undo.click();
    await this.waitForControlledResponse("rollback-2");
    const response = JSON.parse(await readFile(path.join(this.paths().daemon, "rollback-2.response"), "utf8")) as {
      result?: { rolledBack?: unknown };
    };
    assert.equal(response.result?.rolledBack, true);
    await this.assertPathAbsent(NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    assert.match(await dialog.getText(), /Undoing the import transaction/u);
  }

  async closeAndReleaseRollback(): Promise<void> {
    await this.closeHeldReview();
    await this.releaseControlledResponse("rollback-2");
    const status = await this.browser().$('[role="status"][aria-label="Java import status"]');
    await this.browser().waitUntil(async () => (await status.getText()).includes("Java import was undone."),
      { timeout: 15_000, interval: 50 });
    assert.equal(await (await this.reviewDialog()).isExisting(), false);
  }

  async assertDirtyApplyRefused(): Promise<void> {
    const dialog = await this.reviewDialog();
    const acknowledgement = await dialog.$('input[type="checkbox"]');
    if (await acknowledgement.isExisting() && !(await acknowledgement.isSelected())) await acknowledgement.click();
    const apply = await dialog.$("button=Apply Import");
    await apply.waitForEnabled({ timeout: this.remainingPreviewTime(), interval: 50 });
    await apply.click();
    await this.browser().waitUntil(async () => (await dialog.getText()).includes("Save all editor buffers"),
      { timeout: 10_000, interval: 50 });
    assert.equal(await apply.isEnabled(), true);
    await this.assertPathAbsent(NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    assert.equal(await readFile(path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_TARGET_DIRECTORY, "Existing.java"), "utf8"),
      "package example.imports; public final class Existing {}\n");
    const tab = await this.browser().$(`[role="tab"][data-path="${cssAttribute(`${NATIVE_JAVA_IMPORT_TARGET_DIRECTORY}/Existing.java`)}"]`);
    assert.equal(await tab.$('[aria-label="Unsaved changes"]').isExisting(), true);
    const rendered = await this.browser().execute(() => [...document.querySelectorAll(".monaco-editor .view-lines .view-line")]
      .map((line) => line.textContent ?? "").join("\n").replaceAll("\u00a0", " "));
    assert.ok(rendered.includes("unsaved existing edit"));
  }

  async restoreExistingBufferAndPreview(): Promise<void> {
    await this.cancelReview("Cancel");
    const tab = await this.browser().$(`[role="tab"][data-path="${cssAttribute(`${NATIVE_JAVA_IMPORT_TARGET_DIRECTORY}/Existing.java`)}"]`);
    await this.browser().$("button=Compare with disk").click();
    const comparison = await this.browser().$('[role="dialog"][aria-modal="true"]');
    await comparison.waitForDisplayed({ timeout: 10_000, interval: 50 });
    await (await comparison.$("button=Discard buffer edits and use disk version")).click();
    await this.browser().waitUntil(async () => !(await tab.$('[aria-label="Unsaved changes"]').isExisting()),
      { timeout: 10_000, interval: 50 });
    await this.openContextMenuAndChoose("Paste Java Class from Clipboard");
  }

  async applyCommentPreservingImport(): Promise<void> {
    this.#applyDeadline = Date.now() + APPLY_DEADLINE_MS;
    const dialog = await this.reviewDialog();
    await this.browser().waitUntil(async () => {
      const text = await dialog.getText();
      return text.includes("MIT License") && text.includes("Documentation retained with the imported type.");
    }, { timeout: this.remainingPreviewTime(), interval: 50 });
    assert.equal((await dialog.getText()).includes("buildModel.unavailable"), false);
    await this.assertPathAbsent(NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    const acknowledgement = await dialog.$('input[type="checkbox"]');
    if (await acknowledgement.isExisting() && !(await acknowledgement.isSelected())) await acknowledgement.click();
    const apply = await dialog.$("button=Apply Import");
    assert.equal(await apply.isEnabled(), true);
    await apply.click();
    const target = path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    await this.browser().waitUntil(async () => {
      try {
        const content = await readFile(target, "utf8");
        return content.includes("// MIT License") && content.includes("Documentation retained with the imported type.") && content.includes("package example.imports;");
      } catch { return false; }
    }, { timeout: APPLY_DEADLINE_MS, interval: 50 });
    this.#appliedCommentSource = await readFile(target, "utf8");
    assert.equal(await readFile(path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_TARGET_DIRECTORY, "Existing.java"), "utf8"),
      "package example.imports; public final class Existing {}\n");
    assert.equal(await readFile(path.join(this.paths().workspace, "pom.xml"), "utf8"), VALID_MAVEN_DESCRIPTOR);
    await this.browser().waitUntil(async () => (await dialog.getText()).includes("Import applied successfully"),
      { timeout: APPLY_DEADLINE_MS, interval: 50 });
    await this.assertRefreshedFileExplorer(NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    await this.assertSelectedTab("ClipboardImportProof.java");
    const editor = await this.browser().$(`[role="textbox"][aria-label^="Code editor for ${cssAttribute(NATIVE_JAVA_IMPORT_PRIMARY_FILE)}"]`);
    await editor.waitForDisplayed({ timeout: this.remainingApplyTime(), interval: 50 });
    await this.browser().waitUntil(async () => {
      const rendered = await this.browser().execute(() =>
        [...document.querySelectorAll(".monaco-editor .view-lines .view-line")]
          .map((line) => line.textContent ?? "").join("\n").replaceAll("\u00a0", " "));
      return rendered.includes("MIT License") && rendered.includes("Documentation retained with the imported type.") && rendered.includes("package example.imports;");
    }, { timeout: this.remainingApplyTime(), interval: 50 });
    const application = this.#applicationProcessId;
    assert.ok(application && this.#realDaemonJava);
    await this.browser().waitUntil(async () => {
      this.#daemonProcessId = await findExecutableDescendant(application, this.#realDaemonJava!);
      return this.#daemonProcessId !== undefined;
    }, { timeout: 10_000, interval: 50 });
  }

  async attemptDirtyImportUndo(): Promise<void> {
    await this.cancelReview("Cancel");
    const tab = await this.browser().$(`[role="tab"][data-path="${cssAttribute(NATIVE_JAVA_IMPORT_PRIMARY_FILE)}"]`);
    await this.browser().$(".monaco-editor .view-lines .view-line").click();
    await this.browser().keys(["Control", "End"]);
    await this.browser().keys(" // unsaved change");
    await this.browser().waitUntil(async () => (await tab.$('[aria-label="Unsaved changes"]').isExisting()),
      { timeout: 10_000, interval: 50 });
    const review = await this.browser().$("button=Review Undo Import");
    await review.waitForEnabled({ timeout: 10_000, interval: 50 });
    await review.click();
    const dialog = await this.reviewDialog();
    await dialog.waitForDisplayed({ timeout: 10_000, interval: 50 });
    await (await dialog.$("button=Undo Import")).click();
    await this.browser().waitUntil(async () => (await dialog.getText()).includes("Save all editor buffers"),
      { timeout: 10_000, interval: 50 });
  }

  async assertDirtyImportUndoRefused(): Promise<void> {
    assert.ok(this.#appliedCommentSource);
    assert.equal(await readFile(path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_PRIMARY_FILE), "utf8"), this.#appliedCommentSource);
    const tab = await this.browser().$(`[role="tab"][data-path="${cssAttribute(NATIVE_JAVA_IMPORT_PRIMARY_FILE)}"]`);
    assert.equal(await tab.$('[aria-label="Unsaved changes"]').isExisting(), true);
    const rendered = await this.browser().execute(() => [...document.querySelectorAll(".monaco-editor .view-lines .view-line")]
      .map((line) => line.textContent ?? "").join("\n").replaceAll("\u00a0", " "));
    assert.ok(rendered.includes("unsaved change"), JSON.stringify(rendered));
  }

  async restoreCleanImportAndReviewUndo(): Promise<void> {
    await this.cancelReview("Cancel");
    const tab = await this.browser().$(`[role="tab"][data-path="${cssAttribute(NATIVE_JAVA_IMPORT_PRIMARY_FILE)}"]`);
    await this.browser().$("button=Compare with disk").click();
    const comparison = await this.browser().$('[role="dialog"][aria-modal="true"]');
    await comparison.waitForDisplayed({ timeout: 10_000, interval: 50 });
    await (await comparison.$("button=Discard buffer edits and use disk version")).click();
    await this.browser().waitUntil(async () => !(await tab.$('[aria-label="Unsaved changes"]').isExisting()),
      { timeout: 10_000, interval: 50 });
    assert.equal(await readFile(path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_PRIMARY_FILE), "utf8"), this.#appliedCommentSource);
    const review = await this.browser().$("button=Review Undo Import");
    await review.waitForEnabled({ timeout: 10_000, interval: 50 });
    await review.click();
    await (await this.reviewDialog()).waitForDisplayed({ timeout: 10_000, interval: 50 });
  }

  async undoCommentPreservingImport(): Promise<void> {
    const dialog = await this.reviewDialog();
    const undo = await dialog.$("button=Undo Import");
    await undo.waitForEnabled({ timeout: 10_000, interval: 50 });
    await undo.click();
    await this.browser().waitUntil(async () => (await dialog.getText()).includes("Import undone."),
      { timeout: 30_000, interval: 50 });
  }

  async changeImportedFileExternally(): Promise<void> {
    assert.ok(this.#appliedCommentSource);
    await writeFile(path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_PRIMARY_FILE), EXTERNAL_IMPORT_EDIT, "utf8");
  }

  async assertExternalImportConflict(): Promise<void> {
    const dialog = await this.reviewDialog();
    await (await dialog.$("button=Undo Import")).click();
    await this.browser().waitUntil(async () => (await dialog.getText()).includes("Files changed after the operation"),
      { timeout: 30_000, interval: 50 });
    assert.equal(await readFile(path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_PRIMARY_FILE), "utf8"), EXTERNAL_IMPORT_EDIT);
    assert.equal(await (await dialog.$("button=Undo Import")).isEnabled(), true);
  }

  async resolveExternalImportConflict(): Promise<void> {
    assert.ok(this.#appliedCommentSource);
    await writeFile(path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_PRIMARY_FILE), this.#appliedCommentSource, "utf8");
  }

  async assertCommentImportUndone(): Promise<void> {
    await this.assertPathAbsent(NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    const tab = await this.browser().$(`[role="tab"][data-path="${cssAttribute(NATIVE_JAVA_IMPORT_PRIMARY_FILE)}"]`);
    await this.browser().waitUntil(async () => !(await tab.isExisting()), { timeout: 10_000, interval: 50 });
    const entry = await this.browser().$(`[data-path="${cssAttribute(NATIVE_JAVA_IMPORT_PRIMARY_FILE)}"]`);
    await this.browser().waitUntil(async () => !(await entry.isExisting()), { timeout: 10_000, interval: 50 });
    assert.equal(await readFile(path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_TARGET_DIRECTORY, "Existing.java"), "utf8"),
      "package example.imports; public final class Existing {}\n");
    assert.equal(await readFile(path.join(this.paths().workspace, "pom.xml"), "utf8"), VALID_MAVEN_DESCRIPTOR);
  }

  async startHeldImportApply(): Promise<void> {
    this.#controlledApplyNumber += 1;
    assert.ok(this.#controlledApplyNumber <= 3);
    await this.openContextMenuAndChoose("Paste Java Class from Clipboard");
    const dialog = await this.reviewDialog();
    const acknowledgement = await dialog.$('input[type="checkbox"]');
    if (await acknowledgement.isExisting() && !(await acknowledgement.isSelected())) await acknowledgement.click();
    const apply = await dialog.$("button=Apply Import");
    await apply.waitForEnabled({ timeout: this.remainingPreviewTime(), interval: 50 });
    await apply.click();
    const held = path.join(this.paths().daemon, `apply-${this.#controlledApplyNumber}.held`);
    await this.browser().waitUntil(async () => {
      try { await access(held); return true; } catch { return false; }
    }, { timeout: 30_000, interval: 50 });
    assert.equal(await readFile(held, "utf8"), "response received\n");
    const response = JSON.parse(await readFile(path.join(this.paths().daemon, `apply-${this.#controlledApplyNumber}.response`), "utf8")) as {
      result?: { status?: unknown; transactionId?: unknown };
    };
    assert.equal(response.result?.status, "applied");
    const transaction = response.result?.transactionId;
    assert.ok(typeof transaction === "string" && transaction.length > 0);
    this.#heldTransaction = transaction;
    const created = await readFile(path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_PRIMARY_FILE), "utf8");
    assert.ok(created.includes("// MIT License") && created.includes("Documentation retained with the imported type."));
  }

  async closeAndReleaseHeldImport(mode: "release" | "disconnect"): Promise<void> {
    await this.cancelReview("Cancel");
    assert.equal(await (await this.reviewDialog()).isExisting(), false);
    await writeFile(path.join(this.paths().daemon, `apply-${this.#controlledApplyNumber}.release`), mode, { flag: "wx" });
  }

  async assertLateImportUndoAvailable(): Promise<void> {
    const status = await this.browser().$('[role="status"][aria-label="Java import status"]');
    try {
      await this.browser().waitUntil(async () => (await status.isDisplayed()) &&
        (await (await status.$("button=Review Undo Import")).isEnabled()), { timeout: 15_000, interval: 50 });
    } catch (error) {
      const observed = await this.browser().execute(() => ({
        status: document.querySelector('[aria-label="Java import status"]')?.textContent ?? null,
        dialogs: [...document.querySelectorAll('[role="dialog"]')].map((dialog) => dialog.textContent?.slice(0, 1000)),
      }));
      throw new Error(`Late import did not expose Undo: ${JSON.stringify(observed)}`, { cause: error });
    }
    assert.match(await status.getText(), /Java import applied successfully\. Transaction /u);
    assert.ok(this.#heldTransaction && (await status.getText()).includes(this.#heldTransaction));
    assert.equal(await (await this.reviewDialog()).isExisting(), false);
    const tab = await this.browser().$(`[role="tab"][data-path="${cssAttribute(NATIVE_JAVA_IMPORT_PRIMARY_FILE)}"]`);
    assert.equal(await tab.isExisting(), false);
  }

  async reviewAndUndoLateImport(): Promise<void> {
    await this.browser().$("button=Review Undo Import").click();
    const dialog = await this.reviewDialog();
    await dialog.waitForDisplayed({ timeout: 10_000, interval: 50 });
    assert.ok(this.#heldTransaction && (await dialog.getText()).includes(this.#heldTransaction));
    await this.undoCommentPreservingImport();
  }

  async assertUnconfirmedImport(): Promise<void> {
    const status = await this.browser().$('[role="status"][aria-label="Java import status"]');
    await status.waitForDisplayed({ timeout: 30_000, interval: 50 });
    await this.browser().waitUntil(async () => (await status.getText()).includes("import outcome could not be confirmed"),
      { timeout: 30_000, interval: 50 });
    assert.equal(await (await this.reviewDialog()).isExisting(), false);
    assert.equal(await (await status.$("button=Review Undo Import")).isExisting(), false);
    assert.ok(this.#heldTransaction && !(await status.getText()).includes(this.#heldTransaction));
    const created = await readFile(path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_PRIMARY_FILE), "utf8");
    assert.ok(created.includes("// MIT License") && created.includes("Documentation retained with the imported type."));
    assert.equal(await readFile(path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_TARGET_DIRECTORY, "Existing.java"), "utf8"),
      "package example.imports; public final class Existing {}\n");
    assert.equal(await readFile(path.join(this.paths().workspace, "pom.xml"), "utf8"), VALID_MAVEN_DESCRIPTOR);
  }

  async assertRealLegacyCapability(): Promise<void> {
    const observed = await this.browser().execute(async () => {
      const invoke = (window as unknown as { __TAURI_INTERNALS__: {
        invoke(command: string): Promise<Record<string, unknown>>;
      } }).__TAURI_INTERNALS__.invoke;
      try {
        const engine = await invoke("get_refactorkit_engine_capabilities");
        const base = await invoke("get_refactorkit_capabilities");
        return { engineDiscovered: engine.engineDiscovered, import: base.javaImportExternalClass, base, engine };
      } catch {
        return { error: "capability-command-failed" };
      }
    });
    if (observed.base) {
      await writeFile(path.join(this.paths().evidence, "native-capabilities.json"),
        `${JSON.stringify(observed.base, null, 2)}\n`, "utf8");
      await writeFile(path.join(this.paths().evidence, "engine-capabilities.json"),
        `${JSON.stringify(observed.engine, null, 2)}\n`, "utf8");
    }
    assert.deepEqual(observed.import && {
      supported: (observed.import as { supported?: unknown }).supported,
      preview: (observed.import as { preview?: unknown }).preview,
      apply: (observed.import as { apply?: unknown }).apply,
    }, { supported: true, preview: true, apply: false }, JSON.stringify(observed));
  }

  async probeRealLegacyNativePreview(): Promise<void> {
    const observed = await this.browser().execute(async (code: string) => {
      const invoke = (window as unknown as { __TAURI_INTERNALS__: {
        invoke(command: string, args?: unknown): Promise<Record<string, unknown>>;
      } }).__TAURI_INTERNALS__.invoke;
      try {
        const engine = await invoke("get_refactorkit_engine_capabilities");
        const authority = { workspaceId: engine.workspaceId, workspaceGeneration: 1,
          selectionGeneration: 1, requestId: "native-real-probe" };
        const plan = await invoke("preview_refactorkit_external_java_import", { request: {
          ...authority, code, targetDirectory: "src/main/java/example/imports",
          sourceKind: "clipboard", sourceUrl: null, licensePolicy: "warn",
        } });
        await invoke("discard_refactorkit_plan", { request: { ...authority, planId: plan.planId } });
        return { plan };
      } catch (error) {
        return { error: String(error) };
      }
    }, NATIVE_JAVA_IMPORT_FIXTURE);
    if (observed.plan) {
      await writeFile(path.join(this.paths().evidence, "native-preview.json"),
        `${JSON.stringify(observed.plan, null, 2)}\n`, "utf8");
    }
    assert.ok(observed.plan, JSON.stringify(observed));
  }

  assertCapabilities(
    expectations: readonly { declaration: string; conformantContract: string }[],
  ): void {
    assert.deepEqual(expectations, [
      { declaration: "API version", conformantContract: "0.2" },
      {
        declaration: "java.importExternalClass",
        conformantContract: "targetDirectory, preview, apply, discard, and rollback",
      },
      { declaration: "comment preservation", conformantContract: "advertised for managed Apply" },
      { declaration: "refactor.apply", conformantContract: "available" },
      { declaration: "refactor.discard", conformantContract: "available" },
      { declaration: "patch.rollback", conformantContract: "available" },
    ]);
  }

  assertGuardedDaemonOverride(allowName: string, daemonName: string): void {
    assert.equal(allowName, "IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE=1");
    assert.equal(daemonName, "IDE_REFACTORKIT_DAEMON");
    assert.equal(process.env.IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE, "1");
    assert.equal(process.env.IDE_REFACTORKIT_DAEMON, this.paths().daemonExecutable);
    assert.ok(path.isAbsolute(this.paths().daemonExecutable));
  }

  async assertNoGlobalDaemonDiscovery(): Promise<void> {
    for (const executable of ["refactorkit", "refactorkit-daemon"]) {
      for (const directory of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
        const candidate = path.join(directory, executable);
        try {
          await access(candidate, fsConstants.X_OK);
          assert.fail(`global ${executable} is discoverable at an executable PATH entry`);
        } catch (error) {
          if (error instanceof assert.AssertionError) throw error;
        }
      }
      await assert.rejects(
        access(
          path.join(this.paths().home, ".local/share/refactorkit/bin", executable),
          fsConstants.X_OK,
        ),
      );
    }
  }

  async launch(): Promise<void> {
    assert.equal(this.#driver, undefined, "native Java-import session already launched");
    await Promise.all([
      access(this.#tauriDriverPath, fsConstants.X_OK),
      access(this.#webKitWebDriverPath, fsConstants.X_OK),
      access(this.#applicationPath, fsConstants.X_OK),
      access(this.paths().daemonExecutable, fsConstants.X_OK),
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
      { env: process.env, stdio: ["ignore", "pipe", "pipe"] },
    );
    this.#driver = driver;
    assert.ok(driver.pid, "tauri-driver process ID is unavailable");
    this.#driverProcessId = driver.pid;
    await this.assertSandboxMarkedProcess(driver.pid);
    driver.stdout?.on("data", (chunk: Buffer) => this.captureDiagnostic(chunk));
    driver.stderr?.on("data", (chunk: Buffer) => this.captureDiagnostic(chunk));
    this.#driverExit = new Promise((resolve, reject) => {
      driver.once("error", reject);
      driver.once("exit", (code, signal) => resolve({ code, signal }));
    });

    try {
      await this.waitForDriver(port);
      this.#browser = await bounded(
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
        SESSION_START_TIMEOUT_MS,
        "WebdriverIO native Java-import session start",
      );
      this.#applicationProcessId = await this.waitForApplicationProcess();
      await this.assertSandboxMarkedProcess(this.#applicationProcessId);
      this.#evidence.applicationSha256 = await sha256File(this.#applicationPath);
      const explorer = await this.browser().$('[role="tree"][aria-label="File Explorer"]');
      await explorer.waitForDisplayed({ timeout: 15_000, interval: 100 });
    } catch (error) {
      await this.dispose();
      throw new Error(`${String(error)}\n${this.redactedDiagnostics()}`);
    }
  }

  async expandToDirectory(relativePath: string): Promise<void> {
    assert.equal(relativePath, NATIVE_JAVA_IMPORT_TARGET_DIRECTORY);
    const segments = relativePath.split("/");
    for (let length = 1; length <= segments.length; length += 1) {
      const candidatePath = segments.slice(0, length).join("/");
      const candidate = await this.directoryItem(candidatePath);
      if (!(await candidate.isExisting())) continue;
      await candidate.waitForDisplayed({ timeout: 10_000, interval: 50 });
      if (
        candidatePath !== relativePath &&
        (await candidate.getAttribute("aria-expanded")) !== "true"
      ) {
        await candidate.click();
        await this.browser().waitUntil(
          async () =>
            (await candidate.getAttribute("aria-expanded")) === "true" ||
            (await this.directoryItem(relativePath)).isExisting(),
          { timeout: 10_000, interval: 50 },
        );
      }
    }
    const target = await this.directoryItem(relativePath);
    await target.waitForDisplayed({ timeout: 15_000, interval: 50 });
    assert.equal(await target.getAttribute("data-path"), relativePath);
    assert.equal(await target.getAttribute("role"), "treeitem");
  }

  async openContextMenuAndChoose(label: string): Promise<void> {
    assert.equal(label, "Paste Java Class from Clipboard");
    const transcriptBeforeAction = await this.transcriptIfPresent();
    this.#previewCountBeforeLastAction = transcriptBeforeAction.filter(
      ({ method }) => method === "java.importExternalClass",
    ).length;
    this.#previewDeadline = Date.now() + PREVIEW_DEADLINE_MS;
    const directory = await this.directoryItem(NATIVE_JAVA_IMPORT_TARGET_DIRECTORY);
    await directory.click({ button: "right" });
    const menu = await this.browser().$('[role="menu"]');
    await menu.waitForDisplayed({ timeout: this.remainingPreviewTime(), interval: 50 });
    const matches = [];
    for (const item of await menu.$$('[role="menuitem"]')) {
      if ((await item.isDisplayed()) && (await item.getText()) === label) matches.push(item);
    }
    assert.equal(matches.length, 1, `Expected one visible context-menu item named ${label}`);
    await matches[0].click();
    const dialog = await this.reviewDialog();
    await dialog.waitForDisplayed({ timeout: this.remainingPreviewTime(), interval: 50 });
  }

  async assertNativePreviewAfterAction(previewNumber: 1 | 2): Promise<void> {
    await this.browser().waitUntil(async () => {
      const transcript = await this.transcriptIfPresent();
      return transcript.filter(({ method }) => method === "java.importExternalClass").length >= previewNumber;
    }, { timeout: this.remainingPreviewTime(), interval: 50 });
    const transcript = await this.transcript();
    const previews = transcript.filter(({ method }) => method === "java.importExternalClass");
    assert.equal(this.#previewCountBeforeLastAction, previewNumber - 1);
    assert.equal(previews.length, previewNumber);
    assert.equal(previews.length - this.#previewCountBeforeLastAction, 1);
    assert.equal(new Set(previews.map(({ id }) => id)).size, previews.length);
    for (const preview of previews) {
      assert.equal(preview.length, Buffer.byteLength(NATIVE_JAVA_IMPORT_FIXTURE));
      assert.equal(preview.sha256, this.#evidence.fixtureSha256);
    }
    const clipboard = await this.readState(this.paths().clipboardState);
    assert.equal(clipboard.status, "owned");
    assert.equal(clipboard.length, Buffer.byteLength(NATIVE_JAVA_IMPORT_FIXTURE));
    assert.equal(clipboard.sha256, this.#evidence.fixtureSha256);
    const daemon = await this.readState(this.paths().daemonState);
    this.#daemonProcessId = daemon.pid;
    this.#evidence.nativePreviews = previewNumber;
  }

  async assertExactPreview(previewNumber: 1 | 2): Promise<void> {
    const transcript = await this.transcript();
    const previews = transcript.filter(({ method }) => method === "java.importExternalClass");
    assert.equal(previews.length, previewNumber);
    const preview = previews[previewNumber - 1]!;
    assert.equal(preview.method, "java.importExternalClass");
    assert.equal(
      preview.plan,
      previewNumber === 1 ? NATIVE_JAVA_IMPORT_FIRST_PLAN : NATIVE_JAVA_IMPORT_SECOND_PLAN,
    );
    assert.equal(preview.target, NATIVE_JAVA_IMPORT_TARGET_DIRECTORY);
    assert.equal(preview.length, Buffer.byteLength(NATIVE_JAVA_IMPORT_FIXTURE));
    assert.equal(preview.sha256, this.#evidence.fixtureSha256);
  }

  async assertFirstReview(
    expectations: readonly { evidence: string; reviewedValue: string }[],
  ): Promise<void> {
    assert.deepEqual(expectations, [
      { evidence: "target", reviewedValue: NATIVE_JAVA_IMPORT_TARGET_DIRECTORY },
      {
        evidence: "affected primary file",
        reviewedValue: `create ${NATIVE_JAVA_IMPORT_PRIMARY_FILE}`,
      },
      {
        evidence: "provenance and license",
        reviewedValue: "clipboard source, no source URL, unknown license, warn policy",
      },
      { evidence: "risk", reviewedValue: "high" },
    ]);
    const review = await this.browser().execute(() => {
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
      if (!dialog) return null;
      const section = (title: string): HTMLElement | null =>
        [...dialog.querySelectorAll<HTMLElement>("h3")]
          .find((heading) => heading.textContent?.trim() === title)
          ?.closest<HTMLElement>("section") ?? null;
      const definitions = (owner: HTMLElement | null): Record<string, string> => {
        const values: Record<string, string> = {};
        for (const term of owner?.querySelectorAll<HTMLElement>("dt") ?? []) {
          values[term.textContent?.trim() ?? ""] =
            term.nextElementSibling?.textContent?.trim() ?? "";
        }
        return values;
      };
      const affected = section("Affected files")?.querySelector("li");
      return {
        modal: dialog.getAttribute("aria-modal"),
        selected: definitions(section("Selected target")),
        plan: definitions(section("Plan and placement")),
        affectedChange: affected?.querySelector("span")?.textContent?.trim().toLowerCase(),
        affectedPath: affected?.querySelector("code")?.textContent?.trim(),
        affectedPrimary: affected?.querySelector("strong")?.textContent?.trim(),
        risk: definitions(section("Evidence and risk")),
        provenance: definitions(section("Provenance and license")),
      };
    });
    assert.ok(review);
    assert.equal(review.modal, "true");
    assert.equal(review.selected["Target directory"], NATIVE_JAVA_IMPORT_TARGET_DIRECTORY);
    assert.equal(review.plan.Plan, NATIVE_JAVA_IMPORT_FIRST_PLAN);
    assert.equal(review.affectedChange, "create");
    assert.equal(review.affectedPath, NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    assert.equal(review.affectedPrimary, "Primary file");
    assert.equal(review.risk.Risk, "high");
    assert.deepEqual(review.provenance, {
      Source: "Clipboard",
      "Source URL": "None provided",
      "Detected license": "unknown",
      "License policy": "warn",
    });
    this.#evidence.firstPlan = NATIVE_JAVA_IMPORT_FIRST_PLAN;
  }

  async cancelReview(label: string): Promise<void> {
    assert.equal(label, "Cancel");
    const button = await this.reviewDialog().then((dialog) => dialog.$("button=Cancel"));
    await button.click();
    await this.browser().waitUntil(async () => !(await (await this.reviewDialog()).isExisting()), {
      timeout: this.remainingPreviewTime(),
      interval: 50,
    });
  }

  async assertFirstDiscard(): Promise<void> {
    const transcript = await this.waitForTranscriptLength(6);
    assert.deepEqual(
      transcript.map(({ method }) => method),
      [
        "server.capabilities",
        "project.open",
        "server.capabilities",
        "project.open",
        "java.importExternalClass",
        "refactor.discard",
      ],
    );
    assert.equal(transcript[5]?.plan, NATIVE_JAVA_IMPORT_FIRST_PLAN);
  }

  async assertFirstPlanDidNotApply(): Promise<void> {
    const transcript = await this.transcript();
    assert.equal(
      transcript.some(({ method }) => method === "refactor.apply"),
      false,
    );
    assert.equal((await this.readState(this.paths().daemonState)).writeCount, 0);
    await this.assertPathAbsent(NATIVE_JAVA_IMPORT_PRIMARY_FILE);
  }

  async repeatContextMenuAction(): Promise<void> {
    await this.openContextMenuAndChoose("Paste Java Class from Clipboard");
  }

  async assertFreshSecondPlan(): Promise<void> {
    await this.assertExactPreview(2);
    const transcript = await this.transcript();
    const previews = transcript.filter(({ method }) => method === "java.importExternalClass");
    assert.equal(previews[0]?.plan, NATIVE_JAVA_IMPORT_FIRST_PLAN);
    assert.equal(previews[1]?.plan, NATIVE_JAVA_IMPORT_SECOND_PLAN);
    assert.notEqual(previews[0]?.plan, previews[1]?.plan);
    const reviewPlan = await this.browser().execute(() => {
      const terms = [...document.querySelectorAll<HTMLElement>('[role="dialog"] dt')];
      return terms.find(({ textContent }) => textContent?.trim() === "Plan")?.nextElementSibling
        ?.textContent;
    });
    assert.equal(reviewPlan?.trim(), NATIVE_JAVA_IMPORT_SECOND_PLAN);
    this.#evidence.secondPlan = NATIVE_JAVA_IMPORT_SECOND_PLAN;
  }

  async assertAcknowledgementGate(): Promise<void> {
    const dialog = await this.reviewDialog();
    const apply = await dialog.$("button=Apply Import");
    const acknowledgement = await dialog.$('input[type="checkbox"]');
    assert.equal(await apply.isEnabled(), false);
    assert.equal(await acknowledgement.isSelected(), false);
    assert.equal(
      (await acknowledgement.parentElement().getText()).replace(/\s+/gu, " ").trim(),
      "I acknowledge the unknown or high-risk license and provenance information for this plan.",
    );
  }

  async assertCommentPreservationGate(): Promise<void> {
    const dialog = await this.reviewDialog();
    const text = await dialog.getText();
    assert.match(text, /does not guarantee preservation of leading source comments and type documentation/);
    const apply = await dialog.$("button=Apply Import");
    const acknowledgement = await dialog.$('input[type="checkbox"]');
    assert.equal(await apply.isEnabled(), false);
    await acknowledgement.click();
    assert.equal(await apply.isEnabled(), false);
    if (this.#realDaemonJava) {
      const application = this.#applicationProcessId;
      assert.ok(application);
      await this.browser().waitUntil(async () => {
        this.#daemonProcessId = await findExecutableDescendant(application, this.#realDaemonJava!);
        return this.#daemonProcessId !== undefined;
      }, { timeout: 10_000, interval: 50 });
      await this.assertRealLegacySourcesUnchanged();
    } else {
      await this.assertFirstPlanDidNotApply();
    }
  }

  async assertRealLegacySourcesUnchanged(): Promise<void> {
    const directory = path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_TARGET_DIRECTORY);
    assert.deepEqual((await readdir(directory)).sort(), ["Existing.java"]);
    assert.equal(await readFile(path.join(directory, "Existing.java"), "utf8"),
      "package example.imports; public final class Existing {}\n");
    await this.assertPathAbsent(NATIVE_JAVA_IMPORT_PRIMARY_FILE);
  }

  async assertRealLegacyDiagnostic(): Promise<void> {
    const diagnostics = await this.browser().execute(() => {
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
      const section = [...(dialog?.querySelectorAll<HTMLElement>("h3") ?? [])]
        .find(heading => heading.textContent?.trim() === "Diagnostics")
        ?.closest<HTMLElement>("section");
      return [...(section?.querySelectorAll<HTMLElement>("li") ?? [])]
        .map(item => item.textContent?.trim());
    });
    assert.deepEqual(diagnostics, [
      "ERROR buildModel.unavailable: Java analysis unavailable for module 'workspace': 'groupId' is missing.; 'version' is missing.",
    ]);
  }

  async acknowledgeAndApply(label: string): Promise<void> {
    assert.equal(label, "Apply Import");
    this.#applyDeadline = Date.now() + APPLY_DEADLINE_MS;
    const dialog = await this.reviewDialog();
    const acknowledgement = await dialog.$('input[type="checkbox"]');
    const apply = await dialog.$("button=Apply Import");
    await acknowledgement.click();
    assert.equal(await apply.isEnabled(), true);
    await this.assertPathAbsent(NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    this.#workspaceTreeBeforeApply = await this.canonicalWorkspaceTree();
    this.#evidence.workspaceEntriesBeforeApply = this.#workspaceTreeBeforeApply.length;
    await apply.click();
    await this.waitForTranscriptLength(8, this.remainingApplyTime());
    await this.browser().waitUntil(
      async () => {
        try {
          return (
            (await readFile(
              path.join(this.paths().workspace, NATIVE_JAVA_IMPORT_PRIMARY_FILE),
              "utf8",
            )) === NATIVE_JAVA_IMPORT_FIXTURE
          );
        } catch {
          return false;
        }
      },
      { timeout: this.remainingApplyTime(), interval: 50 },
    );
  }

  async assertDistinctFreshReviewedPlanApplied(): Promise<void> {
    assert.equal(this.#evidence.firstPlan, NATIVE_JAVA_IMPORT_FIRST_PLAN);
    assert.equal(this.#evidence.secondPlan, NATIVE_JAVA_IMPORT_SECOND_PLAN);
    assert.notEqual(this.#evidence.firstPlan, this.#evidence.secondPlan);
    const applies = (await this.transcript()).filter(({ method }) => method === "refactor.apply");
    assert.equal(applies.length, 1);
    assert.equal(applies[0]?.plan, this.#evidence.secondPlan);
    assert.notEqual(applies[0]?.plan, this.#evidence.firstPlan);
  }

  async assertExactApplyPlanIdParams(): Promise<void> {
    const applies = (await this.transcript()).filter(({ method }) => method === "refactor.apply");
    assert.equal(applies.length, 1);
    assert.deepEqual(applies[0]?.params, { planId: NATIVE_JAVA_IMPORT_SECOND_PLAN });
    const serializedParams = JSON.stringify(applies[0]?.params);
    assert.equal(serializedParams.includes(NATIVE_JAVA_IMPORT_FIXTURE), false);
    for (const forbidden of [
      "code",
      "patch",
      "target",
      "targetDirectory",
      "targetPackage",
      "sourceKind",
    ]) {
      assert.equal(
        serializedParams.includes(`\"${forbidden}\"`),
        false,
        `Apply params leaked ${forbidden}`,
      );
    }
  }

  async assertSingleReportedTargetCreation(relativePath: string): Promise<void> {
    assert.equal(relativePath, NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    assert.equal(
      await readFile(path.join(this.paths().workspace, relativePath), "utf8"),
      NATIVE_JAVA_IMPORT_FIXTURE,
    );
    const state = await this.readState(this.paths().daemonState);
    assert.equal(state.writeCount, 1);
    const transcript = await this.transcript();
    const creations = transcript.filter(
      ({ method, change }) => method === "refactor.apply" && change === "create",
    );
    assert.deepEqual(creations, [
      {
        id: 6,
        method: "refactor.apply",
        plan: NATIVE_JAVA_IMPORT_SECOND_PLAN,
        target: NATIVE_JAVA_IMPORT_PRIMARY_FILE,
        length: Buffer.byteLength(NATIVE_JAVA_IMPORT_FIXTURE),
        sha256: this.#evidence.fixtureSha256,
        params: { planId: NATIVE_JAVA_IMPORT_SECOND_PLAN },
        change: "create",
        primary: true,
        writeCount: 1,
      },
    ]);
    const reportedFiles = await this.browser().execute(() => {
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
      const affectedFiles = [...(dialog?.querySelectorAll<HTMLElement>("h3") ?? [])]
        .find(({ textContent }) => textContent?.trim() === "Affected files")
        ?.closest<HTMLElement>("section");
      return [...(affectedFiles?.querySelectorAll<HTMLElement>("li") ?? [])].map((item) => ({
        change: item.querySelector("span")?.textContent?.trim().toLowerCase(),
        path: item.querySelector("code")?.textContent?.trim(),
        primary: item.querySelector("strong")?.textContent?.trim(),
      }));
    });
    assert.deepEqual(reportedFiles, [
      {
        change: "create",
        path: NATIVE_JAVA_IMPORT_PRIMARY_FILE,
        primary: "Primary file",
      },
    ]);
    await this.browser().waitUntil(
      async () =>
        (await this.browser().execute(
          (transactionId) =>
            [...document.querySelectorAll<HTMLElement>('[role="dialog"] code')].filter(
              ({ textContent }) => textContent?.trim() === transactionId,
            ).length,
          NATIVE_JAVA_IMPORT_TRANSACTION,
        )) === 1,
      { timeout: this.remainingApplyTime(), interval: 50 },
    );
    this.#evidence.transaction = NATIVE_JAVA_IMPORT_TRANSACTION;
    this.#evidence.daemonWrites = 1;
  }

  async assertWorkspaceTreeGainedOnlyReportedTarget(): Promise<void> {
    assert.ok(this.#workspaceTreeBeforeApply, "workspace tree was not captured before Apply");
    const afterApply = await this.canonicalWorkspaceTree();
    const expectedTarget: WorkspaceTreeEntry = {
      path: NATIVE_JAVA_IMPORT_PRIMARY_FILE,
      kind: "file",
      length: Buffer.byteLength(NATIVE_JAVA_IMPORT_FIXTURE),
      sha256: this.#evidence.fixtureSha256,
    };
    assert.equal(
      this.#workspaceTreeBeforeApply.some(
        ({ path: entryPath }) => entryPath === expectedTarget.path,
      ),
      false,
    );
    assert.deepEqual(
      afterApply,
      [...this.#workspaceTreeBeforeApply, expectedTarget].sort((left, right) =>
        left.path.localeCompare(right.path),
      ),
    );
    this.#evidence.workspaceEntriesAfterApply = afterApply.length;
  }

  async assertRefreshedFileExplorer(relativePath: string): Promise<void> {
    assert.equal(relativePath, NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    const item = await this.browser().$(
      `[role="treeitem"][data-path="${cssAttribute(relativePath)}"]`,
    );
    await item.waitForExist({ timeout: this.remainingApplyTime(), interval: 50 });
    assert.equal(await item.getAttribute("data-path"), relativePath);
  }

  async assertSelectedTab(fileName: string): Promise<void> {
    assert.equal(fileName, path.basename(NATIVE_JAVA_IMPORT_PRIMARY_FILE));
    const tab = await this.browser().$(
      `[role="tab"][data-path="${cssAttribute(NATIVE_JAVA_IMPORT_PRIMARY_FILE)}"]`,
    );
    await this.browser().waitUntil(
      async () => (await tab.isDisplayed()) && (await tab.getAttribute("aria-selected")) === "true",
      { timeout: this.remainingApplyTime(), interval: 50 },
    );
    assert.equal(
      await tab.getComputedLabel(),
      `${fileName} Close ${NATIVE_JAVA_IMPORT_PRIMARY_FILE}`,
    );
    const visibleLabels = await this.browser().execute(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          '[role="tab"][aria-selected="true"][data-path] > span',
        ),
      ]
        .map(({ textContent }) => textContent?.trim() ?? "")
        .filter(Boolean),
    );
    assert.deepEqual(visibleLabels, [fileName]);
    assert.equal(await tab.getAttribute("title"), NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    this.#evidence.selectedTab = fileName;
  }

  async assertRealMonacoContent(): Promise<void> {
    const editor = await this.browser().$(
      `[role="textbox"][aria-label^="Code editor for ${cssAttribute(NATIVE_JAVA_IMPORT_PRIMARY_FILE)}"]`,
    );
    await editor.waitForDisplayed({ timeout: this.remainingApplyTime(), interval: 50 });
    await this.browser().waitUntil(
      async () => {
        const inputValue = await editor.getValue();
        const renderedValue = await this.browser().execute(() =>
          [...document.querySelectorAll(".monaco-editor .view-lines .view-line")]
            .map((line) => line.textContent ?? "")
            .join("\n")
            .replaceAll("\u00a0", " "),
        );
        return (
          inputValue === NATIVE_JAVA_IMPORT_FIXTURE || renderedValue === NATIVE_JAVA_IMPORT_FIXTURE
        );
      },
      { timeout: this.remainingApplyTime(), interval: 50 },
    );
    assert.equal(
      await this.browser().$('[data-testid="story-monaco-editor"]').isExisting(),
      false,
      "native Story must not use the mocked Monaco textarea",
    );
    assert.equal(
      await this.browser().$('[data-testid="monaco-code-editor-host"]').isExisting(),
      true,
    );
    this.#evidence.monacoContentMatched = true;
  }

  async assertSourceFreeTranscript(): Promise<void> {
    const transcriptText = await readFile(this.paths().transcript, "utf8");
    assert.equal(transcriptText.includes(NATIVE_JAVA_IMPORT_FIXTURE), false);
    for (const sourceFragment of [
      "package example.imports;",
      "public final class ClipboardImportProof",
      "REQUIREMENT =",
    ]) {
      assert.equal(transcriptText.includes(sourceFragment), false);
    }
    const transcript = await this.transcript();
    assert.deepEqual(
      transcript.map(({ method }) => method),
      [
        "server.capabilities",
        "project.open",
        "server.capabilities",
        "project.open",
        "java.importExternalClass",
        "refactor.discard",
        "java.importExternalClass",
        "refactor.apply",
      ],
    );
    assert.equal(transcript[4]?.plan, NATIVE_JAVA_IMPORT_FIRST_PLAN);
    assert.equal(transcript[5]?.plan, NATIVE_JAVA_IMPORT_FIRST_PLAN);
    assert.equal(transcript[6]?.plan, NATIVE_JAVA_IMPORT_SECOND_PLAN);
    assert.equal(transcript[7]?.plan, NATIVE_JAVA_IMPORT_SECOND_PLAN);
    this.#evidence.transcriptSha256 = createHash("sha256").update(transcriptText).digest("hex");
  }

  async closeWindowAndReleaseClipboard(): Promise<void> {
    const browser = this.browser();
    assert.ok((await bounded(browser.getWindowHandles(), 2_000, "window handle query")).length > 0);
    if (this.#evidence.artifactKind === "appimage") {
      const pid = this.#applicationProcessId;
      assert.ok(pid);
      const identity = await captureOwnedApplication(pid, {
        executable: await readlink(`/proc/${pid}/exe`),
        sandbox: this.#runnerSandbox,
        workspace: this.paths().workspace,
        ideHome: this.paths().ideHome,
      });
      await requestOwnedNativeWindowClose(identity);
    } else {
      try {
        await bounded(browser.closeWindow(), 5_000, "native window close");
      } catch (error) {
        assert.equal(
          error instanceof Error ? error.message : String(error),
          "All window handles were removed, causing WebdriverIO to close the session.",
        );
      }
    }
    const releaseBrowser = async () => {
      try {
        await bounded(browser.deleteSession(), 2_000, "WebdriverIO session cleanup");
      } catch {
        // Closing the only native window may already delete the session.
      }
      this.#browser = undefined;
    };
    if (this.#evidence.artifactKind !== "appimage") await releaseBrowser();
    const applicationProcessId = this.#applicationProcessId;
    assert.ok(applicationProcessId);
    await this.waitForProcessExit(applicationProcessId, "application",
      this.#evidence.artifactKind === "appimage" ? 15_000 : PROCESS_EXIT_TIMEOUT_MS);
    this.#evidence.applicationExited = true;

    const daemonProcessId = this.#realDaemonJava
      ? this.#daemonProcessId
      : (await this.readState(this.paths().daemonState)).pid;
    assert.ok(daemonProcessId);
    assert.equal(daemonProcessId, this.#daemonProcessId);
    await this.waitForProcessExit(daemonProcessId, "RefactorKit daemon");
    this.#evidence.daemonExited = true;
    if (this.#evidence.artifactKind === "appimage") await releaseBrowser();

    const clipboard = this.#clipboardOwner;
    const clipboardExit = this.#clipboardExit;
    assert.ok(clipboard && clipboardExit);
    clipboard.kill("SIGTERM");
    const clipboardResult = await bounded(
      clipboardExit,
      PROCESS_EXIT_TIMEOUT_MS,
      "clipboard owner exit",
    );
    assert.deepEqual(clipboardResult, { code: 0, signal: null });
    const stopped = await this.readState(this.paths().clipboardState);
    assert.equal(stopped.status, "stopped");
    assert.equal(stopped.sha256, this.#evidence.fixtureSha256);
    this.#evidence.clipboardOwnerExited = true;

    const driverResult = await terminateProcess(this.#driver);
    assert.ok(driverResult, "tauri-driver exit was not observed");
    this.#driver = undefined;
    this.#evidence.driverExited = true;
    this.restoreEnvironment();
  }

  async assertProcessesExited(): Promise<void> {
    assert.equal(this.#evidence.applicationExited, true);
    assert.equal(this.#evidence.daemonExited, true);
    assert.equal(this.#evidence.clipboardOwnerExited, true);
    assert.equal(this.#evidence.driverExited, true);
    const processIds = [
      this.#applicationProcessId,
      this.#daemonProcessId,
      this.#clipboardProcessId,
      this.#driverProcessId,
    ];
    assert.equal(
      processIds.every((processId) => processId !== undefined),
      true,
    );
    for (const processId of processIds) {
      if (processId !== undefined) assert.equal(await processExists(processId), false);
    }
  }

  async assertConfiguredPathAndProcessConfinement(expectImportedFile = true): Promise<void> {
    const paths = this.paths();
    const canonicalRunner = await realpath(this.#runnerSandbox);
    const canonicalScenario = await realpath(paths.root);
    assert.ok(isContained(canonicalRunner, canonicalScenario));
    const configuredRoots = [
      paths.home,
      paths.xdgConfig,
      paths.xdgCache,
      paths.xdgData,
      paths.xdgState,
      paths.xdgRuntime,
      paths.ideHome,
      paths.workspace,
      paths.daemon,
      path.dirname(paths.transcript),
      paths.clipboard,
      paths.evidence,
    ];
    for (const configuredRoot of configuredRoots) {
      assert.ok(isContained(paths.root, configuredRoot), configuredRoot);
      assert.ok(isContained(canonicalScenario, await realpath(configuredRoot)), configuredRoot);
      await this.assertNoSymlinks(configuredRoot);
    }
    assert.deepEqual(
      [...this.#sandboxMarkedProcessIds].sort((left, right) => left - right),
      [this.#applicationProcessId, this.#clipboardProcessId, this.#driverProcessId].sort(
        (left, right) => (left ?? 0) - (right ?? 0),
      ),
    );
    if (expectImportedFile) {
      assert.equal(
        await readFile(path.join(paths.workspace, NATIVE_JAVA_IMPORT_PRIMARY_FILE), "utf8"),
        NATIVE_JAVA_IMPORT_FIXTURE,
      );
    } else {
      await this.assertPathAbsent(NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    }
    assert.equal(
      await readFile(path.join(paths.workspace, "pom.xml"), "utf8"),
      "<project><modelVersion>4.0.0</modelVersion><artifactId>native-story</artifactId></project>\n",
    );
    assert.deepEqual((await readdir(path.join(paths.workspace, ".ide"))).sort(), [
      "workspace.json",
    ]);
    assert.equal(this.#environmentRestored, true);
    this.#evidence.configuredPathsAndMarkedProcessesConfined = true;
    await writeFile(
      path.join(paths.evidence, "redacted-evidence.json"),
      `${JSON.stringify(this.#evidence, null, 2)}\n`,
      "utf8",
    );
  }

  async assertNoRefactorKitState(relativePath: string): Promise<void> {
    assert.equal(relativePath, ".refactorkit/workspace.lock");
    await assert.rejects(stat(path.join(this.paths().workspace, ".refactorkit")), {
      code: "ENOENT",
    });
  }

  evidence(): Readonly<NativeJavaImportEvidence> {
    return { ...this.#evidence };
  }

  redactedDiagnostics(): string {
    const paths = this.#paths;
    let diagnostic = this.#driverDiagnostic;
    if (paths) diagnostic = diagnostic.replaceAll(paths.root, "<SCENARIO>");
    return diagnostic
      .replaceAll(this.#runnerSandbox, "<RUNNER_SANDBOX>")
      .replaceAll(this.#applicationPath, "<APPLICATION>")
      .replaceAll(NATIVE_JAVA_IMPORT_FIXTURE, "<FIXTURE_CONTENT>")
      .replace(/\b(password|token|secret)=\S+/giu, "$1=<REDACTED>")
      .replace(/\/(?:[^\s:'"]+\/?)+/gu, "<PATH>")
      .slice(-DIAGNOSTIC_LIMIT);
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    try {
      const browser = this.#browser;
      this.#browser = undefined;
      if (browser) {
        try {
          await bounded(browser.deleteSession(), 2_000, "WebdriverIO failure cleanup");
        } catch {
          // Continue with process-owned cleanup.
        }
      }
      const applicationProcessId = this.#applicationProcessId;
      if (applicationProcessId && (await processExists(applicationProcessId))) {
        try {
          process.kill(applicationProcessId, "SIGTERM");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
        }
        await wait(250);
        if (await processExists(applicationProcessId))
          process.kill(applicationProcessId, "SIGKILL");
      }
      if (this.#paths) {
        try {
          const daemonState = await this.readState(this.#paths.daemonState);
          if (await processExists(daemonState.pid)) {
            process.kill(daemonState.pid, "SIGTERM");
            await wait(250);
            if (await processExists(daemonState.pid)) process.kill(daemonState.pid, "SIGKILL");
          }
        } catch {
          // Daemon may not have started.
        }
      }
      await terminateProcess(this.#clipboardOwner);
      await terminateProcess(this.#driver);
    } finally {
      this.restoreEnvironment();
    }
  }

  private paths(): ScenarioPaths {
    if (!this.#paths) throw new Error("native Java-import scenario sandbox has not been allocated");
    return this.#paths;
  }

  private browser(): Awaited<ReturnType<typeof remote>> {
    if (!this.#browser) throw new Error("native Java-import WebdriverIO session is unavailable");
    return this.#browser;
  }

  private async directoryItem(relativePath: string) {
    return await this.browser().$(`[role="treeitem"][data-path="${cssAttribute(relativePath)}"]`);
  }

  private async reviewDialog() {
    return await this.browser().$('[role="dialog"][aria-modal="true"]');
  }

  private captureDiagnostic(chunk: Buffer): void {
    this.#driverDiagnostic = `${this.#driverDiagnostic}${chunk.toString("utf8")}`.slice(
      -DIAGNOSTIC_LIMIT,
    );
  }

  private remainingPreviewTime(): number {
    const remaining = (this.#previewDeadline ?? 0) - Date.now();
    assert.ok(remaining > 0, "shared native preview deadline expired");
    return remaining;
  }

  private remainingApplyTime(): number {
    const remaining = (this.#applyDeadline ?? 0) - Date.now();
    assert.ok(remaining > 0, "shared native Apply deadline expired");
    return remaining;
  }

  private async transcript(): Promise<TranscriptEvent[]> {
    const text = await readFile(this.paths().transcript, "utf8");
    return text
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const value = JSON.parse(line) as TranscriptEvent;
        const allowed = new Set([
          "id",
          "method",
          "plan",
          "target",
          "length",
          "sha256",
          "params",
          "change",
          "primary",
          "writeCount",
        ]);
        assert.equal(
          Object.keys(value).every((key) => allowed.has(key)),
          true,
        );
        assert.equal(Number.isInteger(value.id), true);
        assert.equal(typeof value.method, "string");
        if (value.params !== undefined) {
          assert.deepEqual(Object.keys(value.params), ["planId"]);
          assert.equal(typeof value.params.planId, "string");
        }
        return value;
      });
  }

  private async transcriptIfPresent(): Promise<TranscriptEvent[]> {
    try {
      return await this.transcript();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  private async canonicalWorkspaceTree(): Promise<readonly WorkspaceTreeEntry[]> {
    const canonicalWorkspace = await realpath(this.paths().workspace);
    const entries: WorkspaceTreeEntry[] = [];
    const pending = [canonicalWorkspace];
    while (pending.length > 0) {
      const directory = pending.pop()!;
      const children = await readdir(directory, { withFileTypes: true });
      for (const child of children.sort((left, right) => left.name.localeCompare(right.name))) {
        const candidate = path.join(directory, child.name);
        const metadata = await lstat(candidate);
        assert.equal(
          metadata.isSymbolicLink(),
          false,
          `workspace entry is a symlink: ${child.name}`,
        );
        const canonicalCandidate = await realpath(candidate);
        assert.ok(isContained(canonicalWorkspace, canonicalCandidate), canonicalCandidate);
        const relativePath = path.relative(canonicalWorkspace, canonicalCandidate);
        if (metadata.isDirectory()) {
          entries.push({ path: relativePath, kind: "directory" });
          pending.push(canonicalCandidate);
        } else {
          assert.equal(metadata.isFile(), true, `workspace entry is not a file: ${relativePath}`);
          entries.push({
            path: relativePath,
            kind: "file",
            length: metadata.size,
            sha256: await sha256File(canonicalCandidate),
          });
        }
      }
    }
    return entries.sort((left, right) => left.path.localeCompare(right.path));
  }

  private async assertSandboxMarkedProcess(processId: number): Promise<void> {
    const environment = (await readFile(`/proc/${processId}/environ`, "utf8")).split("\0");
    assert.equal(
      environment.includes(`IDE_STORY_NATIVE_GUI_SANDBOX_PATH=${this.#runnerSandbox}`),
      true,
    );
    assert.equal(
      environment.includes(`IDE_STORY_NATIVE_GUI_ARTIFACT_PATH=${this.paths().evidence}`),
      true,
    );
    assert.ok(isContained(this.paths().root, this.paths().evidence));
    this.#sandboxMarkedProcessIds.add(processId);
  }

  private async waitForTranscriptLength(
    length: number,
    timeoutMs?: number,
  ): Promise<TranscriptEvent[]> {
    const deadline = Date.now() + (timeoutMs ?? this.remainingPreviewTime());
    while (Date.now() < deadline) {
      try {
        const transcript = await this.transcript();
        if (transcript.length >= length) return transcript;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      await wait(25);
    }
    throw new Error(`daemon transcript did not reach ${length} events before the shared deadline`);
  }

  private async readState(filePath: string): Promise<FixtureState> {
    return JSON.parse(await readFile(filePath, "utf8")) as FixtureState;
  }

  private async waitForState(
    filePath: string,
    predicate: (state: FixtureState) => boolean,
  ): Promise<FixtureState> {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      try {
        const state = await this.readState(filePath);
        if (predicate(state)) return state;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      await wait(25);
    }
    throw new Error(`fixture state did not become ready: ${path.basename(filePath)}`);
  }

  private async waitForProcessExit(processId: number, label: string, timeoutMs = PROCESS_EXIT_TIMEOUT_MS): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (await processExists(processId)) {
      if (Date.now() >= deadline) {
        const status = await readFile(`/proc/${processId}/status`, "utf8").catch(() => "");
        const state = status.split("\n").find((line) => line.startsWith("State:")) ?? "State: unavailable";
        throw new Error(`${label} ${processId} did not exit (${state.trim()})`);
      }
      await wait(50);
    }
  }

  private restoreEnvironment(): void {
    if (this.#environmentRestored) return;
    for (const name of OVERRIDDEN_ENVIRONMENT) {
      const original = this.#originalEnvironment.get(name);
      if (original === undefined) delete process.env[name];
      else process.env[name] = original;
    }
    this.#environmentRestored = true;
    this.#evidence.environmentRestored = true;
  }

  private async assertNoSymlinks(root: string): Promise<void> {
    const pending = [root];
    while (pending.length > 0) {
      const current = pending.pop()!;
      for (const entry of await readdir(current, { withFileTypes: true })) {
        const candidate = path.join(current, entry.name);
        const metadata = await lstat(candidate);
        assert.equal(
          metadata.isSymbolicLink(),
          false,
          `scenario effect is a symbolic link: ${entry.name}`,
        );
        assert.ok(isContained(root, candidate));
        if (entry.isDirectory()) pending.push(candidate);
      }
    }
  }

  private async waitForDriver(port: number): Promise<void> {
    const deadline = Date.now() + DRIVER_START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const exited = this.#driverExit
        ? await Promise.race([this.#driverExit, wait(0).then(() => undefined)])
        : undefined;
      if (exited)
        throw new Error(`tauri-driver exited before readiness: ${JSON.stringify(exited)}`);
      try {
        const response = await fetch(`http://127.0.0.1:${port}/status`, {
          signal: AbortSignal.timeout(500),
        });
        if (response.ok) return;
      } catch {
        // Retry to the bounded readiness deadline.
      }
      await wait(50);
    }
    throw new Error(`tauri-driver did not become ready within ${DRIVER_START_TIMEOUT_MS}ms`);
  }

  private async waitForApplicationProcess(): Promise<number> {
    const driverProcessId = this.#driver?.pid;
    assert.ok(driverProcessId, "tauri-driver process ID is unavailable");
    const deadline = Date.now() + SESSION_START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const application = await ownedApplicationDescendant(driverProcessId, this.#applicationPath);
      if (application !== undefined) return application.pid;
      await wait(50);
    }
    throw new Error("release/no-bundle application was not observed under tauri-driver");
  }
}
