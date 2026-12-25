import { Given, Then, When } from "@cucumber/cucumber";

import type { StoryWorld } from "../support/world.js";

Given<StoryWorld>(
  "an isolated temporary sandbox contains the authorized workspace and all desktop user state",
  async function () {
    await this.createNativeDesktopFileOpenSession().assertSandboxReady();
  },
);

Given<StoryWorld>(
  "the workspace root contains a deterministic file named {string}",
  async function (fileName: string) {
    await this.nativeDesktopFileOpenSession().createFixture(fileName);
  },
);

Given<StoryWorld>(
  "the workspace contains a nested Java file named {string}",
  async function (filePath: string) {
    await this.nativeDesktopFileOpenSession().createNestedJavaFixture(filePath);
  },
);

Given<StoryWorld>("its unique exact logical content is:", async function (content: string) {
  await this.nativeDesktopFileOpenSession().setExactFixtureContent(content);
});

Then<StoryWorld>(
  "the authorized File Explorer becomes ready",
  { timeout: 20_000 },
  async function () {
    await this.nativeDesktopFileOpenSession().waitForFileExplorer();
  },
);

Then<StoryWorld>(
  "it exposes {string} as a visible file item with an accessible name",
  { timeout: 20_000 },
  async function (fileName: string) {
    await this.nativeDesktopFileOpenSession().assertAccessibleFileItem(fileName);
  },
);

When<StoryWorld>("the person clicks that file item", async function () {
  await this.nativeDesktopFileOpenSession().clickFileItem();
});

When<StoryWorld>(
  /^the person opens Go to File using the (Ctrl\+P shortcut|empty editor)$/,
  { timeout: 15_000 },
  async function (entryPoint: string) {
    await this.nativeDesktopFileOpenSession().openGoToFile(entryPoint === "empty editor");
  },
);

When<StoryWorld>(
  "the person searches Quick Open for {string} and expects {string}",
  async function (query: string, filePath: string) {
    await this.nativeDesktopFileOpenSession().searchQuickOpen(query, filePath);
  },
);

When<StoryWorld>(
  "the person opens the Quick Open result {string}",
  async function (filePath: string) {
    await this.nativeDesktopFileOpenSession().selectQuickOpenResult(filePath);
  },
);

Then<StoryWorld>(
  "within {int} seconds the selected path is exactly the sandboxed workspace path for {string}",
  { timeout: 20_000 },
  async function (seconds: number, fileName: string) {
    await this.nativeDesktopFileOpenSession().assertSelectedPathWithin(seconds, fileName);
  },
);

Then<StoryWorld>(
  "within the same {int} seconds the active editor tab is exactly {string} and exposes its selected state",
  { timeout: 20_000 },
  async function (seconds: number, fileName: string) {
    await this.nativeDesktopFileOpenSession().assertActiveTabWithin(seconds, fileName);
  },
);

Then<StoryWorld>(
  "within the same {int} seconds Monaco is ready with the unique exact logical content of {string}",
  { timeout: 20_000 },
  async function (seconds: number, fileName: string) {
    await this.nativeDesktopFileOpenSession().assertMonacoContentWithin(seconds, fileName);
  },
);

Then<StoryWorld>(
  "the editor shows neither an opening placeholder nor a file-open failure",
  async function () {
    await this.nativeDesktopFileOpenSession().assertNoOpeningOrFailure();
  },
);

Then<StoryWorld>("the native window remains responsive without hanging", async function () {
  await this.nativeDesktopFileOpenSession().assertResponsive();
});

When<StoryWorld>("the person closes the native window", { timeout: 10_000 }, async function () {
  await this.nativeDesktopFileOpenSession().closeNativeWindow();
});

Then<StoryWorld>("the executable exits cleanly", { timeout: 20_000 }, async function () {
  await this.assertNativeExecutableExited();
});

Then<StoryWorld>(
  "no state has been written outside the temporary sandbox",
  { timeout: 10_000 },
  async function () {
    await this.nativeDesktopFileOpenSession().assertSandboxConfinement();
    await this.attachNativeDesktopEvidence();
  },
);

Given<StoryWorld>("the workspace contains an UnrealScript source fixture", async function () {
  await this.nativeDesktopFileOpenSession().createUnrealScriptFixture();
});

Then<StoryWorld>("Monaco renders UnrealScript keywords and comments with distinct lexical styling", { timeout: 15_000 }, async function () {
  await this.nativeDesktopFileOpenSession().assertUnrealScriptHighlighting();
});

Given<StoryWorld>("an isolated UnrealScript editor sandbox is ready", async function () {
  await this.createNativeDesktopFileOpenSession().assertSandboxReady("REQ-XCOM2-UNREALSCRIPT-EDITOR-001");
});

When<StoryWorld>("the production desktop application is launched for this workspace", { timeout: 35_000 }, async function () {
  await this.nativeDesktopFileOpenSession().launch();
});

Given<StoryWorld>("an isolated editor path identity workspace is ready", async function () {
  await this.createNativeDesktopFileOpenSession().assertSandboxReady("REQ-IDE-EDITOR-PATH-IDENTITY-001");
  await this.nativeDesktopFileOpenSession().createPathIdentityFixture();
});

When<StoryWorld>("the person selects the literal backslash file", { timeout: 15_000 }, async function () {
  await this.nativeDesktopFileOpenSession().selectLiteralBackslashFile();
});

Then<StoryWorld>("the editor refuses that path without opening its sibling", { timeout: 10_000 }, async function () {
  await this.nativeDesktopFileOpenSession().assertLiteralFileRefused();
});

When<StoryWorld>("the person opens the distinct file inside the folder", { timeout: 10_000 }, async function () {
  await this.nativeDesktopFileOpenSession().openPathIdentitySibling();
});

Then<StoryWorld>("the exact sibling source opens with UnrealScript highlighting and retains an unsaved edit", { timeout: 20_000 }, async function () {
  await this.nativeDesktopFileOpenSession().assertPathIdentitySibling();
});

When<StoryWorld>("the person edits a separate file without saving", { timeout: 20_000 }, async function () {
  await this.nativeDesktopFileOpenSession().editPathIdentityDraft();
});

Then<StoryWorld>("the separate unsaved draft is preserved and can be undone", { timeout: 20_000 }, async function () {
  await this.nativeDesktopFileOpenSession().verifyAndRestorePathIdentityDraft();
});
