import assert from "node:assert/strict";
import { followUpPrompts, followUpReplies, foreignPrompt, historyPrompt, newConversationPrompt, openCodexFollowUpPeer } from "./native-codex-history.js";
import type { NativeDesktopApplication } from "./native-desktop-application.js";

export async function replayCodexFollowUps(app: NativeDesktopApplication, peer: Awaited<ReturnType<typeof openCodexFollowUpPeer>>,
  mode: "start" | "resume", setPiAvailable?: (available: boolean) => Promise<void>) {
  const browser = app.browser();
  await browser.$('button[aria-label="Agent"]').click();
  const workbench = browser.$('[aria-label="AI Workbench"]');
  const terminal = browser.$('[aria-label="Workspace terminal"]');
  const trust = workbench.$("button=Open terminal to trust Codex");
  await trust.waitForDisplayed({ timeout: 10_000 });
  const start = workbench.$("button=New read-only Codex conversation");
  assert.equal(await start.isExisting(), false);
  await trust.click();
  await terminal.$('input[type="checkbox"]').click();
  const history = workbench.$('[aria-label="Codex conversation history"]');
  const show = workbench.$("button=Show Codex conversations");
  await show.waitForDisplayed({ timeout: 5_000 });
  const firstPrompt = mode === "start" ? newConversationPrompt : followUpPrompts[0];
  if (mode === "start") {
    await start.click();
  } else {
    await show.click();
    const conversation = history.$(`button=${historyPrompt}`);
    await conversation.waitForDisplayed({ timeout: 12_000 });
    await conversation.click();
  }

  const composer = history.$('[aria-label="Codex follow-up"]');
  const firstComposer = mode === "start" ? history.$('[aria-label="New Codex conversation"]') : composer;
  const firstAction = mode === "start" ? "Send first message" : "Send read-only follow-up";
  const toggleAgent = async (open: boolean) => {
    await browser.$('button[aria-label="Agent"]').click();
    await workbench.waitForDisplayed({ reverse: !open, timeout: 5_000 });
  };
  if (mode === "resume") {
    const unsentFollowUp = "A private follow-up draft";
    const unsentFirstMessage = "A separate first-message draft";
    await composer.$("textarea").setValue(unsentFollowUp);
    await history.$("button=Back to conversations").click();
    await history.$(`button=${historyPrompt}`).waitForDisplayed({ timeout: 12_000 });
    await start.click();
    const newComposer = history.$('[aria-label="New Codex conversation"]');
    assert.equal(await newComposer.$("textarea").getValue(), "");
    await newComposer.$("textarea").setValue(unsentFirstMessage);
    await history.$("button=Close history").click();
    await start.click();
    assert.equal(await newComposer.$("textarea").getValue(), unsentFirstMessage);
    await toggleAgent(false);
    await toggleAgent(true);
    assert.equal(await newComposer.$("textarea").getValue(), unsentFirstMessage);
    await newComposer.$("button=Discard draft").click();
    assert.equal(await newComposer.$("textarea").getValue(), "");
    await show.click();
    const initialConversation = history.$(`button=${historyPrompt}`);
    await initialConversation.waitForDisplayed({ timeout: 12_000 });
    await initialConversation.click();
    await composer.$("textarea").waitForDisplayed({ timeout: 12_000 });
    assert.equal(await composer.$("textarea").getValue(), unsentFollowUp);
    assert.equal(peer.observations.length, 0);
  }
  const refreshPi = async (available: boolean) => {
    if (!setPiAvailable) return;
    const pi = workbench.$("button=Start Pi");
    assert.equal(await pi.isExisting(), !available);
    await setPiAvailable(available);
    await workbench.$("button=Refresh agents").click();
    await pi.waitForExist({ reverse: !available, timeout: 10_000 });
  };
  const send = async (prompt: string, panel = composer, button = "Send read-only follow-up", beforeSend?: () => Promise<void>) => {
    const textarea = panel.$("textarea");
    await textarea.waitForEnabled({ timeout: 20_000 });
    await textarea.setValue(prompt);
    await beforeSend?.();
    assert.equal(await textarea.getValue(), prompt);
    if (button === "Send first message") assert.equal(peer.observations.length, 0);
    await panel.$(`button=${button}`).click();
  };
  const liveReply = async (text: string, panel = composer) => {
    await browser.waitUntil(async () => await panel.$('[aria-label="Live Codex reply"]').getText() === text, {
      timeout: 35_000, timeoutMsg: `Codex did not display the streamed text: ${text}`,
    });
  };
  const savedReply = async (text: string) => {
    await history.$(`[aria-label="Saved messages"]`).$(`p=${text}`).waitForDisplayed({ timeout: 20_000 });
  };

  async function checkTurnNavigation(panel: typeof composer, listing: string, canStart: boolean) {
    const close = history.$("button=Close history");
    if (await close.isEnabled()) {
      const observed = peer.observations.at(-1);
      assert.ok(observed);
      await close.click();
      await browser.waitUntil(() => observed.disconnected, { timeout: 10_000 });
      assert.fail("Closing history interrupted the active Codex turn without using Stop");
    }
    const actions = [listing, "Close history", ...(canStart ? ["New read-only Codex conversation"] : [])];
    for (const action of actions) {
      assert.equal(await history.$(`button=${action}`).isEnabled(), false, `${action} is available during a Codex turn`);
    }
    assert.equal(await panel.$("button=Stop Codex turn").isEnabled(), true);
  }

  const overBudget = "界".repeat(2731);
  const input = firstComposer.$("textarea");
  await input.waitForDisplayed();
  await browser.execute((textarea, value) => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    if (!setValue) throw new Error("Missing textarea value setter");
    setValue.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }, await input.getElement(), overBudget);
  assert.equal(await input.getValue(), overBudget);
  assert.equal(await input.isEnabled(), true);
  assert.equal(await firstComposer.$(`button=${firstAction}`).isEnabled(), false);
  assert.equal(await firstComposer.$("p=Enter a message of up to 8 KiB.").isDisplayed(), true);
  assert.equal(peer.observations.length, 0);

  await send(firstPrompt, firstComposer, firstAction, () => refreshPi(true));
  await liveReply(followUpReplies[0], firstComposer);
  await checkTurnNavigation(firstComposer, mode === "start" ? "Show Codex conversations" : "Back to conversations", mode !== "start");
  assert.equal(peer.observations.length, 1);
  await refreshPi(false);
  assert.equal(peer.observations[0].disconnected, false);
  if (setPiAvailable) {
    assert.equal(await firstComposer.$('[aria-label="Live Codex reply"]').getText(), followUpReplies[0]);
  }
  if (mode === "resume") {
    await toggleAgent(false);
    assert.equal(peer.observations[0].disconnected, false);
    await toggleAgent(true);
    await liveReply(followUpReplies[0], firstComposer);
    assert.equal(peer.observations.length, 1);
  }
  peer.observations[0].finish();
  await savedReply(followUpReplies[0]);
  assert.equal(await composer.$("textarea").getValue(), "");
  if (mode === "start") {
    await composer.$("p=Codex finished the turn.").waitForDisplayed({ timeout: 5_000 });
    await history.$("button=Back to conversations").click();
    const created = history.$(`button=${newConversationPrompt}`);
    await created.waitForDisplayed({ timeout: 12_000 });
    assert.equal(await history.$(`button=${historyPrompt}`).isDisplayed(), true);
    assert.equal(await history.$(`button=${foreignPrompt}`).isExisting(), false);
    await created.click();
    await savedReply(followUpReplies[0]);
    assert.equal(peer.observations[0].input.includes(historyPrompt), false);
    assert.equal(peer.observations[0].input.includes(foreignPrompt), false);
  }

  await send(followUpPrompts[1]);
  await liveReply(followUpReplies[1]);
  await checkTurnNavigation(composer, "Back to conversations", true);
  await composer.$("button=Stop Codex turn").click();
  await composer.$("p=Codex confirmed the turn stopped.").waitForDisplayed({ timeout: 20_000 });
  assert.equal(await history.$("button=Back to conversations").isEnabled(), true);
  assert.equal(await history.$("button=Close history").isEnabled(), true);
  assert.equal(peer.observations.length, 2);
  await browser.waitUntil(() => peer.observations[1].disconnected, { timeout: 5_000 });

  await send(followUpPrompts[2]);
  await savedReply(followUpReplies[2]);
  assert.equal(peer.observations.length, 3);
  peer.observations.forEach((request, index) => {
    assert.ok(request.input.includes(index === 0 ? firstPrompt : followUpPrompts[index]));
    assert.ok(request.tools.every(name => !/shell|apply_patch|unified_exec/i.test(name)), request.tools.join(", "));
  });
  assert.ok(peer.observations[2].input.includes(firstPrompt));
  assert.equal((await terminal.$$('[role="tab"]').getElements()).length, 0);
}
