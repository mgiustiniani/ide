import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentConversationHistory, AgentFollowUp, AgentTurnResult, WorkspaceTerminalHarness } from "@ide/contracts";
import type { AgentHarnessLaunchPort, AgentHarnessLaunchSnapshot, WorkspaceTerminalPort } from "@ide/web-core/ports";
import { WorkspaceTerminalController } from "@ide/web-core/terminal/WorkspaceTerminalController";
import { WorkspaceTerminalHarnessLauncher } from "@ide/web-core/terminal/WorkspaceTerminalHarnessLauncher";
import { WorkspaceTerminalHarnessSessions } from "@ide/web-core/terminal/WorkspaceTerminalHarnessSessions";
import { AgentWorkbench } from "./AgentWorkbench";
import { LocalModelPresetStore } from "./localModelPresets";

function setup(harnesses: WorkspaceTerminalHarness[] = [{ id: "codex", label: "Codex" }], localModelProfiles?: LocalModelPresetStore) {
  const port: WorkspaceTerminalPort = {
    capabilities: vi.fn(async (context) => ({
      ...context, available: true, defaultShell: "/bin/bash", harnesses, reason: null,
    })),
    models: vi.fn().mockResolvedValue(["local/qwen"]),
    start: vi.fn(async (request) => ({
      ...request, sessionId: "terminal-1", cursor: 0, state: "running", pid: 42,
      shell: "/tools/codex", cwd: "/workspace", dataBase64: "", firstCursor: 0,
      nextCursor: 0, endCursor: 0, reset: false, exitCode: null, error: null,
    })),
    read: vi.fn(), write: vi.fn(), resize: vi.fn(), stop: vi.fn(), close: vi.fn().mockResolvedValue(undefined),
  };
  const controller = new WorkspaceTerminalController(port);
  controller.setContext({ workspaceId: "one", generation: 1 });
  const openTerminal = vi.fn();
  const isWorkspaceCurrent = vi.fn(() => true);
  const launcher = new WorkspaceTerminalHarnessLauncher(controller);
  const view = render(<AgentWorkbench launcher={launcher} sessions={new WorkspaceTerminalHarnessSessions(controller)} localModelProfiles={localModelProfiles}
    workspaceId="one" generation={1} workspaceAuthorityRevision={1}
    enabled isWorkspaceCurrent={isWorkspaceCurrent} openTerminal={openTerminal}>
    <div>Pi workspace agent</div>
  </AgentWorkbench>);
  return { controller, port, openTerminal, isWorkspaceCurrent, view };
}

function memoryProfiles() {
  let record: string | null = null;
  const write = vi.fn(async (_scope, expected: string | null, value: string) => {
    if (expected !== record) throw new Error("Saved profiles changed.");
    record = value;
  });
  return { write, store: new LocalModelPresetStore({ read: async () => record, write }) };
}

function independentHarness() {
  const original: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
    availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
    harnesses: [{ id: "other", label: "Other agent" }] };
  let current = original;
  let reject!: (reason: Error) => void;
  const listeners = new Set<() => void>();
  const launcher: AgentHarnessLaunchPort = {
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => current,
    start: () => new Promise((_resolve, fail) => { reject = fail; }),
  };
  render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
    isWorkspaceCurrent={() => true} openTerminal={() => undefined}>Agent</AgentWorkbench>);
  return {
    original,
    update: (next: AgentHarnessLaunchSnapshot) => { current = next; listeners.forEach((listener) => listener()); },
    reject: () => reject(new Error("launch failure")),
  };
}

