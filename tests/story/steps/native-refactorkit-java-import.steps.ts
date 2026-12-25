import assert from "node:assert/strict";

import { Given, Then, When, type DataTable } from "@cucumber/cucumber";

import {
  NATIVE_JAVA_IMPORT_FIXTURE,
  NATIVE_JAVA_IMPORT_COMMENT_FIXTURE,
  NATIVE_JAVA_IMPORT_PRIMARY_FILE,
  NATIVE_JAVA_IMPORT_TARGET_DIRECTORY,
} from "../fixtures/native-refactorkit-java-import-fixtures.js";
import type { StoryWorld } from "../support/world.js";

Given<StoryWorld>(
  "one scenario sandbox contains the authorized Maven-like workspace and isolated HOME and XDG state",
  async function () {
    await this.createNativeRefactorKitJavaImportSession().allocateScenarioSandbox();
  },
);

Given<StoryWorld>(
  "the workspace contains the existing package directory {string}",
  async function (packageDirectory: string) {
    await this.nativeRefactorKitJavaImportSession().createWorkspace(packageDirectory);
  },
);

Given<StoryWorld>(
  "a sandbox-owned Linux X11 clipboard owner holds exactly:",
  { timeout: 10_000 },
  async function (source: string) {
    assert.ok([NATIVE_JAVA_IMPORT_FIXTURE, NATIVE_JAVA_IMPORT_COMMENT_FIXTURE].includes(source));
    await this.nativeRefactorKitJavaImportSession().startClipboardOwner(source);
  },
);

Given<StoryWorld>(
  "a sandboxed deterministic daemon advertises all of these RefactorKit capabilities:",
  async function (table: DataTable) {
    const session = this.nativeRefactorKitJavaImportSession();
    session.assertCapabilities(
      table.hashes().map((row) => ({
        declaration: row.declaration ?? "",
        conformantContract: row["conformant contract"] ?? "",
      })),
    );
    await session.createDaemonFixture();
  },
);

Given<StoryWorld>(
  "a sandboxed deterministic daemon offers import without comment-preservation discovery",
  async function () {
    await this.nativeRefactorKitJavaImportSession().createDaemonFixture(false);
  },
);

Given<StoryWorld>(
  "an explicitly selected packaged legacy RefactorKit daemon is used for this isolated workspace",
  async function () {
    await this.nativeRefactorKitJavaImportSession().createRealLegacyDaemon();
  },
);

Given<StoryWorld>(
  "its absolute executable is selected only through {string} and the guarded production {string} override",
  function (allowName: string, daemonName: string) {
    this.nativeRefactorKitJavaImportSession().assertGuardedDaemonOverride(allowName, daemonName);
  },
);

Given<StoryWorld>(
  "the process environment cannot discover a global RefactorKit command or daemon",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertNoGlobalDaemonDiscovery();
  },
);

When<StoryWorld>(
  /^a freshly built production release\/no-bundle Tauri executable is launched directly on Linux X11 with the scenario HOME, XDG, workspace, daemon, and clipboard state$/,
  { timeout: 35_000 },
  async function () {
    await this.nativeRefactorKitJavaImportSession().launch();
  },
);

When<StoryWorld>(
  "the production desktop starts on Linux X11 with the isolated workspace, daemon, and clipboard",
  { timeout: 35_000 },
  async function () {
    await this.nativeRefactorKitJavaImportSession().launch();
  },
);

When<StoryWorld>(
  "the developer expands the actual File Explorer to {string}",
  { timeout: 20_000 },
  async function (directory: string) {
    assert.equal(directory, NATIVE_JAVA_IMPORT_TARGET_DIRECTORY);
    await this.nativeRefactorKitJavaImportSession().expandToDirectory(directory);
  },
);

When<StoryWorld>(
  "opens that directory's actual context menu and chooses {string}",
  { timeout: 25_000 },
  async function (label: string) {
    await this.nativeRefactorKitJavaImportSession().openContextMenuAndChoose(label);
  },
);

