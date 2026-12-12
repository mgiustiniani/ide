import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { LocalKeyBrowserController } from "@ide/web-core/database/LocalKeyBrowserController";
import type { KeyValueDatabasePort } from "@ide/web-core/ports";

interface Props {
  port: KeyValueDatabasePort;
  workspaceId: string | null;
  generation: number;
  workspaceSwitching: boolean;
}
const buttonClass = "rounded border border-[var(--border-default)] px-3 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-50";
const inputClass = "w-24 rounded border border-[var(--border-default)] bg-[var(--surface-primary)] px-2 py-1 text-sm text-[var(--text-primary)]";

function displayKey(encoded: string): string {
  const raw = atob(encoded);
  if (!raw) return "(empty key)";
  const bytes = Uint8Array.from(raw, (character) => character.charCodeAt(0));
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text)) return text;
  } catch { /* Binary keys are displayed without decoding. */ }
  return `hex: ${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** Explicit local, read-only key browsing; no generic query or database mutation. */
export function LocalKeyBrowser(props: Props): JSX.Element {
  const controller = useMemo(() => new LocalKeyBrowserController(props.port), [props.port]);
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const latest = useRef(props); latest.current = props;
  const [port, setPort] = useState("6379");
  useLayoutEffect(() => {
    controller.setContext(props.workspaceId && !props.workspaceSwitching
      ? { workspaceId: props.workspaceId, generation: props.generation } : null);
    return () => controller.setContext(null);
  }, [controller, props.workspaceId, props.generation, props.workspaceSwitching]);
  const current = () => !latest.current.workspaceSwitching && Boolean(latest.current.workspaceId) &&
    controller.getSnapshot().context?.workspaceId === latest.current.workspaceId &&
    controller.getSnapshot().context?.generation === latest.current.generation;
  const active = current();
  const number = /^\d{1,5}$/u.test(port) ? Number(port) : 0;
  const canConnect = active && view.trusted && view.status === "disconnected" && !view.cleanupPending && number > 0 && number <= 65535;
  return <section aria-label="Local key browser" className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3 text-sm">
    <h3 className="font-semibold">Local key browser</h3>
    <p>Browse a standalone Valkey server on 127.0.0.1. This read-only connection does not support authentication, TLS or remote hosts.</p>
    <label>Port <input aria-label="Local key-value port" className={inputClass} type="text" inputMode="numeric" value={port}
      disabled={view.status !== "disconnected" || view.cleanupPending} onChange={(event) => setPort(event.target.value)} /></label>
    <label><input type="checkbox" checked={active && view.trusted} disabled={!active}
      onChange={(event) => { if (!event.target.checked || current()) controller.setTrusted(event.target.checked); }} /> Trust this local read-only connection</label>
    <div className="flex flex-wrap gap-2">
      <button className={buttonClass} type="button" disabled={!canConnect} onClick={() => { if (current()) void controller.connect(number); }}>Connect</button>
      <button className={buttonClass} type="button" disabled={!active || view.status !== "ready" || (view.hasPage && view.done)}
        onClick={() => { if (current()) void controller.scan(false); }}>{view.hasPage ? "Next page" : "Browse keys"}</button>
      <button className={buttonClass} type="button" disabled={!active || view.status !== "ready" || !view.hasPage}
        onClick={() => { if (current()) void controller.scan(true); }}>Restart scan</button>
      <button className={buttonClass} type="button" disabled={!active || view.status === "disconnected"}
        onClick={() => { if (current()) controller.disconnect(); }}>Disconnect</button>
    </div>
    {view.cleanupPending ? <p role={view.cleanupFailed ? "alert" : "status"}>
      {view.cleanupFailed ? <>A key browser could not be disconnected. <button className={buttonClass} type="button" onClick={() => controller.retryCleanup()}>Retry disconnect</button></> : "Disconnecting key browser…"}
    </p> : null}
    {view.error ? <p role="alert">{view.error}</p> : null}
    {view.status === "connecting" ? <p role="status">Connecting…</p> : null}
    {view.status === "scanning" ? <p role="status">Reading keys…</p> : null}
    {view.hasPage ? <>
      <p>{view.done ? "Scan complete." : "More pages may be available."} Keys can repeat and the keyspace can change during a scan.</p>
      {view.keysBase64.length ? <ul aria-label="Key page" className="space-y-1">{view.keysBase64.map((key, index) =>
        <li key={`${index}:${key}`} className="break-all font-mono">{displayKey(key)}</li>)}</ul> : <p>No keys in this page.</p>}
    </> : null}
  </section>;
}