describe("AI Workbench terminal contributions", () => {
  let controller: WorkspaceTerminalController | undefined;
  afterEach(() => { cleanup(); controller?.dispose(); controller = undefined; });

  const localModel = { id: "pi-local-model", label: "Pi with a local model", configuration: "local-model" } as const;

  it("streams a correlated follow-up and waits for the provider's interrupted outcome", async () => {
    const item = setup([{ id: "fixture-agent", label: "Fixture agent", discoveryId: "1",
      conversationHistory: true, conversationFollowUp: true, conversationStart: true }]);
    controller = item.controller;
    const conversation = { id: "01a2a781-e343-7353-ae7d-ca21a30691b6", title: "Saved fixture", updatedAt: 1 };
    const turnId = "01a2a781-e343-7353-ae7d-ca21a30691b7";
    const saved = { kind: "conversation", conversation, partial: false, messages: [] };
    item.port.conversationHistory = vi.fn()
      .mockResolvedValueOnce({ kind: "list", conversations: [conversation], hasMore: false }).mockResolvedValue(saved);
    let active!: AgentFollowUp;
    let finish!: (result: AgentTurnResult) => void;
    item.port.sendConversationTurn = vi.fn((_context, _revision, _harness, _discovery, request) => {
      active = request;
      return new Promise<AgentTurnResult>(resolve => { finish = resolve; });
    });
    await screen.findByRole("button", { name: "Open terminal to trust Fixture agent" });
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("tab", { name: "Conversations" }));
    fireEvent.click(screen.getByRole("button", { name: "Show Fixture agent conversations" }));
    fireEvent.click(await screen.findByRole("button", { name: conversation.title }));
    const message = await screen.findByLabelText<HTMLTextAreaElement>("Follow-up message");
    const send = screen.getByRole<HTMLButtonElement>("button", { name: "Send read-only follow-up" });
    const overBudget = "界".repeat(2731);
    fireEvent.change(message, { target: { value: overBudget } });
    expect(send.disabled).toBe(true);
    fireEvent.click(send);
    expect(message.value).toBe(overBudget);
    expect(message.disabled).toBe(false);
    expect(item.port.sendConversationTurn).not.toHaveBeenCalled();
    const fitsBudget = `${overBudget.slice(1)}ab`;
    fireEvent.change(message, { target: { value: fitsBudget } });
    fireEvent.click(send);
    expect(active.text).toBe(fitsBudget);
    act(() => {
      active.progress({ kind: "accepted", turnId });
      active.progress({ kind: "delta", turnId, text: "Live response" });
    });
    expect(screen.getByText("Live response")).toBeTruthy();
    const actions = ["Back to conversations", "New read-only Fixture agent conversation", "Close history"]
      .map(name => screen.getByRole<HTMLButtonElement>("button", { name }));
    for (const action of actions) {
      expect(action.disabled).toBe(true);
      fireEvent.click(action);
    }
    expect(active.signal.aborted).toBe(false);
    expect(item.port.conversationHistory).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Stop Fixture agent turn" }));
    expect(active.signal.aborted).toBe(true);
    expect(actions.every(action => action.disabled)).toBe(true);
    expect(screen.queryByText("Fixture agent confirmed the turn stopped.")).toBeNull();
    let releaseHistory!: (history: AgentConversationHistory) => void;
    vi.mocked(item.port.conversationHistory!).mockImplementationOnce(() =>
      new Promise(resolve => { releaseHistory = resolve; }));
    await act(async () => finish({ conversationId: conversation.id, outcome: { status: "interrupted", turnId } }));
    expect(actions.every(action => action.disabled)).toBe(true);
    await act(async () => releaseHistory({ ...saved, kind: "conversation" }));
    expect(screen.getByText("Fixture agent confirmed the turn stopped.")).toBeTruthy();
    expect(actions.every(action => !action.disabled)).toBe(true);
    expect(item.port.conversationHistory).toHaveBeenCalledTimes(3);

    vi.mocked(item.port.sendConversationTurn!).mockRejectedValueOnce(new Error("The agent could not confirm the turn."));
    fireEvent.change(message, { target: { value: "Inspect before retrying" } });
    fireEvent.click(send);
    expect((await screen.findByRole("alert")).textContent).toBe("The agent could not confirm the turn.");
    expect(actions.every(action => !action.disabled)).toBe(true);
    expect(message.value).toBe("Inspect before retrying");
    expect(send.disabled).toBe(true);
    vi.mocked(item.port.conversationHistory!).mockResolvedValueOnce({
      kind: "list", conversations: [conversation], hasMore: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Back to conversations" }));
    fireEvent.click(await screen.findByRole("button", { name: conversation.title }));
    expect((await screen.findByLabelText<HTMLTextAreaElement>("Follow-up message")).value).toBe("Inspect before retrying");
    const retry = screen.getByRole<HTMLButtonElement>("button", { name: "Send read-only follow-up" });
    expect(retry.disabled).toBe(true);
    expect(item.port.sendConversationTurn).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Enable retry" }));
    expect(retry.disabled).toBe(false);
    expect(item.port.sendConversationTurn).toHaveBeenCalledTimes(2);
    act(() => item.controller.trust(false));
    expect(screen.queryByLabelText("Follow-up message")).toBeNull();
    act(() => item.controller.trust(true));
    vi.mocked(item.port.conversationHistory!).mockResolvedValueOnce({
      kind: "list", conversations: [conversation], hasMore: false,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Show Fixture agent conversations" }));
    fireEvent.click(await screen.findByRole("button", { name: conversation.title }));
    expect((await screen.findByLabelText<HTMLTextAreaElement>("Follow-up message")).value).toBe("");
    expect(item.port.start).not.toHaveBeenCalled();
  });

  it("starts explicitly and opens the returned saved conversation through the history port", async () => {
    const item = setup([{ id: "fixture-agent", label: "Fixture agent", discoveryId: "1",
      conversationHistory: true, conversationFollowUp: true, conversationStart: true }]);
    controller = item.controller;
    const conversation = { id: "01a2a781-e343-7353-ae7d-ca21a30691b6", title: "First request", updatedAt: 1 };
    const turnId = "01a2a781-e343-7353-ae7d-ca21a30691b7";
    item.port.conversationHistory = vi.fn().mockResolvedValue({
      kind: "conversation", conversation, partial: false, messages: [{ role: "user", text: "First request" }],
    });
    item.port.sendConversationTurn = vi.fn(async (): Promise<AgentTurnResult> => ({
      conversationId: conversation.id, outcome: { status: "completed", turnId, text: "Reply", truncated: false },
    }));
    await screen.findByRole("button", { name: "Open terminal to trust Fixture agent" });
    expect(screen.queryByRole("button", { name: "New read-only Fixture agent conversation" })).toBeNull();
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("tab", { name: "Conversations" }));
    fireEvent.click(screen.getByRole("button", { name: "New read-only Fixture agent conversation" }));
    expect(item.port.sendConversationTurn).not.toHaveBeenCalled();
    expect(item.port.conversationHistory).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("First message"), { target: { value: "First request" } });
    fireEvent.click(screen.getByRole("button", { name: "Send first message" }));
    await screen.findByRole("list", { name: "Saved messages" });
    expect(item.port.sendConversationTurn).toHaveBeenCalledWith(
      expect.anything(), 1, "fixture-agent", "1", expect.objectContaining({ conversationId: null, text: "First request" }),
    );
    expect(item.port.conversationHistory).toHaveBeenCalledWith(expect.anything(), 1, "fixture-agent", "1", conversation.id);
    expect(screen.getByLabelText("Follow-up message")).toBeTruthy();
    expect(await screen.findByText("Fixture agent finished the turn.")).toBeTruthy();
    expect(item.port.start).not.toHaveBeenCalled();
  });

  it("starts a read-only turn for a harness that does not offer saved history", async () => {
    const item = setup([{ id: "fixture-agent", label: "Fixture agent", discoveryId: "1", conversationStart: true }]);
    controller = item.controller;
    const conversationId = "01a2a781-e343-7353-ae7d-ca21a30691b6";
    item.port.sendConversationTurn = vi.fn(async (_context, _revision, _harness, _discovery, request): Promise<AgentTurnResult> => {
      const turnId = "01a2a781-e343-7353-ae7d-ca21a30691b7";
      request.progress({ kind: "accepted", turnId });
      return {
        conversationId,
        outcome: { status: "completed", turnId, text: "First reply", truncated: false },
      };
    });
    await screen.findByRole("button", { name: "Open terminal to trust Fixture agent" });
    const newConversation = "New read-only Fixture agent conversation";
    expect(screen.queryByRole("button", { name: newConversation })).toBeNull();
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("tab", { name: "Conversations" }));
    expect(screen.queryByRole("button", { name: "Show Fixture agent conversations" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: newConversation }));
    fireEvent.change(screen.getByLabelText("First message"), { target: { value: "First request" } });
    fireEvent.click(screen.getByRole("button", { name: "Send first message" }));
    await screen.findByText("First reply");
    expect(item.port.sendConversationTurn).toHaveBeenCalledExactlyOnceWith(
      expect.anything(), 1, "fixture-agent", "1", expect.objectContaining({ conversationId: null, text: "First request" }),
    );
    expect(screen.queryByText("Check conversation history", { exact: false })).toBeNull();
    expect(screen.queryByLabelText("Follow-up message")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send first message" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Close conversation" }));
    fireEvent.click(screen.getByRole("button", { name: newConversation }));
    expect(screen.queryByText("First reply")).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Send first message" }).disabled).toBe(true);
    act(() => item.controller.trust(false));
    expect(screen.queryByRole("button", { name: newConversation })).toBeNull();
  });

  it("retires the composer for a withdrawn start capability, even if discovery restores it", async () => {
    const harness = { id: "fixture-agent", label: "Fixture agent", discoveryId: "1" };
    const item = setup([{ ...harness, conversationStart: true }]);
    controller = item.controller;
    let active!: AgentFollowUp;
    let finish!: (result: AgentTurnResult) => void;
    item.port.sendConversationTurn = vi.fn((_context, _revision, _harness, _discovery, request) => {
      active = request;
      return new Promise<AgentTurnResult>(resolve => { finish = resolve; });
    });
    await screen.findByRole("button", { name: "Open terminal to trust Fixture agent" });
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("tab", { name: "Conversations" }));
    const newConversation = "New read-only Fixture agent conversation";
    fireEvent.click(screen.getByRole("button", { name: newConversation }));
    fireEvent.change(screen.getByLabelText("First message"), { target: { value: "Message before capability withdrawal" } });
    fireEvent.click(screen.getByRole("button", { name: "Send first message" }));
    expect(active.signal.aborted).toBe(false);

    vi.mocked(item.port.capabilities).mockImplementationOnce(async context => ({
      ...context, available: true, defaultShell: "/bin/bash", reason: null,
      harnesses: [harness],
    }));
    await act(async () => {
      await item.controller.refreshHarnesses();
      await item.controller.refreshHarnesses();
    });
    expect(active.signal.aborted).toBe(true);
    await act(async () => finish({ conversationId: null, outcome: { status: "notSent" } }));
    fireEvent.click(screen.getByRole("button", { name: newConversation }));
    expect(screen.getByLabelText<HTMLTextAreaElement>("First message").value).toBe("");
    expect(screen.queryByText("Message kept in the editor.")).toBeNull();
  });

  it("keeps Codex history, a draft and a live turn through unrelated Pi discovery changes", async () => {
    const codex: WorkspaceTerminalHarness = {
      id: "codex", label: "Codex", discoveryId: "2", conversationHistory: true, conversationFollowUp: true,
    };
    const pi = { id: "pi", label: "Pi", discoveryId: "1" };
    const item = setup([pi, codex]);
    controller = item.controller;
    const conversation = { id: "01a2a781-e343-7353-ae7d-ca21a30691b6", title: "Saved fixture", updatedAt: 1 };
    const saved = { kind: "conversation", conversation, partial: false, messages: [] };
    let finishRead!: (value: AgentConversationHistory) => void;
    item.port.conversationHistory = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }))
      .mockResolvedValue(saved);
    let turn!: AgentFollowUp;
    let finishTurn!: (value: AgentTurnResult) => void;
    item.port.sendConversationTurn = vi.fn((_context, _revision, _harness, _discovery, request) => {
      turn = request;
      return new Promise<AgentTurnResult>(resolve => { finishTurn = resolve; });
    });
    async function refresh(harnesses: WorkspaceTerminalHarness[]) {
      vi.mocked(item.port.capabilities).mockImplementationOnce(async context => ({
        ...context, available: true, defaultShell: "/bin/bash", harnesses, reason: null,
      }));
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Refresh agents" })); });
    }

    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("tab", { name: "Conversations" }));
    fireEvent.click(screen.getByRole("button", { name: "Show Codex conversations" }));
    await refresh([codex]);
    await act(async () => finishRead({ kind: "list", conversations: [conversation], hasMore: false }));
    fireEvent.click(await screen.findByRole("button", { name: conversation.title }));

    const draft = await screen.findByLabelText<HTMLTextAreaElement>("Follow-up message");
    fireEvent.change(draft, { target: { value: "Keep my Codex draft" } });
    await refresh([codex, { ...pi, discoveryId: "3" }]);
    expect(screen.getByLabelText("Follow-up message")).toBe(draft);
    expect(draft.value).toBe("Keep my Codex draft");
    fireEvent.click(screen.getByRole("button", { name: "Send read-only follow-up" }));
    const turnId = "01a2a781-e343-7353-ae7d-ca21a30691b7";
    act(() => turn.progress({ kind: "accepted", turnId }));
    await refresh([codex, { ...pi, discoveryId: "4" }]);
    expect(turn.signal.aborted).toBe(false);
    act(() => turn.progress({ kind: "delta", turnId, text: "Current reply" }));
    expect(screen.getByLabelText("Live Codex reply").textContent).toBe("Current reply");
    await act(async () => finishTurn({ conversationId: conversation.id,
      outcome: { status: "completed", turnId, text: "Current reply", truncated: false } }));
    expect(screen.getByText("Codex finished the turn.")).toBeTruthy();
    expect(item.port.conversationHistory).toHaveBeenLastCalledWith(expect.anything(), 1, "codex", "2", conversation.id);
  });

  it.each(["trust withdrawal and restoration", "replacement of the selected executable"] as const)(
    "keeps reads explicit and retires a late conversation reply after %s", async (change) => {
    const codex: WorkspaceTerminalHarness = { id: "codex", label: "Codex", discoveryId: "1", conversationHistory: true };
    const item = setup([codex]);
    controller = item.controller;
    const conversation = { id: "01a2a781-e343-7353-ae7d-ca21a30691b6", title: "Saved fixture", updatedAt: 1 };
    let reply!: (result: AgentConversationHistory) => void;
    item.port.conversationHistory = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }))
      .mockResolvedValueOnce({ kind: "list", conversations: [conversation], hasMore: false })
      .mockResolvedValueOnce({ kind: "conversation", conversation, messages: [{ role: "assistant", text: "Saved answer" }], partial: false });
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    expect(screen.queryByRole("button", { name: "Show Codex conversations" })).toBeNull();
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("tab", { name: "Conversations" }));
    expect(item.port.conversationHistory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Show Codex conversations" }));
    let expectedDiscovery = "1";
    if (change === "trust withdrawal and restoration") {
      act(() => { item.controller.trust(false); item.controller.trust(true); });
    } else {
      expectedDiscovery = "2";
      vi.mocked(item.port.capabilities).mockImplementationOnce(async context => ({
        ...context, available: true, defaultShell: "/bin/bash",
        harnesses: [{ ...codex, discoveryId: expectedDiscovery }], reason: null,
      }));
      await act(async () => item.controller.refreshHarnesses());
    }
    await act(async () => reply({ kind: "list", conversations: [conversation], hasMore: false }));
    expect(screen.queryByText(conversation.title)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show Codex conversations" }));
    fireEvent.click(await screen.findByRole("button", { name: conversation.title }));
    expect(await screen.findByText("Saved answer")).toBeTruthy();
    expect(item.port.conversationHistory).toHaveBeenLastCalledWith(expect.objectContaining({ workspaceId: "one" }),
      1, "codex", expectedDiscovery, conversation.id);
    expect(item.port.start).not.toHaveBeenCalled();
  });

  it("clears saved text when a provider is replaced with the same discovery labels", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "local-agent", label: "Local agent", discoveryId: "1", conversationHistory: true }] };
    const conversation = { id: "01a2a781-e343-7353-ae7d-ca21a30691b6", title: "Saved fixture", updatedAt: 1 };
    const provider = (text: string): AgentHarnessLaunchPort => ({
      subscribe: () => () => undefined, getSnapshot: () => snapshot, start: () => false,
      readConversationHistory: async (_id, _revision, _expected, selected) => selected
        ? { kind: "conversation", conversation, messages: [{ role: "assistant", text }], partial: false }
        : { kind: "list", conversations: [conversation], hasMore: false },
    });
    const workbench = (launcher: AgentHarnessLaunchPort) => <AgentWorkbench launcher={launcher} workspaceId="one"
      generation={1} workspaceAuthorityRevision={1} enabled isWorkspaceCurrent={() => true}
      openTerminal={() => undefined}>Agent</AgentWorkbench>;
    const view = render(workbench(provider("Earlier provider text")));
    fireEvent.click(screen.getByRole("tab", { name: "Conversations" }));
    fireEvent.click(screen.getByRole("button", { name: "Show Local agent conversations" }));
    fireEvent.click(await screen.findByRole("button", { name: conversation.title }));
    expect(await screen.findByText("Earlier provider text")).toBeTruthy();
    view.rerender(workbench(provider("Current provider text")));
    expect(screen.queryByText("Earlier provider text")).toBeNull();
    expect(screen.getByRole("button", { name: "Show Local agent conversations" })).toBeTruthy();
  });

  it("keeps the configured launch available for an explicit retry after the provider refuses it", async () => {
    const item = setup([localModel]); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Pi with a local model" });
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("button", { name: "Configure Pi with a local model" }));
    fireEvent.change(screen.getByLabelText("Local server port"), { target: { value: "9400" } });
    fireEvent.click(screen.getByRole("button", { name: "Discover models" }));
    const launch = await screen.findByRole<HTMLButtonElement>("button", { name: "Start local model terminal" });
    fireEvent.change(screen.getByLabelText("Context tokens"), { target: { value: "16384" } });
    fireEvent.change(screen.getByLabelText("Output tokens"), { target: { value: "480" } });
    let refuse!: (error: Error) => void;
    vi.mocked(item.port.start).mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));

    fireEvent.click(launch);
    expect(screen.getByRole("form", { name: "Local model terminal" })).toBeTruthy();
    expect(launch.matches(":disabled")).toBe(true);
    expect(screen.getByLabelText("Output tokens").matches(":disabled")).toBe(true);
    fireEvent.click(launch);
    expect(item.port.start).toHaveBeenCalledOnce();
    await act(async () => { refuse(new Error("The local server no longer advertises the selected model.")); });

    expect((await screen.findByRole("alert")).textContent).toContain("no longer advertises");
    expect(screen.getByLabelText<HTMLInputElement>("Local server port").value).toBe("9400");
    expect(screen.getByLabelText<HTMLSelectElement>("Model").value).toBe("local/qwen");
    expect(screen.getByLabelText<HTMLInputElement>("Context tokens").value).toBe("16384");
    expect(screen.getByLabelText<HTMLInputElement>("Output tokens").value).toBe("480");
    expect(item.controller.getState().sessions).toHaveLength(0);

    fireEvent.click(launch);
    await waitFor(() => expect(screen.queryByRole("form", { name: "Local model terminal" })).toBeNull());
    expect(item.port.start).toHaveBeenCalledTimes(2);
    expect(item.port.start).toHaveBeenLastCalledWith(expect.objectContaining({
      localModel: { port: 9400, modelId: "local/qwen", contextWindow: 16384, maxTokens: 480 },
    }), expect.any(AbortSignal));
    expect(item.controller.getState().sessions).toHaveLength(1);
  });

  it("keeps a replacement draft when the previous workspace confirms its launch late", async () => {
    let snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [localModel] };
    let confirm!: (started: boolean) => void;
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: () => new Promise((resolve) => { confirm = resolve; }),
      discoverModels: async () => ["local/qwen"],
    };
    const workbench = (workspaceId: string, generation: number) => <AgentWorkbench launcher={launcher}
      workspaceId={workspaceId} generation={generation} enabled isWorkspaceCurrent={() => true}
      openTerminal={() => undefined}>Agent</AgentWorkbench>;
    const view = render(workbench("one", 1));
    fireEvent.click(screen.getByRole("button", { name: "Configure Pi with a local model" }));
    fireEvent.click(screen.getByRole("button", { name: "Discover models" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start local model terminal" }));

    snapshot = { ...snapshot, workspaceId: "two", generation: 2 };
    view.rerender(workbench("two", 2));
    fireEvent.click(screen.getByRole("button", { name: "Configure Pi with a local model" }));
    fireEvent.change(screen.getByLabelText("Local server port"), { target: { value: "9400" } });
    await act(async () => { confirm(true); });
    expect(screen.getByLabelText<HTMLInputElement>("Local server port").value).toBe("9400");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Discover models" }).disabled).toBe(false);
  });

  it("saves a named configuration while requiring fresh discovery when it is recalled", async () => {
    const { store: profiles } = memoryProfiles();
    const item = setup([localModel], profiles); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Pi with a local model" });
    act(() => item.controller.trust(true));
    const open = screen.getByRole("button", { name: "Configure Pi with a local model" });
    fireEvent.click(open);
    fireEvent.change(screen.getByLabelText("Local server port"), { target: { value: "9400" } });
    fireEvent.click(screen.getByRole("button", { name: "Discover models" }));
    fireEvent.change(await screen.findByLabelText("Profile name"), { target: { value: "Development" } });
    fireEvent.change(screen.getByLabelText("Output tokens"), { target: { value: "480" } });
    fireEvent.submit(screen.getByRole("form", { name: "Local model terminal" }));
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await screen.findByRole("button", { name: "Update profile" });
    expect(item.port.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(open);
    const picker = await screen.findByLabelText("Saved profiles");
    picker.focus();
    fireEvent.change(picker, { target: { value: "Development" } });
    expect(document.activeElement).toBe(picker);
    expect(screen.getByLabelText<HTMLInputElement>("Local server port").value).toBe("9400");
    expect(screen.getByLabelText<HTMLInputElement>("Output tokens").value).toBe("480");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Start local model terminal" }).disabled).toBe(true);
    expect(item.port.models).toHaveBeenCalledTimes(1);

    vi.mocked(item.port.models!).mockResolvedValueOnce(["replacement"]);
    fireEvent.click(screen.getByRole("button", { name: "Discover models" }));
    expect(await screen.findByText(/server no longer advertises local\/qwen/u)).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>("Model").value).toBe("");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Start local model terminal" }).disabled).toBe(true);
    expect(item.port.start).not.toHaveBeenCalled();
  });

  it("discards discovery when a saved configuration is replaced in the form", async () => {
    const { store: profiles } = memoryProfiles();
    const scope = { workspaceId: "one", authorityRevision: 1, harnessId: localModel.id };
    await profiles.save(scope, await profiles.read(scope), null, {
      name: "Other",
      profile: { port: 9400, modelId: "local/qwen", contextWindow: 8192, maxTokens: 480 },
    });
    const item = setup([localModel], profiles); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Pi with a local model" });
    act(() => item.controller.trust(true));
    let finish!: (models: string[]) => void;
    vi.mocked(item.port.models!).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Configure Pi with a local model" }));
    fireEvent.click(screen.getByRole("button", { name: "Discover models" }));
    fireEvent.change(await screen.findByLabelText("Saved profiles"), { target: { value: "Other" } });
    await act(async () => finish(["wrong-catalog"]));
    expect(screen.queryByText("wrong-catalog")).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Start local model terminal" }).disabled).toBe(true);
  });

  it("rejects a save captured before workspace retirement", async () => {
    const { store: profiles, write } = memoryProfiles();
    const item = setup([localModel], profiles); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Pi with a local model" });
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("button", { name: "Configure Pi with a local model" }));
    fireEvent.click(screen.getByRole("button", { name: "Discover models" }));
    fireEvent.change(await screen.findByLabelText("Profile name"), { target: { value: "Late profile" } });
    const save = screen.getByRole("button", { name: "Save profile" });
    item.isWorkspaceCurrent.mockReturnValue(false);
    fireEvent.click(save);
    expect(write).not.toHaveBeenCalled();
    expect(item.port.start).not.toHaveBeenCalled();
  });

  it("discovers and starts a separately configured local model only after explicit actions", async () => {
    const item = setup([localModel]); controller = item.controller;
    fireEvent.click(await screen.findByRole("button", { name: "Open terminal to trust Pi with a local model" }));
    expect(item.port.models).not.toHaveBeenCalled();
    expect(item.port.start).not.toHaveBeenCalled();
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("button", { name: "Configure Pi with a local model" }));
    fireEvent.change(screen.getByLabelText("Local server port"), { target: { value: "9400" } });
    fireEvent.click(screen.getByRole("button", { name: "Discover models" }));
    expect(item.port.models).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: "one", generation: 1 }), 9400);
    const launch = await screen.findByRole("button", { name: "Start local model terminal" });
    expect(item.port.start).not.toHaveBeenCalled();
    fireEvent.click(launch);
    await waitFor(() => expect(item.port.start).toHaveBeenCalledWith(expect.objectContaining({
      harness: "pi-local-model",
      localModel: { port: 9400, modelId: "local/qwen", contextWindow: 8192, maxTokens: 512 },
    }), expect.any(AbortSignal)));
    expect(screen.getByText("Pi workspace agent")).toBeTruthy();
  });

  it("retires model discovery when terminal trust is withdrawn and restored", async () => {
    const item = setup([localModel]); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Pi with a local model" });
    let finish!: (models: string[]) => void;
    vi.mocked(item.port.models!).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("button", { name: "Configure Pi with a local model" }));
    fireEvent.click(screen.getByRole("button", { name: "Discover models" }));
    act(() => { item.controller.trust(false); item.controller.trust(true); });
    await act(async () => finish(["local/qwen"]));
    expect(screen.queryByRole("button", { name: "Start local model terminal" })).toBeNull();
    expect(item.port.start).not.toHaveBeenCalled();
  });

  it("keeps a local model draft editable while another harness starts", async () => {
    const { store: profiles } = memoryProfiles();
    const item = setup([localModel, { id: "codex", label: "Codex" }], profiles); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("button", { name: "Configure Pi with a local model" }));
    fireEvent.change(screen.getByLabelText("Local server port"), { target: { value: "9400" } });
    fireEvent.click(screen.getByRole("button", { name: "Discover models" }));
    fireEvent.change(await screen.findByLabelText("Profile name"), { target: { value: "Draft" } });
    fireEvent.change(screen.getByLabelText("Output tokens"), { target: { value: "480" } });
    fireEvent.click(screen.getByRole("button", { name: "Configure Pi with a local model" }));
    const localStart = screen.getByRole<HTMLButtonElement>("button", { name: "Start local model terminal" });
    const originalStart = vi.mocked(item.port.start).getMockImplementation()!;
    let finish!: () => void;
    vi.mocked(item.port.start).mockImplementationOnce(async (request, signal) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return originalStart(request, signal);
    }).mockImplementationOnce(async (request, signal) => ({
      ...await originalStart(request, signal), sessionId: "terminal-2",
    }));

    fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
    expect(screen.getByRole("form", { name: "Local model terminal" })).toBeTruthy();
    expect(localStart.disabled).toBe(true);
    fireEvent.click(localStart);
    expect(item.port.start).toHaveBeenCalledOnce();
    expect(screen.getByLabelText<HTMLInputElement>("Profile name").value).toBe("Draft");
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await screen.findByRole("button", { name: "Update profile" });
    await act(async () => finish());

    expect(screen.getByLabelText<HTMLInputElement>("Local server port").value).toBe("9400");
    expect(screen.getByLabelText<HTMLSelectElement>("Model").value).toBe("local/qwen");
    expect(localStart.disabled).toBe(false);
    fireEvent.click(localStart);
    await waitFor(() => expect(item.port.start).toHaveBeenLastCalledWith(expect.objectContaining({
      harness: localModel.id,
      localModel: { port: 9400, modelId: "local/qwen", contextWindow: 8192, maxTokens: 480 },
    }), expect.any(AbortSignal)));
  });

  it("keeps a model draft through catalog refresh until its selected executable changes", async () => {
    const installed = { ...localModel, discoveryId: "pi-1" };
    const item = setup([installed, { id: "codex", label: "Codex", discoveryId: "codex-1" }]);
    controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("button", { name: "Configure Pi with a local model" }));
    fireEvent.change(screen.getByLabelText("Local server port"), { target: { value: "9400" } });
    const capabilities = item.controller.getState().capabilities!;
    const refresh = () => fireEvent.click(screen.getByRole("button", { name: "Refresh agents" }));
    const refreshed = { ...capabilities, harnesses: [installed, { id: "codex", label: "Codex", discoveryId: "codex-2" }] };
    vi.mocked(item.port.capabilities).mockResolvedValueOnce(refreshed);
    refresh();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Discover models" }).disabled).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>("Local server port").value).toBe("9400");
    await screen.findByRole("button", { name: "Refresh agents" });
    fireEvent.click(screen.getByRole("button", { name: "Discover models" }));
    await screen.findByLabelText("Model");

    vi.mocked(item.port.capabilities).mockResolvedValueOnce({
      ...refreshed, harnesses: [{ ...installed, discoveryId: "pi-2" }, refreshed.harnesses[1]],
    });
    refresh();
    await waitFor(() => expect(screen.queryByRole("form", { name: "Local model terminal" })).toBeNull());
    expect(item.port.start).not.toHaveBeenCalled();
  });

  it("opens the trust control before starting a discovered harness and keeps Pi visible", async () => {
    const item = setup(); controller = item.controller;
    fireEvent.click(await screen.findByRole("button", { name: "Open terminal to trust Codex" }));
    expect(item.openTerminal).toHaveBeenCalledOnce();
    expect(item.port.start).not.toHaveBeenCalled();
    expect(screen.getByText("Pi workspace agent")).toBeTruthy();
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
    await waitFor(() => expect(item.port.start).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: "one", generation: 1, cwd: ".", harness: "codex", trusted: true,
    }), expect.any(AbortSignal)));
    expect(screen.getByText("Pi workspace agent")).toBeTruthy();
  });

  it("keeps the harness and Pi available when another terminal-state observer fails", async () => {
    const item = setup(); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    vi.mocked(item.port.read).mockImplementation(() => new Promise(() => undefined));
    const removeBroken = item.controller.subscribe(() => {
      if (item.controller.getState().pending) throw new Error("private observer details");
    });
    try {
      fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
      await waitFor(() => expect(item.port.start).toHaveBeenCalledOnce());
      expect((await screen.findByRole("alert")).textContent).toContain("A terminal view stopped updating.");
      expect(screen.getByText("Pi workspace agent")).toBeTruthy();
      expect(item.controller.getState().sessions).toHaveLength(1);
      expect(item.port.close).not.toHaveBeenCalled();
    } finally { removeBroken(); }
  });

  it("refuses an action after workspace authority changes, including while opening the terminal", async () => {
    const item = setup(); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    item.isWorkspaceCurrent.mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
    expect(item.openTerminal).not.toHaveBeenCalled();
    item.isWorkspaceCurrent.mockReturnValue(true);
    item.openTerminal.mockImplementation(() => item.isWorkspaceCurrent.mockReturnValue(false));
    fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
    expect(item.openTerminal).toHaveBeenCalledOnce();
    expect(item.port.start).not.toHaveBeenCalled();
  });

  it("reopens the current Codex session through the provider while retaining Pi", async () => {
    const item = setup(); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
    fireEvent.click(screen.getByRole("tab", { name: "Sessions" }));
    const reopen = await screen.findByRole("button", { name: "Open Codex terminal" });
    item.openTerminal.mockClear();
    item.isWorkspaceCurrent.mockReturnValue(false);
    fireEvent.click(reopen);
    expect(item.openTerminal).not.toHaveBeenCalled();
    item.isWorkspaceCurrent.mockReturnValue(true);
    fireEvent.click(reopen);
    expect(item.openTerminal).toHaveBeenCalledOnce();
    expect(item.port.start).toHaveBeenCalledOnce();
    expect(screen.getByText("Pi workspace agent")).toBeTruthy();
  });

  it("uses the provider's session action and leaves failures visible on the affected agent", async () => {
    const item = setup([{ id: "local-agent", label: "Local agent" }]); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Local agent" });
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("button", { name: "Start Local agent" }));
    fireEvent.click(screen.getByRole("tab", { name: "Sessions" }));
    const stop = await screen.findByRole("button", { name: "Stop Local agent terminal" });
    expect(screen.queryByRole("button", { name: "Close Local agent terminal" })).toBeNull();
    item.openTerminal.mockClear();
    item.isWorkspaceCurrent.mockReturnValue(false);
    fireEvent.click(stop);
    expect(item.port.stop).not.toHaveBeenCalled();
    item.isWorkspaceCurrent.mockReturnValue(true);
    vi.mocked(item.port.stop).mockRejectedValueOnce(new Error("Cannot stop this session"));
    fireEvent.click(stop);
    expect((await screen.findByRole("alert")).textContent).toBe("Cannot stop this session");
    const session = item.controller.getState().sessions[0].snapshot;
    vi.mocked(item.port.stop).mockResolvedValueOnce({ ...session, state: "stopped" });
    fireEvent.click(screen.getByRole("button", { name: "Stop Local agent terminal" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close Local agent terminal" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Agent terminal sessions" })).toBeNull());
    expect(item.openTerminal).not.toHaveBeenCalled();
    expect(screen.getByText("Pi workspace agent")).toBeTruthy();
  });

  it("starts an agent when opening the terminal only refreshes its current selection", async () => {
    const item = setup(); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    await act(async () => { await item.controller.startHarness(".", "codex"); });
    expect(item.port.start).toHaveBeenCalledOnce();
    vi.mocked(item.port.read).mockResolvedValue(item.controller.getState().sessions[0].snapshot);
    item.openTerminal.mockImplementation(() => item.controller.select("terminal-1"));
    fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
    await waitFor(() => expect(item.port.start).toHaveBeenCalledTimes(2));
  });

  it("refuses an old launch when trust changes and is restored while opening the terminal", async () => {
    const item = setup(); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    item.openTerminal.mockImplementation(() => {
      item.controller.trust(false);
      item.controller.trust(true);
    });
    fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
    expect(item.port.start).not.toHaveBeenCalled();
  });

  it("reports when no additional harness is discovered", async () => {
    const item = setup([]); controller = item.controller;
    expect(await screen.findByText("No additional terminal agents were found.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Start Codex/ })).toBeNull();
  });

  it("uses an independently discovered harness without a Pi or Codex-specific branch", async () => {
    const item = setup([{ id: "local-agent", label: "Local agent" }]); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Local agent" });
    act(() => item.controller.trust(true));
    fireEvent.click(screen.getByRole("button", { name: "Start Local agent" }));
    await waitFor(() => expect(item.port.start).toHaveBeenCalledWith(expect.objectContaining({
      harness: "local-agent", trusted: true,
    }), expect.any(AbortSignal)));
  });

  it("accepts a separate launch provider without requiring a workspace terminal controller", () => {
    const snapshot: AgentHarnessLaunchSnapshot = Object.freeze({ workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] });
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot, start: vi.fn(() => true),
    };
    const openTerminal = vi.fn();
    render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
      isWorkspaceCurrent={() => true} openTerminal={openTerminal}><div>Existing agent</div></AgentWorkbench>);
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    expect(openTerminal).toHaveBeenCalledOnce();
    expect(launcher.start).toHaveBeenCalledWith("other", snapshot);
    expect(screen.getByText("Existing agent")).toBeTruthy();
  });

  it("keeps an independent provider in its checking state until discovery finishes", () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "checking", authorized: false, busy: false, atCapacity: false, error: null,
      harnesses: [] };
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot, start: vi.fn(),
    };
    render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
      isWorkspaceCurrent={() => true} openTerminal={() => undefined}><div>Existing agent</div></AgentWorkbench>);
    expect(screen.getByText("Terminal agent availability is not ready for this workspace.")).toBeTruthy();
    expect(screen.queryByText("Workspace terminals are unavailable.")).toBeNull();
  });

  it("does not start an agent when its discovered capability changes while opening the terminal", () => {
    const original: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    let current = original;
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => current, start: vi.fn(),
    };
    render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
      isWorkspaceCurrent={() => true} openTerminal={() => { current = { ...original, authorized: false }; }}>
      <div>Existing agent</div>
    </AgentWorkbench>);
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    expect(launcher.start).not.toHaveBeenCalled();
  });

  it("reports a provider failure without carrying it into another workspace", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: vi.fn().mockRejectedValue(new Error("unavailable")),
    };
    const view = render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
      isWorkspaceCurrent={() => true} openTerminal={() => undefined}><div>Existing agent</div></AgentWorkbench>);
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Could not start this agent.");
    view.rerender(<AgentWorkbench launcher={launcher} workspaceId="two" generation={2} enabled
      isWorkspaceCurrent={() => true} openTerminal={() => undefined}><div>Existing agent</div></AgentWorkbench>);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retires a local model form when the native activation changes within the same renderer workspace", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = {
      workspaceId: "one", generation: 1, availability: "available", authorized: true,
      busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "local-agent", label: "Local agent", configuration: "local-model" }],
    };
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: vi.fn(), discoverModels: vi.fn().mockResolvedValue(["fixture-model"]),
    };
    const openTerminal = vi.fn();
    const workbench = (workspaceAuthorityRevision: number) => (
      <AgentWorkbench launcher={launcher} workspaceId="one" generation={1} workspaceAuthorityRevision={workspaceAuthorityRevision}
        enabled isWorkspaceCurrent={() => true} openTerminal={openTerminal}>
        <div>Existing agent</div>
      </AgentWorkbench>
    );
    const view = render(workbench(1));
    fireEvent.click(screen.getByRole("button", { name: "Configure Local agent" }));
    fireEvent.change(screen.getByLabelText("Local server port"), { target: { value: "8512" } });
    fireEvent.click(screen.getByRole("button", { name: "Discover models" }));
    await screen.findByRole("option", { name: "fixture-model" });

    view.rerender(workbench(2));
    expect(screen.queryByRole("form", { name: "Local model terminal" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Configure Local agent" }));
    expect(screen.getByLabelText<HTMLInputElement>("Local server port").value).toBe("8000");
    expect(screen.queryByRole("option", { name: "fixture-model" })).toBeNull();
    expect(launcher.start).not.toHaveBeenCalled();
  });

  it("retires a displayed launch failure when only the native activation changes", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = {
      workspaceId: "one", generation: 1, availability: "available", authorized: true,
      busy: false, atCapacity: false, error: null, harnesses: [{ id: "other", label: "Other agent" }],
    };
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: vi.fn().mockResolvedValue(false),
    };
    const workbench = (workspaceAuthorityRevision: number) => (
      <AgentWorkbench launcher={launcher} workspaceId="one" generation={1} workspaceAuthorityRevision={workspaceAuthorityRevision}
        enabled isWorkspaceCurrent={() => true} openTerminal={() => undefined}>
        <div>Existing agent</div>
      </AgentWorkbench>
    );
    const view = render(workbench(1));
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Could not start this agent.");

    view.rerender(workbench(2));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Existing agent")).toBeTruthy();
  });

  it("ignores a late failure after a newer launch attempt", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    let rejectOld!: (reason: Error) => void;
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: vi.fn().mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject; }))
        .mockResolvedValue(true),
    };
    render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
      isWorkspaceCurrent={() => true} openTerminal={() => undefined}><div>Existing agent</div></AgentWorkbench>);
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    await act(async () => { rejectOld(new Error("old failure")); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps a newer failure when an earlier launch completes", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    let resolveOld!: (started: boolean) => void;
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: vi.fn().mockImplementationOnce(() => new Promise<boolean>((resolve) => { resolveOld = resolve; }))
        .mockRejectedValue(new Error("new failure")),
    };
    render(<AgentWorkbench launcher={launcher} workspaceId="one" generation={1} enabled
      isWorkspaceCurrent={() => true} openTerminal={() => undefined}>Agent</AgentWorkbench>);
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    await act(async () => { resolveOld(true); });
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("does not revive a pending launch failure after the workbench is disabled and enabled", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    let reject!: (reason: Error) => void;
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: () => new Promise((_resolve, fail) => { reject = fail; }),
    };
    const workbench = (enabled: boolean) => <AgentWorkbench launcher={launcher} workspaceId="one" generation={1}
      enabled={enabled} isWorkspaceCurrent={() => true} openTerminal={() => undefined}>Agent</AgentWorkbench>;
    const view = render(workbench(true));
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    view.rerender(workbench(false));
    view.rerender(workbench(true));
    await act(async () => { reject(new Error("obsolete failure")); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignores a pending launch failure after leaving and returning to a workspace", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    let reject!: (reason: Error) => void;
    const launcher: AgentHarnessLaunchPort = {
      subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: () => new Promise((_resolve, fail) => { reject = fail; }),
    };
    const workbench = (workspaceId: string, generation: number) => <AgentWorkbench launcher={launcher}
      workspaceId={workspaceId} generation={generation} enabled isWorkspaceCurrent={() => true}
      openTerminal={() => undefined}>Agent</AgentWorkbench>;
    const view = render(workbench("one", 1));
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    view.rerender(workbench("two", 2));
    view.rerender(workbench("one", 1));
    await act(async () => { reject(new Error("obsolete failure")); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retires an in-flight failure if trust is revoked and restored", async () => {
    const item = independentHarness();
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    act(() => {
      item.update({ ...item.original, authorized: false });
      item.update(item.original);
    });
    await act(async () => { item.reject(); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retires a displayed failure when the discovered agents change and return", async () => {
    const item = independentHarness();
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    await act(async () => { item.reject(); });
    expect(await screen.findByRole("alert")).toBeTruthy();
    act(() => {
      item.update({ ...item.original, harnesses: [{ id: "new", label: "New agent" }] });
      item.update(item.original);
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retires an in-flight failure when provider availability changes and returns", async () => {
    const item = independentHarness();
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    act(() => {
      item.update({ ...item.original, availability: "unavailable" });
      item.update(item.original);
    });
    await act(async () => { item.reject(); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reports a current failure after normal busy state changes", async () => {
    const item = independentHarness();
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    act(() => {
      item.update({ ...item.original, busy: true, error: "Provider is starting" });
      item.update(item.original);
    });
    await act(async () => { item.reject(); });
    expect(screen.getByRole("alert").textContent).toContain("Could not start this agent.");
  });

  it("does not revive an old provider error after switching providers and returning", async () => {
    const snapshot: AgentHarnessLaunchSnapshot = { workspaceId: "one", generation: 1,
      availability: "available", authorized: true, busy: false, atCapacity: false, error: null,
      harnesses: [{ id: "other", label: "Other agent" }] };
    const first: AgentHarnessLaunchPort = { subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: vi.fn().mockRejectedValue(new Error("failure")) };
    const second: AgentHarnessLaunchPort = { subscribe: () => () => undefined, getSnapshot: () => snapshot,
      start: vi.fn() };
    const workbench = (launcher: AgentHarnessLaunchPort) => <AgentWorkbench launcher={launcher} workspaceId="one" generation={1}
      enabled isWorkspaceCurrent={() => true} openTerminal={() => undefined}>Agent</AgentWorkbench>;
    const view = render(workbench(first));
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    view.rerender(workbench(second));
    view.rerender(workbench(first));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start Other agent" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("explains why another harness cannot start when the terminal limit is reached", async () => {
    const item = setup(); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    const start = vi.mocked(item.port.start).getMockImplementation()!;
    let sequence = 0;
    vi.mocked(item.port.start).mockImplementation(async (request) => ({
      ...await start(request), sessionId: `terminal-${++sequence}`,
    }));
    await act(async () => {
      for (let index = 0; index < 8; index += 1) await item.controller.startHarness(".", "codex");
    });
    expect(screen.getByText("Close a terminal before starting another agent.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Start Codex" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps the recovery reason visible when an ambiguous terminal provider is unavailable", async () => {
    const item = setup(); controller = item.controller;
    await screen.findByRole("button", { name: "Open terminal to trust Codex" });
    act(() => item.controller.trust(true));
    await act(async () => {
      await item.controller.startHarness(".", "codex");
      await item.controller.startHarness(".", "codex");
    });
    expect(screen.getByRole("alert").textContent).toMatch(/existing session/i);
    act(() => item.controller.dismissError());
    expect(screen.getByText("Reopen the workspace to restore terminal launch.")).toBeTruthy();
    expect(screen.getByText("Pi workspace agent")).toBeTruthy();
    expect(item.controller.getState().sessions).toHaveLength(1);
  });
});
