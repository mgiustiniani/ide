import { After, Given, Status, Then, When } from "@cucumber/cucumber";
import { matchesNativeArtifactEvidence } from "../support/native-artifact-evidence.js";
import type { StoryWorld } from "../support/world.js";
import { NativeWorkspaceTerminalSession } from "../support/native-workspace-terminal.js";
const sessions = new WeakMap<StoryWorld, NativeWorkspaceTerminalSession>();
function session(world: StoryWorld) {
  const value = sessions.get(world);
  if (!value) throw new Error("Native terminal scenario was not prepared.");
  return value;
}
Given<StoryWorld>(
  "the native workspace terminal has an isolated Java source and two working directories",
  async function () {
    if (
      this.targetProfile.driver !== "tauri-webdriver" ||
      this.targetEvidence?.nativeGui !== true ||
      !matchesNativeArtifactEvidence(this.targetEvidence)
    )
      throw new Error("Terminal acceptance requires a real native GUI.");
    const value = new NativeWorkspaceTerminalSession();
    sessions.set(this, value);
    await value.prepare();
  },
);
const actions: [string, (session: NativeWorkspaceTerminalSession) => Promise<void>][] = [
  ["the production desktop opens its integrated terminal", (s) => s.launch()],
  ["the production desktop opens its terminal before Codex is available", (s) => s.launchWithDeferredCodex()],
  ["the production desktop opens its terminal before Pi is available", (s) => s.launchWithDeferredPi()],
  ["the person starts Codex while the Pi attachment offers recovery", (s) => s.startCodexBeforePiIsAvailable()],
  ["the person makes Pi available and retries its attachment in the Workbench", (s) => s.retryWorkbenchPiAttachment()],
  ["the person trusts the workspace starts Codex from Commands and stops it", (s) => s.startAndStopCodex()],
  ["the person opens the AI Workbench beside the editor and keeps Files and Terminal available", (s) => s.openWorkbenchBesideEditor()],
  ["the person starts, reopens, stops and closes Codex from the AI Workbench after granting workspace trust", (s) => s.startAndStopCodexFromWorkbench()],
  ["the person reads saved Codex messages for the trusted workspace", (s) => s.readSavedCodexHistory()],
  ["the person starts separate Pi and Codex terminals from the Workbench after granting workspace trust", (s) => s.startWorkbenchHarnesses()],
  ["the person starts Codex while keeping a local model configuration open and retries the configured Pi launch after the model returns", (s) => s.startWorkbenchHarnesses(true)],
  ["the person starts a shell and compiles Java through the terminal keyboard", (s) => s.compile()],
  ["the person starts another terminal in a missing directory", (s) => s.failLaunch()],
  ["the person withdraws and restores terminal trust during a pending launch", (s) => s.withdrawTrustDuringLaunch()],
  ["the person hides the terminal, returns and resizes its native window", (s) => s.hideResize()],
  [
    "the person interrupts a Java program that has run for more than ten seconds",
    (s) => s.interrupt(),
  ],
  ["the person uses Commands to create, clear and stop selected terminal sessions", (s) => s.twoSessions()],
  [
    "the person reloads the interface with a running terminal and then closes a fresh active session",
    (s) => s.reloadClose(),
  ],
];
Then<StoryWorld>(
  "native launch cancellation prevents a delayed start and stops only its own session",
  { timeout: 30_000 },
  async function () { await session(this).verifyLaunchRecovery(); },
);
When<StoryWorld>(
  "the person keeps separate Codex drafts and continues a live turn across dock visibility and Pi discovery changes",
  { timeout: 115_000 },
  async function () { await session(this).runCodexConversation("resume"); },
);
When<StoryWorld>(
  "the person creates a read-only Codex conversation, reopens it and continues after stopping a turn",
  { timeout: 115_000 },
  async function () { await session(this).runCodexConversation("start"); },
);
const assertions: [string, (session: NativeWorkspaceTerminalSession) => Promise<void>][] = [
  ["Pi opens for the same workspace and Codex remains available until the IDE closes", (s) => s.verifyRecoveredPiAttachment()],
  ["reopening and stopping Pi leaves Codex and the dedicated Pi agent running", (s) => s.manageWorkbenchPi()],
  ["the Workbench closes both terminal sessions and exits cleanly", (s) => s.closeWorkbenchHarnesses()],
  ["no shell starts before the person trusts workspace shell execution", (s) => s.untrusted()],
  ["the pending launch is retired and the existing shell remains available", (s) => s.trustWithdrawalResult()],
  ["the launch error remains visible while the original terminal produces output and can be dismissed", (s) => s.verifyLaunchError()],
  [
    "the real terminal output and saved files prove Java execution and retained shell state",
    (s) => s.javaResult(),
  ],
  ["the same shell remains attached and its real PTY dimensions change", (s) => s.resized()],
  ["Ctrl+C ends that JVM and the same shell accepts another command", (s) => s.interrupted()],
  [
    "Stop retains the selected shell's final output and terminates only the selected session and its jobs",
    (s) => s.selectedStopped(),
  ],
  [
    "renderer reload revokes the old terminal and normal application close terminates the final owned jobs",
    (s) => s.final(),
  ],
];
for (const [text, run] of actions)
  When<StoryWorld>(text, { timeout: 40_000 }, async function () {
    await run(session(this));
  });
for (const [text, run] of assertions)
  Then<StoryWorld>(text, { timeout: 15_000 }, async function () {
    await run(session(this));
  });
After<StoryWorld>(
  { tags: "@native-workspace-terminal", timeout: 20_000 },
  async function ({ result }) {
    const value = sessions.get(this);
    try {
      if (result?.status === Status.FAILED) await value?.captureFailure(result.message);
      await value?.cleanup();
    } finally {
      sessions.delete(this);
    }
  },
);
