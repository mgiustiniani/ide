import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { LocalKeyBrowserController } from "@ide/web-core/database/LocalKeyBrowserController";
import type { KeyValueDatabasePort } from "@ide/web-core/ports";
import type { KeyValueInspection } from "@ide/contracts";

interface Props {
  port: KeyValueDatabasePort;
  workspaceId: string | null;
  generation: number;
  workspaceSwitching: boolean;
}
const buttonClass = "rounded border border-[var(--border-default)] px-3 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-50";
const inputClass = "w-24 rounded border border-[var(--border-default)] bg-[var(--surface-primary)] px-2 py-1 text-sm text-[var(--text-primary)]";

function displayBytes(encoded: string, empty: string): string {
  const raw = atob(encoded);
  if (!raw) return empty;
  const bytes = Uint8Array.from(raw, (character) => character.charCodeAt(0));
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)) return text;
  } catch { /* Binary keys are displayed without decoding. */ }
  return `hex: ${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function hexBytes(encoded: string): string {
  return [...atob(encoded)].map((byte) => byte.charCodeAt(0).toString(16).padStart(2, "0")).join("") || "(empty)";
}

function expiry(value: KeyValueInspection["expiry"]): string {
  if (value.state === "missing") return "Key did not exist when expiry was read.";
  if (value.state === "persistent") return "No expiration when expiry was read.";
  return `${value.milliseconds} ms remaining when expiry was read.`;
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
    {view.status === "inspecting" ? <p role="status">Reading key details…</p> : null}
    {view.hasPage ? <>
      <p>{view.done ? "Scan complete." : "More pages may be available."} Keys can repeat and the keyspace can change during a scan.</p>
      <p>Select a key to inspect its type, expiry and string value.</p>
      {view.keysBase64.length ? <ul aria-label="Key page" className="space-y-1">{view.keysBase64.map((key, index) =>
        <li key={`${index}:${key}`} className="break-all font-mono"><button type="button" className={buttonClass + " text-left"}
          disabled={!active || view.status !== "ready"} onClick={() => { if (current()) void controller.inspect(key); }}>
          {displayBytes(key, "(empty key)")}</button></li>)}</ul> : <p>No keys in this page.</p>}
    </> : null}
    {view.inspection ? <section aria-label="Key details" className="rounded border border-[var(--border-default)] p-2">
      <h4 className="font-semibold">Key details</h4>
      <p className="break-all font-mono">Key bytes (hex): {hexBytes(view.inspection.keyBase64)}</p>
      <p>Type when read: {view.inspection.keyType}</p>
      <p>{expiry(view.inspection.expiry)}</p>
      {view.inspection.valueStatus === "available" && view.inspection.valueBase64 !== null
        ? <><p>String value</p><pre className="whitespace-pre-wrap break-all">{displayBytes(view.inspection.valueBase64, "(empty value)")}</pre></>
        : <p>{view.inspection.valueStatus === "missing" ? "Key was missing when read." : "Value inspection is available for strings only."}</p>}
      <p>Type, expiry and value are read separately and can change between requests.</p>
    </section> : null}
  </section>;
}