Then<StoryWorld>(
  "the first actual directory context-menu action produces exactly one corresponding native preview carrying the exact fixture from the sandbox-owned Linux X11 clipboard owner through the production native clipboard command, with no duplicate preview",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertNativePreviewAfterAction(1);
  },
);

Then<StoryWorld>(
  "the deterministic daemon accepts that exact fixture and selected directory for the first preview",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertExactPreview(1);
  },
);

Then<StoryWorld>(
  "the actual review dialog binds the first plan to all of this evidence:",
  async function (table: DataTable) {
    await this.nativeRefactorKitJavaImportSession().assertFirstReview(
      table.hashes().map((row) => ({
        evidence: row.evidence ?? "",
        reviewedValue: row["reviewed value"] ?? "",
      })),
    );
  },
);

Then<StoryWorld>("{string} is still absent", async function (relativePath: string) {
  await this.nativeRefactorKitJavaImportSession().assertPathAbsent(relativePath);
});

When<StoryWorld>(
  "the developer chooses {string} in the actual review dialog",
  async function (label: string) {
    await this.nativeRefactorKitJavaImportSession().cancelReview(label);
  },
);

Then<StoryWorld>("exactly one discard is correlated to the first reviewed plan", async function () {
  await this.nativeRefactorKitJavaImportSession().assertFirstDiscard();
});

Then<StoryWorld>(
  "no Apply request or project-content write occurs for that plan",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertFirstPlanDidNotApply();
  },
);

Then<StoryWorld>(
  /^"src\/main\/java\/example\/imports\/ClipboardImportProof\.java" remains absent$/u,
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertPathAbsent(
      "src/main/java/example/imports/ClipboardImportProof.java",
    );
  },
);

When<StoryWorld>(
  "the developer repeats the actual directory context-menu action",
  { timeout: 25_000 },
  async function () {
    await this.nativeRefactorKitJavaImportSession().repeatContextMenuAction();
  },
);

Then<StoryWorld>(
  "the repeated actual directory context-menu action produces exactly one corresponding native preview carrying the exact fixture from the sandbox-owned Linux X11 clipboard owner through the production native clipboard command, with no duplicate preview",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertNativePreviewAfterAction(2);
  },
);

Then<StoryWorld>(
  "the daemon returns a distinct fresh plan for the same exact fixture and selected directory",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertFreshSecondPlan();
  },
);

Then<StoryWorld>(
  "the actual review dialog requires acknowledgement of the fresh plan's unknown-license and high-risk evidence before Apply is enabled",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertAcknowledgementGate();
  },
);

Then<StoryWorld>(
  "the review explains the missing comment guarantee and keeps Apply disabled even after acknowledgement",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertCommentPreservationGate();
  },
);

Then<StoryWorld>(
  "the legacy provider workspace retains its existing source and has no imported file",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertRealLegacySourcesUnchanged();
  },
);

Then<StoryWorld>(
  "the review displays the unlocated build-model error without inventing a position",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertRealLegacyDiagnostic();
  },
);

Then<StoryWorld>(
  "the native capability reports legacy import preview without Apply",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertRealLegacyCapability();
  },
);

Given<StoryWorld>("the workspace has a valid Maven project descriptor", async function () {
  await this.nativeRefactorKitJavaImportSession().makeMavenProjectValid();
});

Given<StoryWorld>("the workspace has a preexisting persistent identity", async function () {
  await this.nativeRefactorKitJavaImportSession().createPersistentWorkspaceIdentity();
});

Then<StoryWorld>("the registered workspace retains that persistent identity", async function () {
  await this.nativeRefactorKitJavaImportSession().assertPersistentWorkspaceIdentity();
});

Given<StoryWorld>("the comment-preserving packaged daemon uses a test-controlled response transport", async function () {
  await this.nativeRefactorKitJavaImportSession().createRealLegacyDaemon("packaged-comments", true);
});

