import { isKeyValueInspection, isKeyValueScanPattern, type KeyValueInspection, type KeyValueScanPage, type KeyValueSessionScope } from "@ide/contracts";
import type { KeyValueDatabasePort } from "../ports/key-value-database-port";

export interface KeyBrowserContext { workspaceId: string; generation: number }
export interface KeyBrowserView {
  context: KeyBrowserContext | null;
  trusted: boolean;
  status: "disconnected" | "connecting" | "ready" | "scanning" | "inspecting";
  keysBase64: readonly string[];
  hasPage: boolean;
  done: boolean;
  inspection: KeyValueInspection | null;
  pattern: string;
  appliedPattern: string | null;
  error: string | null;
  cleanupPending: boolean;
  cleanupFailed: boolean;
}
type Attempt = { context: KeyBrowserContext; sessionId: string };
type Closing = { attempt: Attempt; pending: boolean; failed: boolean };

/** Owns read-only browser authority; the provider owns connections and cursors. */
export class LocalKeyBrowserController {
  private readonly listeners = new Set<() => void>();
  private readonly closing = new Map<string, Closing>();
  private attempt: Attempt | null = null;
  private revision = 0;
  private view: KeyBrowserView = { context: null, trusted: false, status: "disconnected",
    keysBase64: [], hasPage: false, done: false, inspection: null, pattern: "*", appliedPattern: null,
    error: null, cleanupPending: false, cleanupFailed: false };

