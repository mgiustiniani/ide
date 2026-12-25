import { spawn, type ChildProcess } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer as createNetServer } from "node:net";
import { join } from "node:path";

import { chromium, expect as browserExpect, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const expectLayout = browserExpect.configure({ timeout: 1_500 });
const workspaceRoot = join(import.meta.dirname, "../../../../..");
const uiRoot = join(workspaceRoot, "packages/ui");
const webRoot = join(workspaceRoot, "apps/web");
const viteEntrypoint = join(webRoot, "node_modules/vite/bin/vite.js");
const viteConfig = join(webRoot, "vite.config.ts");
const browserCandidates = [
  chromium.executablePath(),
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/google-chrome",
];

let browser: Browser;
let page: Page;
let server: ChildProcess;
let fixtureRoot: string;
let origin: string;

interface LayoutGeometry {
  readonly viewportWidth: number;
  readonly documentClientWidth: number;
  readonly documentScrollWidth: number;
  readonly workspaceClientWidth: number;
  readonly workspaceScrollWidth: number;
  readonly editorRowClientWidth: number;
  readonly editorRowScrollWidth: number;
  readonly editorWidth: number;
  readonly rightSidebarWidth: number;
  readonly editorRowRight: number;
  readonly rightSidebarRight: number;
}

describe("PanelLayout responsive right sidebar", () => {
  beforeAll(async () => {
    fixtureRoot = await mkdtemp(join(uiRoot, ".panel-layout-browser-"));
    await writeBrowserFixture(fixtureRoot);

    const port = await findAvailableLoopbackPort();
    origin = `http://127.0.0.1:${port}`;
    server = spawn(
      process.execPath,
      [
        viteEntrypoint,
        fixtureRoot,
        "--config",
        viteConfig,
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--strictPort",
        "--clearScreen",
        "false",
      ],
      {
        cwd: webRoot,
        detached: process.platform !== "win32",
        env: { ...process.env, NO_COLOR: "1" },
        stdio: "ignore",
      },
    );
    await waitForServer(server, origin);

    browser = await launchAvailableChromium();
    page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  }, 30_000);

  afterAll(async () => {
    await page?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await stopServer(server);
    if (fixtureRoot) await rm(fixtureRoot, { force: true, recursive: true });
  });

  it.each([420, 320])(
    "retains a requested %ipx right-sidebar width when the editor row has room",
    async (requestedWidth) => {
      await openComposition(1280, requestedWidth);

      const geometry = await measureLayout();

      expect(geometry.rightSidebarWidth).toBeCloseTo(requestedWidth, 0);
      expect(geometry.editorWidth).toBeGreaterThan(0);
      expect(geometry.rightSidebarRight).toBeLessThanOrEqual(geometry.editorRowRight + 1);
    },
  );

  it.each([700, 480])(
    "keeps the editor and right sidebar positive without horizontal overflow at %ipx",
    async (viewportWidth) => {
      await openComposition(viewportWidth, 420);

      const geometry = await measureLayout();

      expect(geometry.editorWidth).toBeGreaterThan(0);
      expect(geometry.rightSidebarWidth).toBeGreaterThan(0);
      expect(geometry.rightSidebarRight).toBeLessThanOrEqual(geometry.editorRowRight + 1);
      expect(geometry.editorRowScrollWidth).toBeLessThanOrEqual(geometry.editorRowClientWidth);
      expect(geometry.workspaceScrollWidth).toBeLessThanOrEqual(geometry.workspaceClientWidth);
      expect(geometry.documentScrollWidth).toBeLessThanOrEqual(geometry.documentClientWidth);
      expect(geometry.documentClientWidth).toBe(geometry.viewportWidth);
    },
  );

  it("limits both panels in a smaller viewport and restores their preferred dimensions when it grows", async () => {
    await openComposition(1680, 320, "&preferredPanels=large");
    await expectLayout(page.locator(".ide-workspace")).toHaveCSS("display", "flex");
    const sidebar = page.getByRole("separator", { name: "Resize file explorer" });
    const bottom = page.getByRole("separator", { name: "Resize bottom panel" });
    await expectLayout(sidebar).toHaveAttribute("aria-valuenow", "740");
    await expectLayout(bottom).toHaveAttribute("aria-valuenow", "430");

    await page.setViewportSize({ width: 600, height: 420 });
    await expect.poll(async () => Number(await sidebar.getAttribute("aria-valuenow")), { timeout: 1_500 }).toBeLessThan(400);
    await expect.poll(async () => Number(await bottom.getAttribute("aria-valuenow")), { timeout: 1_500 }).toBeLessThan(280);
    const narrow = await measureLayout();
    expect(narrow.editorWidth).toBeGreaterThan(240);
    expect(narrow.workspaceScrollWidth).toBe(narrow.workspaceClientWidth);

    await page.setViewportSize({ width: 1680, height: 720 });
    await expectLayout(sidebar).toHaveAttribute("aria-valuenow", "740");
    await expectLayout(bottom).toHaveAttribute("aria-valuenow", "430");
  });

  it("reserves editor width before sizing both tool panes and restores the requested widths", async () => {
    await openComposition(1800, 420, "&preferredPanels=large&resizeDock=true&manyActivities=true");
    const sidebar = page.getByRole("separator", { name: "Resize file explorer" });
    const dock = page.getByRole("separator", { name: "Resize Agent tool window" });
    const agent = page.getByRole("button", { name: "Agent" });
    await expectLayout(sidebar).toHaveAttribute("aria-valuenow", "740");
    await expectLayout(dock).toHaveAttribute("aria-valuenow", "420");

    await page.setViewportSize({ width: 1024, height: 800 });
    await expect.poll(async () => (await measureLayout()).editorWidth, { timeout: 1_500 }).toBeGreaterThanOrEqual(440);
    expect(Number(await sidebar.getAttribute("aria-valuenow"))).toBeLessThan(740);
    expect(Number(await dock.getAttribute("aria-valuenow"))).toBeLessThan(420);
    await sidebar.press("ArrowRight");
    await dock.press("ArrowLeft");
    expect((await measureLayout()).editorWidth).toBeGreaterThanOrEqual(440);

    const narrowSidebar = Number(await sidebar.getAttribute("aria-valuenow"));
    await agent.click();
    await expectLayout(agent).toHaveAttribute("aria-expanded", "false");
    await expect.poll(async () => Number(await sidebar.getAttribute("aria-valuenow")), { timeout: 1_500 })
      .toBeGreaterThan(narrowSidebar);
    await agent.click();
    await expectLayout(agent).toHaveAttribute("aria-expanded", "true");
    await expectLayout(sidebar).toHaveAttribute("aria-valuenow", String(narrowSidebar));

    await page.setViewportSize({ width: 1800, height: 720 });
    await expectLayout(sidebar).toHaveAttribute("aria-valuenow", "740");
    await expectLayout(dock).toHaveAttribute("aria-valuenow", "420");
  });

  it("resizes the right dock toward the editor and restores its preferred width after a narrow viewport", async () => {
    await openComposition(1280, 420, "&resizeDock=true");
    const handle = page.getByRole("separator", { name: "Resize Agent tool window" });
    await expectLayout(handle).toHaveAttribute("aria-valuenow", "420");
    await handle.press("ArrowLeft");
    await expectLayout(handle).toHaveAttribute("aria-valuenow", "430");
    const start = await handle.boundingBox();
    if (!start) throw new Error("The Agent resize separator has no bounds");
    await page.mouse.move(start.x + start.width / 2, start.y + 20);
    await page.mouse.down();
    await page.mouse.move(start.x + start.width / 2 + 32, start.y + 20, { steps: 4 });
    await page.mouse.up();
    await expectLayout(handle).toHaveAttribute("aria-valuenow", "398");

    await page.setViewportSize({ width: 650, height: 720 });
    await expectLayout(handle).not.toHaveAttribute("aria-valuenow", "398");
    const narrow = await measureLayout();
    expect(narrow.editorWidth).toBeGreaterThan(0);
    expect(narrow.rightSidebarWidth).toBeLessThanOrEqual(narrow.editorRowClientWidth / 2);
    await page.setViewportSize({ width: 1280, height: 720 });
    await expectLayout(handle).toHaveAttribute("aria-valuenow", "398");
  });

  it("keeps independent tools reachable and reveals an activity opened from the editor in a short window", async () => {
    await openComposition(800, 420, "&manyActivities=true");
    await page.setViewportSize({ width: 800, height: 330 });
    const rail = page.getByRole("navigation", { name: "Primary activity" });
    const agent = rail.getByRole("button", { name: "Agent" });
    const openFromEditor = page.getByRole("button", { name: "Open the last activity" });

    await openFromEditor.click();
    const last = rail.getByRole("tab", { name: "Workspace tool 12" });
    await expectLayout(last).toHaveAttribute("aria-selected", "true");
    await expectLayout(last).toBeInViewport({ ratio: 1 });
    await expectLayout(agent).toBeInViewport({ ratio: 1 });
    await expectLayout(openFromEditor).toBeFocused();
    expect(await last.evaluate(element => getComputedStyle(element.firstElementChild!).writingMode)).toBe("horizontal-tb");
    expect(await rail.getByRole("tab", { name: "Docs" }).count()).toBe(0);

    await page.setViewportSize({ width: 800, height: 260 });
    await expectLayout(last).toBeInViewport({ ratio: 1 });
    await expectLayout(agent).toBeInViewport({ ratio: 1 });

    await last.press("Home");
    const explorer = rail.getByRole("tab", { name: "Explorer" });
    await expectLayout(explorer).toBeFocused();
    await expectLayout(explorer).toHaveCSS("outline-style", "solid");
    await expectLayout(agent).toBeInViewport({ ratio: 1 });
  });

  it("reveals the selected bottom tool on resize and only moves focus for keyboard expansion", async () => {
    await openComposition(1280, 420, "&bottomTools=true");
    const reveal = page.getByRole("button", { name: "Open Database" });
    const tab = page.getByRole("tab", { name: "Database" });
    await reveal.click();
    await expectLayout(tab).toHaveAttribute("aria-selected", "true");
    await expectLayout(reveal).toBeFocused();

    await page.setViewportSize({ width: 380, height: 720 });
    const strip = page.getByRole("tablist", { name: "Tool windows" });
    expect(await strip.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
    await expectLayout(tab).toBeInViewport({ ratio: 0.99 });
    await expectLayout(reveal).toBeFocused();

    const collapse = page.getByRole("button", { name: "Collapse bottom panel" });
    const expand = page.getByRole("button", { name: "Expand bottom panel" });
    await collapse.press("Space");
    await expectLayout(expand).toBeFocused();
    await expand.press("Enter");
    await expectLayout(tab).toBeFocused();
    await expectLayout(tab).toBeInViewport({ ratio: 0.99 });
    await tab.press("Home");
    await expectLayout(strip.getByRole("tab", { name: "Terminal" })).toBeFocused();

    await collapse.click();
    await expand.click();
    await expectLayout(collapse).toBeFocused();
  });
});

async function openComposition(viewportWidth: number, requestedWidth: number, extraQuery = ""): Promise<void> {
  await page.setViewportSize({ width: viewportWidth, height: 720 });
  await page.goto(`${origin}/?rightWidth=${requestedWidth}${extraQuery}`, { waitUntil: "domcontentloaded" });
  await page.locator("[data-panel-layout-ready]").waitFor({ state: "visible" });
}

async function measureLayout(): Promise<LayoutGeometry> {
  return page.evaluate(() => {
    const workspace = document.querySelector<HTMLElement>(".ide-workspace");
    const editorRow = document.querySelector<HTMLElement>(".ide-editor-row");
    const editor = document.querySelector<HTMLElement>(".ide-main-editor-pane");
    const rightSidebar = document.querySelector<HTMLElement>(".ide-right-sidebar-pane");
    if (!workspace || !editorRow || !editor || !rightSidebar) {
      throw new Error("PanelLayout browser fixture is missing a required region");
    }

    const editorBounds = editor.getBoundingClientRect();
    const editorRowBounds = editorRow.getBoundingClientRect();
    const rightSidebarBounds = rightSidebar.getBoundingClientRect();
    return {
      viewportWidth: window.innerWidth,
      documentClientWidth: document.documentElement.clientWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      workspaceClientWidth: workspace.clientWidth,
      workspaceScrollWidth: workspace.scrollWidth,
      editorRowClientWidth: editorRow.clientWidth,
      editorRowScrollWidth: editorRow.scrollWidth,
      editorWidth: editorBounds.width,
      rightSidebarWidth: rightSidebarBounds.width,
      editorRowRight: editorRowBounds.right,
      rightSidebarRight: rightSidebarBounds.right,
    };
  });
}

async function findAvailableLoopbackPort(): Promise<number> {
  const reservation = createNetServer();
  await new Promise<void>((resolve, reject) => {
    reservation.once("error", reject);
    reservation.listen(0, "127.0.0.1", resolve);
  });
  const address = reservation.address();
  if (!address || typeof address === "string") {
    reservation.close();
    throw new Error("Could not reserve a loopback port for the PanelLayout browser fixture");
  }
  await new Promise<void>((resolve, reject) => {
    reservation.close((error) => (error ? reject(error) : resolve()));
  });
  return address.port;
}

async function waitForServer(processHandle: ChildProcess, serverOrigin: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (processHandle.exitCode !== null || processHandle.signalCode !== null) {
      throw new Error("PanelLayout browser fixture server exited before readiness");
    }
    try {
      const response = await fetch(serverOrigin, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) {
        await response.body?.cancel();
        return;
      }
    } catch {
      // Keep polling until the bounded startup deadline expires.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("PanelLayout browser fixture server did not become ready");
}

async function stopServer(processHandle?: ChildProcess): Promise<void> {
  if (!processHandle || processHandle.exitCode !== null || processHandle.signalCode !== null)
    return;
  const exit = new Promise<void>((resolve) => processHandle.once("exit", () => resolve()));
  if (process.platform === "win32") processHandle.kill("SIGTERM");
  else if (processHandle.pid) process.kill(-processHandle.pid, "SIGTERM");
  await Promise.race([exit, new Promise((resolve) => setTimeout(resolve, 2_000))]);
  if (processHandle.exitCode === null && processHandle.signalCode === null) {
    if (process.platform === "win32") processHandle.kill("SIGKILL");
    else if (processHandle.pid) process.kill(-processHandle.pid, "SIGKILL");
  }
}

async function launchAvailableChromium(): Promise<Browser> {
  const failures: string[] = [];
  for (const executablePath of browserCandidates) {
    try {
      await access(executablePath, fsConstants.X_OK);
      return await chromium.launch({ executablePath, headless: true, timeout: 15_000 });
    } catch (error) {
      failures.push(error instanceof Error ? error.message.split("\n", 1)[0] : String(error));
    }
  }
  throw new Error(`No compatible Chromium executable was available: ${failures.join("; ")}`);
}

async function writeBrowserFixture(root: string): Promise<void> {
  const panelLayoutUrl = `/@fs/${join(uiRoot, "src/components/PanelLayout/PanelLayout.tsx")}`;
  const bottomPanelUrl = `/@fs/${join(uiRoot, "src/components/PanelLayout/BottomPanel.tsx")}`;
  const globalsUrl = `/@fs/${join(uiRoot, "src/styles/globals.css")}`;
  await writeFile(join(root, "postcss.config.mjs"),
    `export { default } from ${JSON.stringify(join(webRoot, "postcss.config.js"))};`);
  await writeFile(
    join(root, "index.html"),
    '<!doctype html><html class="dark"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/></head><body><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>',
  );
  await writeFile(
    join(root, "main.tsx"),
    `import React from "react";
import ReactDOM from "react-dom/client";
import { PanelLayout } from ${JSON.stringify(panelLayoutUrl)};
import { BottomPanel } from ${JSON.stringify(bottomPanelUrl)};
import ${JSON.stringify(globalsUrl)};

const query = new URLSearchParams(window.location.search);
const requestedWidth = Number(query.get("rightWidth")) || 420;
const resizeDock = query.get("resizeDock") === "true";
const largePanels = query.get("preferredPanels") === "large";
const manyActivities = query.get("manyActivities") === "true";
const bottomTools = query.get("bottomTools") === "true";
const activities = manyActivities ? Array.from({ length: 12 }, (_, index) => {
  const label = "Workspace tool " + (index + 1);
  return { id: "tool-" + (index + 1), label, content: <p>{label} content</p> };
}) : undefined;
const layout = {
  visibility: {
    leftSidebar: { visible: true, active: false },
    mainArea: { visible: true, active: true },
    bottomPanel: { visible: true, active: false },
  },
  sizes: { leftSidebarWidth: largePanels ? 740 : 280, rightSidebarWidth: requestedWidth, bottomPanelHeight: largePanels ? 430 : 250 },
  minSizes: { leftSidebarWidth: 160, rightSidebarWidth: 320, bottomPanelHeight: 80 },
};

function Fixture() {
  const [dockWidth, setDockWidth] = React.useState(requestedWidth);
  const [activity, setActivity] = React.useState("explorer");
  const [showAgent, setShowAgent] = React.useState(true);
  const [bottomVisible, setBottomVisible] = React.useState(true);
  const [tool, setTool] = React.useState("Terminal");
  const tabs = ["Terminal", "HTTP Client", "Problems", "Database"].map((label, index) => ({
    id: String(index), label, isActive: tool === label,
  }));
  const bottomContent = bottomTools
    ? <BottomPanel tabs={tabs} onTabActivate={id => setTool(tabs[Number(id)].label)}>{tool} contents</BottomPanel>
    : <div>Terminal</div>;
  const editor = bottomTools ? <button onClick={() => setTool("Database")}>Open Database</button> : <div>Editor</div>;
  return <div data-panel-layout-ready style={{ height: "100vh", width: "100vw" }}>
    <PanelLayout
      leftSidebar={<div>Files</div>}
      activityContributions={activities}
      activeActivity={activity}
      onActivityChange={setActivity}
      mainContent={manyActivities ? <button onClick={() => setActivity("tool-12")}>Open the last activity</button> : editor}
      bottomContent={bottomContent}
      rightSidebarContent={showAgent ? <div>Agent</div> : null}
      rightSidebarToggle={manyActivities ? { label: "Agent", title: "AI Workbench", onToggle: () => setShowAgent(!showAgent) } : undefined}
      rightSidebarWidth={dockWidth}
      rightSidebarAriaLabel="Agent tool window"
      onResizeRight={resizeDock ? setDockWidth : undefined}
      layout={{ ...layout, visibility: { ...layout.visibility, bottomPanel: { visible: bottomVisible, active: false } } }}
      onResizeLeft={() => undefined}
      onResizeBottom={() => undefined}
      onToggleBottomPanel={bottomTools ? () => setBottomVisible(visible => !visible) : undefined}
      statusBarLeft={<span>Ready</span>}
    />
  </div>;
}
ReactDOM.createRoot(document.getElementById("root")!).render(<Fixture />);
`,
  );
}