Then<StoryWorld>("the native capability permits comment-preserving import Apply", { timeout: 25_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().assertCommentPreservingCapability();
});

Then<StoryWorld>("the native XCOM monitor reports the current workspace authority", async function () {
  await this.nativeRefactorKitJavaImportSession().captureXcomAuthority();
});

Then<StoryWorld>("the developer leaves an existing Java editor buffer unsaved", { timeout: 25_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().dirtyExistingJavaBuffer();
});

Then<StoryWorld>("the provider's preview response is held while the review remains responsive", { timeout: 25_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().assertHeldPreview();
});

When<StoryWorld>("the developer cancels that pending preview, checks XCOM Settings and requests native setup preparation while the response is held", { timeout: 25_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().cancelAndReleasePreview();
});

Then<StoryWorld>("the late preview is discarded without blocking the interface", { timeout: 30_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().assertHeldDiscardResponsive();
});

Then<StoryWorld>("XCOM Settings visibly retains a native preparation refusal after history reload", { timeout: 30_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().assertVisibleXcomPrepareRefusal();
});

Then<StoryWorld>("an isolated corrupted XCOM journal remains visible as a history failure across refreshes", { timeout: 45_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().assertCorruptXcomJournalRefused();
});

Then<StoryWorld>("an oversized XCOM journal is refused without modification", { timeout: 30_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().assertOversizedXcomJournalRefused();
});

When<StoryWorld>("the developer requests a new preview from the same directory", { timeout: 25_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().openContextMenuAndChoose("Paste Java Class from Clipboard");
});

Then<StoryWorld>("Apply refuses the unsaved buffer and preserves the preview and disk", { timeout: 25_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().assertDirtyApplyRefused();
});

When<StoryWorld>("the developer restores the existing buffer and requests a fresh preview", { timeout: 30_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().restoreExistingBufferAndPreview();
});

Then<StoryWorld>("the developer reviews and applies the preserved license and documentation", { timeout: 50_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().applyCommentPreservingImport();
});

When<StoryWorld>("the developer attempts Undo while the imported editor buffer has unsaved changes", { timeout: 25_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().attemptDirtyImportUndo();
});

Then<StoryWorld>("Undo is refused and both the unsaved buffer and saved file remain intact", async function () {
  await this.nativeRefactorKitJavaImportSession().assertDirtyImportUndoRefused();
});

When<StoryWorld>("the developer restores the clean buffer and reopens the Undo review", { timeout: 25_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().restoreCleanImportAndReviewUndo();
});

When<StoryWorld>("an external edit changes the imported file before Undo", async function () {
  await this.nativeRefactorKitJavaImportSession().changeImportedFileExternally();
});

Then<StoryWorld>("Undo reports a conflict and preserves the external edit", { timeout: 35_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().assertExternalImportConflict();
});

When<StoryWorld>("the external edit is resolved to the imported version", async function () {
  await this.nativeRefactorKitJavaImportSession().resolveExternalImportConflict();
});

When<StoryWorld>("the developer starts Undo and its completed rollback response is held", { timeout: 35_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().startHeldRollback();
});

When<StoryWorld>("the developer closes the pending Undo review and releases the rollback response", { timeout: 25_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().closeAndReleaseRollback();
});

Then<StoryWorld>("the imported file and its clean editor tab are removed without changing the existing source", async function () {
  await this.nativeRefactorKitJavaImportSession().assertCommentImportUndone();
});

When<StoryWorld>("the developer starts another import and its successful Apply response is held", { timeout: 45_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().startHeldImportApply();
});

When<StoryWorld>("the developer closes the pending review and releases that response", async function () {
  await this.nativeRefactorKitJavaImportSession().closeAndReleaseHeldImport("release");
});

Then<StoryWorld>("the completed import offers Undo without reopening the review or file", { timeout: 25_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().assertLateImportUndoAvailable();
});