  constructor(private readonly port: KeyValueDatabasePort) {}
  getSnapshot = (): KeyBrowserView => this.view;
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  private publish(patch: Partial<KeyBrowserView> = {}) {
    this.view = { ...this.view, ...patch, cleanupPending: this.closing.size > 0,
      cleanupFailed: [...this.closing.values()].some((item) => item.failed) };
    for (const listener of this.listeners) listener();
  }
  private scope(attempt: Attempt, action: string): KeyValueSessionScope {
    return { ...attempt.context, sessionId: attempt.sessionId, requestId: `${action}-${crypto.randomUUID()}` };
  }
  private active(attempt: Attempt, revision: number): boolean {
    return this.attempt === attempt && this.revision === revision && this.view.trusted;
  }
  private close(attempt: Attempt): void {
    let item = this.closing.get(attempt.sessionId);
    if (item?.pending) { this.publish(); return; }
    if (!item) { item = { attempt, pending: false, failed: false }; this.closing.set(attempt.sessionId, item); }
    item.pending = true; item.failed = false; this.publish();
    const target = item;
    void Promise.resolve().then(() => this.port.close(this.scope(attempt, "close"))).then(() => {
      if (this.closing.get(attempt.sessionId) === target) this.closing.delete(attempt.sessionId);
      this.publish();
    }, () => {
      if (this.closing.get(attempt.sessionId) === target) { target.pending = false; target.failed = true; }
      this.publish();
    });
  }
  private retire(patch: Partial<KeyBrowserView>): void {
    const old = this.attempt;
    this.attempt = null;
    this.revision++;
    const reset: Partial<KeyBrowserView> = { status: "disconnected", keysBase64: [], hasPage: false, done: false,
      inspection: null, pattern: "*", appliedPattern: null, error: null, ...patch };
    if (old) { this.view = { ...this.view, ...reset }; this.close(old); }
    else this.publish(reset);
  }
  setContext(context: KeyBrowserContext | null): void {
    const previous = this.view.context;
    if (previous?.workspaceId === context?.workspaceId && previous?.generation === context?.generation) return;
    this.retire({ context: context ? { ...context } : null, trusted: false });
  }
  setTrusted(trusted: boolean): void {
    if (!trusted) this.retire({ trusted: false });
    else if (this.view.context) this.publish({ trusted: true });
  }
  setPattern(pattern: string): void {
    if (this.view.status === "ready") this.publish({ pattern });
  }
  retryCleanup(): void {
    for (const item of [...this.closing.values()]) if (item.failed) this.close(item.attempt);
  }
  async connect(port: number): Promise<void> {
    const context = this.view.context;
    if (!context || !this.view.trusted || this.attempt || this.closing.size ||
        !Number.isInteger(port) || port < 1 || port > 65535) return;
    let sessionId: string;
    try { sessionId = crypto.randomUUID().replaceAll("-", ""); }
    catch { this.publish({ error: "Could not create a secure connection identity." }); return; }
    const attempt = { context: { ...context }, sessionId };
    const revision = ++this.revision;
    this.attempt = attempt;
    this.publish({ status: "connecting", error: null });
    if (!this.active(attempt, revision)) return;
    try {
      const scope = this.scope(attempt, "open");
      const result = await this.port.open({ ...scope, port, trusted: true });
      if (!this.active(attempt, revision)) { this.close(attempt); return; }
      if (!sameScope(result, scope)) throw new Error("Uncorrelated session");
      this.publish({ status: "ready" });
    } catch {
      if (this.active(attempt, revision)) {
        this.retire({ error: "Could not connect to the local key-value server." });
      } else this.close(attempt);
    }
  }
  async scan(restart: boolean): Promise<void> {
    const attempt = this.attempt;
    if (!attempt || this.view.status !== "ready" || (!restart && this.view.hasPage && this.view.done)) return;
    const pattern = this.view.pattern;
    if (!isKeyValueScanPattern(pattern)) {
      this.publish({ error: "Enter a valid key pattern of at most 256 UTF-8 bytes." });
      return;
    }
    if (!restart && this.view.hasPage && pattern !== this.view.appliedPattern) return;
    const revision = this.revision;
    this.publish({ status: "scanning", inspection: null, error: null });
    if (!this.active(attempt, revision)) return;
    try {
      const scope = this.scope(attempt, "scan");
      const page = await this.port.scan(scope, restart, pattern);
      if (!this.active(attempt, revision)) return;
      if (!validPage(page, scope, pattern)) throw new Error("Invalid page");
      this.publish({ status: "ready", keysBase64: [...page.keysBase64], hasPage: true, done: page.done, appliedPattern: pattern });
    } catch {
      if (!this.active(attempt, revision)) return;
      this.retire({ error: "Could not read the key page. The response may exceed local limits; reconnect to try again." });
    }
  }
  async inspect(keyBase64: string): Promise<void> {
    const attempt = this.attempt;
    if (!attempt || this.view.status !== "ready" || !this.view.keysBase64.includes(keyBase64)) return;
    const revision = this.revision;
    this.publish({ status: "inspecting", inspection: null, error: null });
    if (!this.active(attempt, revision)) return;
    try {
      const scope = this.scope(attempt, "inspect");
      const result = await this.port.inspect(scope, keyBase64);
      if (!this.active(attempt, revision)) return;
      if (!isKeyValueInspection(result, scope, keyBase64)) throw new Error("Invalid inspection");
      const { collectionSample } = result;
      this.publish({ status: "ready", inspection: { ...result, expiry: { ...result.expiry },
        ...(collectionSample ? { collectionSample: structuredClone(collectionSample) } : {}) } });
    } catch {
      if (!this.active(attempt, revision)) return;
      this.retire({ error: "Could not inspect the key. It may have changed, be unavailable, or exceed the value limit; reconnect to try again." });
    }
  }
  disconnect(): void { this.retire({}); }
  dispose(): void { this.setContext(null); }
}

function sameScope(value: KeyValueSessionScope, scope: KeyValueSessionScope): boolean {
  return value.workspaceId === scope.workspaceId && value.generation === scope.generation &&
    value.sessionId === scope.sessionId && value.requestId === scope.requestId;
}

function validPage(page: KeyValueScanPage, scope: KeyValueSessionScope, pattern: string): boolean {
  if (!page || !sameScope(page, scope) || !Array.isArray(page.keysBase64) || page.keysBase64.length > 256 || typeof page.done !== "boolean") return false;
  if (page.pattern === undefined ? pattern !== "*" : page.pattern !== pattern) return false;
  let total = 0;
  try {
    for (const encoded of page.keysBase64) {
      if (typeof encoded !== "string" || encoded.length > 10_924 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(encoded)) return false;
      const bytes = atob(encoded);
      if (bytes.length > 8192 || btoa(bytes) !== encoded) return false;
      total += bytes.length;
    }
  } catch { return false; }
  return total <= 256 * 1024;
}
