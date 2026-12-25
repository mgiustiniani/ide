import type {
  AgentFollowUp,
  AgentTurnResult,
  LocalModelProfile,
  RawTerminalFeed,
  RawTerminalFeedEvent,
  WorkspaceTerminalCapabilities,
  WorkspaceTerminalContext,
  WorkspaceTerminalSession,
  WorkspaceTerminalSnapshot,
  WorkspaceTerminalStart,
} from "@ide/contracts";
import { TERMINAL_INPUT_QUEUE_BYTES, WORKSPACE_TERMINAL_SESSION_LIMIT } from "@ide/contracts";
import type { WorkspaceTerminalPort } from "../ports/workspace-terminal-port";
import { BoundedByteBuffer } from "./BoundedByteBuffer";
const RETAINED_BYTES = 1024 * 1024;
const READ_BYTES = 64 * 1024;
const DISPLAY_ERROR = "A terminal display stopped receiving output. Reopen the terminal to restore it.";
const STATE_VIEW_ERROR = "A terminal view stopped updating. Reopen it to try again.";
function encode(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}
function decode(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}
function requireSession(expected: WorkspaceTerminalSession, actual: Pick<WorkspaceTerminalSession,
  "workspaceId" | "generation" | "clientId" | "sessionId">) {
  if (!actual || actual.workspaceId !== expected.workspaceId || actual.generation !== expected.generation ||
      actual.clientId !== expected.clientId || actual.sessionId !== expected.sessionId)
    throw new Error("The terminal provider returned a stale session response.");
}
function requireAgentIdentity(record: WorkspaceTerminalSnapshot, next: WorkspaceTerminalSnapshot) {
  if (next.harness !== record.harness)
    throw new Error("The terminal provider changed the session's agent identity.");
}
function outputBytes(snapshot: WorkspaceTerminalSnapshot): Uint8Array {
  const { firstCursor, nextCursor, endCursor, dataBase64, reset } = snapshot;
  if (![firstCursor, nextCursor, endCursor].every(value => Number.isSafeInteger(value) && value >= 0) ||
      firstCursor > nextCursor || nextCursor > endCursor || typeof reset !== "boolean" ||
      typeof dataBase64 !== "string" || dataBase64.length > Math.ceil(READ_BYTES / 3) * 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(dataBase64))
    throw new Error("Invalid terminal output range.");
  const bytes = decode(dataBase64);
  if (bytes.length > READ_BYTES || nextCursor - firstCursor !== bytes.length)
    throw new Error("Invalid terminal output range.");
  return bytes;
}
class Feed implements RawTerminalFeed {
  private readonly bytes = new BoundedByteBuffer(RETAINED_BYTES);
  private listeners = new Set<(event: RawTerminalFeedEvent) => void>();
  subscribe(listener: (event: RawTerminalFeedEvent) => void) {
    this.listeners.add(listener);
    try {
      listener({ kind: "reset", data: this.bytes.snapshot() });
    } catch (error) {
      this.listeners.delete(listener);
      throw error;
    }
    return () => {
      this.listeners.delete(listener);
    };
  }
  clear() {
    this.bytes.clear();
    return this.send({ kind: "reset", data: new Uint8Array() });
  }
  append(data: Uint8Array, reset: boolean) {
    const resetFailed = reset && this.clear();
    if (!data.length) return resetFailed;
    this.bytes.append(data);
    return this.send({ kind: "data", data }) || resetFailed;
  }
  private send(event: RawTerminalFeedEvent) {
    let failed = false;
    for (const listener of this.listeners) {
      try { listener(event); }
      catch { this.listeners.delete(listener); failed = true; }
    }
    return failed;
  }
}
interface RecordState {
  snapshot: WorkspaceTerminalSnapshot;
  feed: Feed;
  cursor: number;
  revision: number;
  reading: { revision: number; cursor: number } | null;
  readError: string | null;
  actionError: string | null;
  queue: Uint8Array[];
  queued: number;
  writing: boolean;
  resizing: boolean;
  desiredSize: { cols: number; rows: number } | null;
  busy: boolean;
}
export interface WorkspaceTerminalView {
  capabilities: WorkspaceTerminalCapabilities | null;
  refreshingHarnesses?: boolean;
  trusted: boolean;
  pending: boolean;
  error: string | null;
  sessions: readonly {
    snapshot: WorkspaceTerminalSnapshot;
    feed: RawTerminalFeed;
    busy: boolean;
    readError: string | null;
    actionError: string | null;
  }[];
  activeSessionId: string | null;
}
/** Owns renderer transport only. Native code owns PTYs and process cleanup. */
export class WorkspaceTerminalController {
  private context: WorkspaceTerminalContext | null = null;
  private epoch = 0;
  private harnessLaunchRevision = 0;
  private readonly clientId = crypto.randomUUID();
  private records = new Map<string, RecordState>();
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private launchAbort: AbortController | null = null;
  private view: WorkspaceTerminalView = {
    capabilities: null,
    refreshingHarnesses: false,
    trusted: false,
    pending: false,
    error: null,
    sessions: [],
    activeSessionId: null,
  };
  constructor(private readonly port: WorkspaceTerminalPort) {}
  getState = () => this.view;
  getHarnessLaunchRevision = () => this.harnessLaunchRevision;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<WorkspaceTerminalView> = {}) {
    const previous = this.view;
    const next = {
      ...this.view,
      ...patch,
      sessions: [...this.records.values()].map(({ snapshot, feed, busy, readError, actionError }) => ({
        snapshot,
        feed,
        busy,
        readError,
        actionError,
      })),
    };
    if (previous.capabilities !== next.capabilities || previous.trusted !== next.trusted ||
        previous.pending !== next.pending || previous.error !== next.error ||
        previous.refreshingHarnesses !== next.refreshingHarnesses ||
        (previous.sessions.length >= WORKSPACE_TERMINAL_SESSION_LIMIT) !==
          (next.sessions.length >= WORKSPACE_TERMINAL_SESSION_LIMIT))
      this.harnessLaunchRevision++;
    this.view = next;
    const failed = this.notifyListeners();
    if (failed && this.view === next && !next.error) {
      this.view = { ...next, error: STATE_VIEW_ERROR };
      this.harnessLaunchRevision++;
      this.notifyListeners();
    }
  }
  private notifyListeners(): boolean {
    let failed = false;
    for (const listener of [...this.listeners]) {
      if (!this.listeners.has(listener)) continue;
      try { listener(); }
      catch { this.listeners.delete(listener); failed = true; }
    }
    return failed;
  }
  private current(epoch: number) {
    return this.epoch === epoch && this.context !== null;
  }
  private request(record: RecordState): WorkspaceTerminalSession {
    return {
      workspaceId: record.snapshot.workspaceId,
      generation: record.snapshot.generation,
      clientId: record.snapshot.clientId,
      sessionId: record.snapshot.sessionId,
      cursor: record.cursor,
    };
  }
  setContext(input: Omit<WorkspaceTerminalContext, "clientId"> | null) {
    const context = input ? { ...input, clientId: this.clientId } : null;
    if (
      this.context?.workspaceId === context?.workspaceId &&
      this.context?.generation === context?.generation
    )
      return;
    const previous = [...this.records.values()];
    this.launchAbort?.abort();
    this.context = context;
    this.harnessLaunchRevision++;
    const epoch = ++this.epoch;
    clearTimeout(this.timer);
    this.records.clear();
    this.publish({
      capabilities: null,
      refreshingHarnesses: false,
      trusted: false,
      pending: !!context,
      error: null,
      activeSessionId: null,
    });
    // Workspace switch and native exit also revoke process authority. These are best-effort
    // renderer detach requests; an old context may already have been revoked natively.
    for (const record of previous)
      void this.port.close(this.request(record)).catch(() => undefined);
    if (!context) return;
    void this.initializeContext(context, epoch);
  }
  private async initializeContext(context: WorkspaceTerminalContext, epoch: number) {
    try {
      if (this.port.reattach) {
        try {
          const restored = await this.port.reattach(context);
          if (!this.current(epoch)) return;
          for (const snapshot of restored) {
            if (
              snapshot.workspaceId !== context.workspaceId ||
              snapshot.generation !== context.generation ||
              snapshot.clientId !== context.clientId ||
              this.records.has(snapshot.sessionId) ||
              this.records.size >= WORKSPACE_TERMINAL_SESSION_LIMIT
            )
              continue;
            const record = this.createRecord(snapshot, snapshot.harness);
            this.records.set(snapshot.sessionId, record);
          }
          if (this.records.size > 0) {
            this.publish({
              activeSessionId: this.records.keys().next().value ?? null,
            });
            this.schedule();
          }
        } catch {
          // If reattach is unavailable, proceed with fresh capabilities claim.
        }
      }
      const capabilities = await this.readCapabilities(context);
      if (!this.current(epoch)) return;
      this.publish({ capabilities, pending: false, error: null });
    } catch (error: unknown) {
      if (this.current(epoch))
        this.publish({
          pending: false,
          capabilities: {
            ...context,
            available: false,
            defaultShell: null,
            reason: message(error),
          },
          error: null,
        });
    }
  }
  private async readCapabilities(context: WorkspaceTerminalContext, mode?: "refresh") {
    const capabilities = await (mode ? this.port.capabilities(context, mode) : this.port.capabilities(context));
    if (!capabilities || capabilities.workspaceId !== context.workspaceId ||
        capabilities.generation !== context.generation || capabilities.clientId !== context.clientId) {
      throw new Error("The terminal provider returned stale capabilities.");
    }
    return capabilities;
  }
  async refreshHarnesses() {
    const { context, epoch } = this;
    if (!context || !this.view.capabilities?.available || this.view.pending || this.view.refreshingHarnesses) return;
    this.publish({ refreshingHarnesses: true, error: null });
    try {
      if (!this.current(epoch)) return;
      const capabilities = await this.readCapabilities(context, "refresh");
      if (this.current(epoch)) this.publish({ capabilities, refreshingHarnesses: false });
    } catch (error) {
      if (this.current(epoch)) this.publish({ refreshingHarnesses: false, error: message(error) });
    }
  }
  trust(trusted: boolean) {
    if (!trusted && this.view.trusted) this.launchAbort?.abort();
    this.publish({ trusted });
  }
  select(id: string) {
    if (this.records.has(id)) this.publish({ activeSessionId: id });
  }
  dismissError() {
    if (this.view.error) this.publish({ error: null });
  }
  clear() {
    const record = this.active();
    if (record?.feed.clear()) this.publish({ error: DISPLAY_ERROR });
  }
  private active() {
    return this.view.activeSessionId ? this.records.get(this.view.activeSessionId) : undefined;
  }
  async start(cwd: string, shell?: string) {
    await this.startProcess(cwd, { shell });
  }
  startHarness(cwd: string, harness: string, localModel?: LocalModelProfile) {
    const candidate = this.view.capabilities?.harnesses?.find(item => item.id === harness);
    if (!candidate || (candidate.configuration === "local-model") !== Boolean(localModel)) return false;
    const discoveryId = candidate.discoveryId;
    return this.startProcess(cwd, {
      harness,
      ...(discoveryId ? { harnessDiscoveryId: discoveryId } : {}),
      ...(localModel ? { localModel } : {}),
    });
  }
  async discoverModels(port: number): Promise<readonly string[]> {
    const { context, epoch } = this;
    const revision = this.harnessLaunchRevision;
    if (!context || !this.view.trusted || !this.port.models)
      throw new Error("Trust the current workspace before discovering local models.");
    const models = await this.port.models(context, port);
    if (!this.current(epoch) || revision !== this.harnessLaunchRevision || !this.view.trusted)
      throw new Error("The workspace changed during model discovery.");
    return models;
  }
  async readConversationHistory(harness: string, authorityRevision: number, conversationId?: string) {
    if (!this.port.conversationHistory)
      throw new Error("Conversation history is unavailable for the selected agent.");
    const selection = this.watchConversation(harness, "conversationHistory");
    if (!selection) throw new Error("Conversation history is unavailable for the selected agent.");
    try {
      const history = await this.port.conversationHistory(selection.context, authorityRevision, harness, selection.discoveryId, conversationId);
      if (!selection.isCurrent()) throw new Error("The workspace or agent changed while reading conversation history.");
      return history;
    } finally {
      selection.unsubscribe();
    }
  }
  async sendConversationTurn(harness: string, authorityRevision: number, followUp: AgentFollowUp): Promise<AgentTurnResult> {
    if (!this.port.sendConversationTurn)
      throw new Error("This conversation action is unavailable for the selected agent.");
    const operation = followUp.conversationId === null ? "conversationStart" : "conversationFollowUp";
    const lifetime = new AbortController();
    const stop = () => lifetime.abort();
    const selection = this.watchConversation(harness, operation, stop);
    if (!selection) throw new Error("This conversation action is unavailable for the selected agent.");
    try {
      if (followUp.signal.aborted) return { conversationId: followUp.conversationId, outcome: { status: "notSent" } };
      followUp.signal.addEventListener("abort", stop);
      const outcome = await this.port.sendConversationTurn(selection.context, authorityRevision, harness, selection.discoveryId, {
        ...followUp, signal: lifetime.signal,
        progress: event => { if (!lifetime.signal.aborted && selection.isCurrent()) followUp.progress(event); },
      });
      if (!selection.isCurrent()) throw new Error("The workspace or agent changed during the turn.");
      return outcome;
    } finally {
      selection.unsubscribe();
      followUp.signal.removeEventListener("abort", stop);
    }
  }
  private watchConversation(harness: string, operation: "conversationHistory" | "conversationStart" | "conversationFollowUp", retire?: () => void) {
    const { context, epoch } = this;
    const discovery = () => this.view.trusted && this.view.capabilities?.available
      ? this.view.capabilities.harnesses?.find(item => item.id === harness && item[operation])?.discoveryId
      : undefined;
    const discoveryId = discovery();
    if (!context || !discoveryId) return;
    let retired = false;
    const isCurrent = () => !retired && this.current(epoch) && discovery() === discoveryId;
    const unsubscribe = this.subscribe(() => {
      if (retired || isCurrent()) return;
      retired = true;
      retire?.();
    });
    return { context, discoveryId, isCurrent, unsubscribe };
  }
  private retireLaunchProvider(epoch: number, error: string) {
    if (!this.current(epoch)) return;
    const capabilities = this.view.capabilities;
    this.publish({
      pending: false,
      error,
      ...(capabilities ? {
        capabilities: {
          ...capabilities,
          available: false,
          reason: "Reopen the workspace to restore terminal launch.",
        },
      } : {}),
    });
  }
  private launchSession(snapshot: WorkspaceTerminalSnapshot, context: WorkspaceTerminalContext, epoch: number) {
    if (!snapshot || typeof snapshot.sessionId !== "string" || !snapshot.sessionId ||
        snapshot.workspaceId !== context.workspaceId || snapshot.generation !== context.generation ||
        snapshot.clientId !== context.clientId) {
      this.retireLaunchProvider(epoch, "The terminal provider returned an unverified session. Reopen the workspace before starting another terminal.");
      return null;
    }
    if (this.current(epoch) && this.records.has(snapshot.sessionId)) {
      this.retireLaunchProvider(epoch, "The terminal provider returned an existing session. Reopen the workspace before starting another terminal.");
      return null;
    }
    return { ...context, sessionId: snapshot.sessionId, cursor: 0 };
  }
  private async closeUnadopted(session: WorkspaceTerminalSession, epoch: number, failure: string) {
    try {
      await this.port.close(session);
      return true;
    } catch (error) {
      this.retireLaunchProvider(epoch, `${failure} ${message(error)}`);
      return false;
    }
  }
  private createRecord(snapshot: WorkspaceTerminalSnapshot, harness: string | undefined) {
    if (snapshot.harness !== harness) throw new Error("Unexpected terminal program.");
    const record: RecordState = {
      snapshot,
      feed: new Feed(),
      cursor: 0,
      revision: 0,
      reading: null,
      readError: null,
      actionError: null,
      queue: [],
      queued: 0,
      writing: false,
      resizing: false,
      desiredSize: null,
      busy: false,
    };
    this.accept(record, snapshot);
    return record;
  }
  private async startProcess(cwd: string, program: Pick<WorkspaceTerminalStart, "shell" | "harness" | "harnessDiscoveryId" | "localModel">) {
    const context = this.context;
    const epoch = this.epoch;
    if (this.view.refreshingHarnesses) return false;
    if (!context || this.view.pending || !this.view.capabilities?.available || !this.view.trusted) {
      this.publish({
        error: this.view.capabilities?.available === false && this.view.capabilities.reason
          ? this.view.capabilities.reason
          : "Trust the workspace and wait for the terminal provider before starting a terminal process.",
      });
      return false;
    }
    if (this.records.size >= WORKSPACE_TERMINAL_SESSION_LIMIT) {
      this.publish({ error: "Close a terminal before starting another." });
      return false;
    }
    const abort = new AbortController();
    this.launchAbort = abort;
    let unadopted: WorkspaceTerminalSession | null = null;
    this.publish({ pending: true, error: null });
    try {
      if (abort.signal.aborted || !this.current(epoch)) {
        if (this.current(epoch)) this.publish({ pending: false });
        return false;
      }
      const snapshot = await this.port.start({
        ...context,
        trusted: true,
        cwd,
        ...program,
        cols: 80,
        rows: 24,
      }, abort.signal);
      unadopted = this.launchSession(snapshot, context, epoch);
      if (!unadopted) return false;
      if (abort.signal.aborted && this.current(epoch)) {
        const session = unadopted;
        unadopted = null;
        if (!await this.closeUnadopted(session, epoch, "The canceled terminal could not be closed:")) return false;
        if (this.current(epoch)) this.publish({ pending: false, error: null });
        return false;
      }
      if (!this.current(epoch)) {
        const session = unadopted;
        unadopted = null;
        void this.port.close(session).catch(() => undefined);
        return false;
      }
      const record = this.createRecord(snapshot, program.harness);
      this.records.set(snapshot.sessionId, record);
      unadopted = null;
      this.publish({ pending: false, activeSessionId: snapshot.sessionId });
      this.schedule();
      return this.current(epoch) && this.records.get(snapshot.sessionId) === record;
    } catch (error) {
      if (unadopted) {
        if (!await this.closeUnadopted(unadopted, epoch, `${message(error)} The new terminal could not be closed:`)) return false;
      }
      if (this.current(epoch)) this.publish({ pending: false,
        error: abort.signal.aborted && isAbortError(error) ? null : message(error) });
      return false;
    } finally {
      if (this.launchAbort === abort) this.launchAbort = null;
    }
  }
  private accept(record: RecordState, snapshot: WorkspaceTerminalSnapshot) {
    requireAgentIdentity(record.snapshot, snapshot);
    if (
      (!snapshot.reset && snapshot.firstCursor !== record.cursor) ||
      (snapshot.reset && snapshot.firstCursor < record.cursor) ||
      snapshot.nextCursor < record.cursor
    )
      throw new Error("Terminal output arrived out of order.");
    const displayFailed = record.feed.append(outputBytes(snapshot), snapshot.reset);
    record.cursor = snapshot.nextCursor;
    record.snapshot = snapshot;
    return displayFailed;
  }
  private schedule() {
    clearTimeout(this.timer);
    if (this.records.size)
      this.timer = setTimeout(() => {
        void this.poll();
      }, 100);
  }
  private poll() {
    const epoch = this.epoch;
    for (const record of [...this.records.values()]) {
      if (!this.current(epoch)) break;
      if (
        record.busy ||
        record.reading?.revision === record.revision ||
        (record.snapshot.state !== "running" && record.cursor >= record.snapshot.endCursor)
      ) continue;
      const read = { revision: record.revision, cursor: record.cursor };
      record.reading = read;
      void this.read(record, read, epoch);
    }
    if (this.current(epoch)) this.schedule();
  }
  private async read(record: RecordState, read: NonNullable<RecordState["reading"]>, epoch: number) {
    const sessionId = record.snapshot.sessionId;
    try {
      const request = this.request(record);
      const snapshot = await this.port.read(request);
      if (
        !this.current(epoch) ||
        record.revision !== read.revision ||
        record.cursor !== read.cursor ||
        this.records.get(sessionId) !== record
      ) return;
      requireSession(request, snapshot);
      const changed =
        snapshot.nextCursor !== read.cursor ||
        snapshot.state !== record.snapshot.state ||
        snapshot.error !== record.snapshot.error ||
        record.readError !== null;
      const displayFailed = this.accept(record, snapshot);
      record.readError = null;
      if (displayFailed) this.publish({ error: DISPLAY_ERROR });
      else if (changed) this.publish();
    } catch (error) {
      if (this.current(epoch) && record.revision === read.revision && this.records.get(sessionId) === record) {
        const readError = message(error);
        if (record.readError !== readError) {
          record.readError = readError;
          this.publish();
        }
      }
    } finally {
      if (record.reading === read) record.reading = null;
    }
  }
  input(data: string) {
    const record = this.active();
    if (!record || record.busy || record.snapshot.state !== "running") return;
    const bytes = new TextEncoder().encode(data);
    if (!bytes.length) return;
    if (record.queued + bytes.length > TERMINAL_INPUT_QUEUE_BYTES) {
      this.publish({ error: "Terminal input is busy. Paste at most 64 KiB at a time." });
      return;
    }
    record.queue.push(bytes);
    record.queued += bytes.length;
    void this.flush(record);
  }
  private canSend(record: RecordState, epoch: number, revision: number) {
    return this.current(epoch) && record.revision === revision && !record.busy &&
      record.snapshot.state === "running" && this.records.get(record.snapshot.sessionId) === record;
  }
  private async flush(record: RecordState) {
    const epoch = this.epoch;
    const revision = record.revision;
    if (record.writing || !this.canSend(record, epoch, revision)) return;
    record.writing = true;
    try {
      while (record.queue.length && this.canSend(record, epoch, revision)) {
        const bytes = record.queue[0];
        const chunk = bytes.subarray(0, 4096);
        const request = {
          ...this.request(record),
          dataBase64: encode(chunk),
        };
        const result = await this.port.write(request);
        if (!this.canSend(record, epoch, revision)) return;
        requireSession(request, result);
        if (
          !Number.isInteger(result.acceptedBytes) ||
          result.acceptedBytes < 0 ||
          result.acceptedBytes > chunk.length
        )
          throw new Error("Invalid terminal input acknowledgement.");
        if (result.acceptedBytes === 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 20));
          continue;
        }
        record.queued -= result.acceptedBytes;
        if (result.acceptedBytes === bytes.length) record.queue.shift();
        else record.queue[0] = bytes.subarray(result.acceptedBytes);
      }
    } catch (error) {
      if (this.canSend(record, epoch, revision)) {
        record.queue = [];
        record.queued = 0;
        this.publish({ error: message(error) });
      }
    } finally {
      record.writing = false;
      // Stop clears the old queue. Input accepted after a refusal waits for the old write to settle.
      if (record.revision !== revision && record.queue.length) void this.flush(record);
    }
  }
  async resize(cols: number, rows: number) {
    const record = this.active();
    if (!record || record.busy || record.snapshot.state !== "running") return;
    if (!record.resizing && record.snapshot.cols === cols && record.snapshot.rows === rows) return;
    record.desiredSize = { cols, rows };
    await this.flushResize(record);
  }
  private async flushResize(record: RecordState) {
    const epoch = this.epoch;
    const revision = record.revision;
    if (record.resizing || !this.canSend(record, epoch, revision)) return;
    record.resizing = true;
    try {
      while (record.desiredSize && this.canSend(record, epoch, revision)) {
        const desired = record.desiredSize;
        record.desiredSize = null;
        const request = { ...this.request(record), ...desired };
        const snapshot = await this.port.resize(request);
        if (!this.canSend(record, epoch, revision)) return;
        requireSession(request, snapshot);
        record.snapshot = { ...record.snapshot, cols: snapshot.cols, rows: snapshot.rows };
        this.publish();
      }
    } catch (error) {
      if (this.canSend(record, epoch, revision))
        this.publish({ error: message(error) });
    } finally {
      record.resizing = false;
      if (record.revision !== revision && record.desiredSize) void this.flushResize(record);
    }
  }
  async stop(close = false) {
    const record = this.active();
    if (record && !record.busy) await this.terminate(record, close, true);
  }
  async manageHarness(id: string, feed: RawTerminalFeed, close: boolean) {
    const record = this.records.get(id);
    if (!this.view.trusted || !record?.snapshot.harness || record.feed !== feed || record.busy) return;
    const ended = record.snapshot.state === "stopped" || record.snapshot.state === "exited";
    if (close === ended) await this.terminate(record, close, false);
  }
  private async terminate(record: RecordState, close: boolean, reportToTerminal: boolean) {
    const epoch = this.epoch;
    const request = this.request(record);
    const ownsRecord = () => this.current(epoch) && this.records.get(request.sessionId) === record;
    ++record.revision;
    record.queue = [];
    record.queued = 0;
    record.desiredSize = null;
    record.busy = true;
    record.actionError = null;
    try {
      const operation = close ? this.port.close(request) : this.port.stop(request);
      if (ownsRecord()) this.publish(reportToTerminal ? { error: null } : {});
      const snapshot = await operation;
      if (!ownsRecord()) return;
      if (close) {
        this.records.delete(request.sessionId);
        const activeSessionId = this.view.activeSessionId === request.sessionId
          ? this.records.keys().next().value ?? null : this.view.activeSessionId;
        this.publish({ activeSessionId });
      } else {
        if (!snapshot) throw new Error("The terminal provider did not return its stopped session.");
        requireSession(request, snapshot);
        requireAgentIdentity(record.snapshot, snapshot);
        // Output remains owned by the serialized poll; mutation snapshots never replay bytes.
        record.snapshot = {
          ...snapshot,
          cursor: record.cursor,
          nextCursor: record.cursor,
          dataBase64: "",
        };
        record.busy = false;
        this.publish();
      }
    } catch (error) {
      if (ownsRecord()) {
        record.busy = false;
        record.actionError = message(error);
        this.publish(reportToTerminal ? { error: record.actionError } : {});
      }
    }
    if (this.current(epoch)) this.schedule();
  }
  dispose() {
    this.setContext(null);
  }
}
function message(error: unknown) {
  return error instanceof Error ? error.message : "The terminal operation failed.";
}
function isAbortError(error: unknown) {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}