When<StoryWorld>("the developer reviews and undoes that completed import", { timeout: 30_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().reviewAndUndoLateImport();
});

When<StoryWorld>("the developer closes the pending review and disconnects that response", async function () {
  await this.nativeRefactorKitJavaImportSession().closeAndReleaseHeldImport("disconnect");
});

Then<StoryWorld>("the unconfirmed import outcome remains visible and the committed file is preserved", { timeout: 30_000 }, async function () {
  await this.nativeRefactorKitJavaImportSession().assertUnconfirmedImport();
});

Then<StoryWorld>(
  "the native bridge can preview and discard the legacy import",
  async function () {
    await this.nativeRefactorKitJavaImportSession().probeRealLegacyNativePreview();
  },
);

Then<StoryWorld>(
  "the production native path applies only the distinct fresh reviewed plan",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertDistinctFreshReviewedPlanApplied();
  },
);

Then<StoryWorld>(
  "the deterministic daemon receives only that exact planId, with no clipboard source, code, patch, target directory, or target package",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertExactApplyPlanIdParams();
  },
);

Then<StoryWorld>(
  "after Apply the deterministic fixture daemon records exactly one target creation and reports it as the primary project file, {string}",
  async function (relativePath: string) {
    assert.equal(relativePath, NATIVE_JAVA_IMPORT_PRIMARY_FILE);
    await this.nativeRefactorKitJavaImportSession().assertSingleReportedTargetCreation(
      relativePath,
    );
  },
);

Then<StoryWorld>(
  "the exact workspace tree gains only that one reported primary project file",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertWorkspaceTreeGainedOnlyReportedTarget();
  },
);

Then<StoryWorld>(
  "the refreshed actual File Explorer shows {string}",
  async function (relativePath: string) {
    await this.nativeRefactorKitJavaImportSession().assertRefreshedFileExplorer(relativePath);
  },
);

Then<StoryWorld>("the selected editor tab is exactly {string}", async function (fileName: string) {
  await this.nativeRefactorKitJavaImportSession().assertSelectedTab(fileName);
});

Then<StoryWorld>("real Monaco shows the exact logical clipboard fixture", async function () {
  await this.nativeRefactorKitJavaImportSession().assertRealMonacoContent();
});

Then<StoryWorld>(
  "the source-free retained daemon transcript proves exact preview, correlated discard, fresh-plan Apply, and the one reported target without containing clipboard source text",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertSourceFreeTranscript();
  },
);

When<StoryWorld>(
  "the native window is closed and scenario cleanup releases the X11 clipboard owner",
  { timeout: 35_000 },
  async function () {
    await this.nativeRefactorKitJavaImportSession().closeWindowAndReleaseClipboard();
  },
);

Then<StoryWorld>(
  "the application, deterministic daemon, and clipboard-owner processes exit cleanly",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertProcessesExited();
  },
);

Then<StoryWorld>(
  "the application, selected daemon, and clipboard-owner processes exit cleanly",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertProcessesExited();
    await this.attachNativeRefactorKitJavaImportEvidence();
  },
);

Then<StoryWorld>(
  "the configured HOME, XDG, workspace, daemon, transcript, and clipboard paths and sandbox-marked process artifacts remain confined to the scenario sandbox",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertConfiguredPathAndProcessConfinement();
    await this.attachNativeRefactorKitJavaImportEvidence();
  },
);

Then<StoryWorld>(
  "the configured paths and sandbox-marked processes remain confined without creating the target file",
  async function () {
    await this.nativeRefactorKitJavaImportSession().assertConfiguredPathAndProcessConfinement(false);
    await this.attachNativeRefactorKitJavaImportEvidence();
  },
);

Then<StoryWorld>("the workspace contains no {string}", async function (relativePath: string) {
  await this.nativeRefactorKitJavaImportSession().assertNoRefactorKitState(relativePath);
});
