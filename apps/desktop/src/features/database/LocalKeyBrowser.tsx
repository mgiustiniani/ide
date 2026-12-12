import { useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { LocalKeyBrowserController } from "@ide/web-core/database/LocalKeyBrowserController";
import type { KeyValueDatabasePort } from "@ide/web-core/ports";
import { isKeyValueScanPattern, type KeyValueInspection } from "@ide/contracts";

interface Props {
  port: KeyValueDatabasePort;
  workspaceId: string | null;
  generation: number;
  workspaceSwitching: boolean;
}
const buttonClass = "rounded border border-[var(--border-default)] px-3 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-50";
const inputClass = "rounded border border-[var(--border-default)] bg-[var(--surface-primary)] px-2 py-1 text-sm text-[var(--text-primary)]";

function displayBytes(encoded: string, empty: string): { text: string; kind: "empty" | "text" | "binary" } {
  const raw = atob(encoded);
  if (!raw) return { text: empty, kind: "empty" };
  const bytes = Uint8Array.from(raw, (character) => character.charCodeAt(0));
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)) return { text, kind: "text" };
  } catch { /* Binary keys are displayed without decoding. */ }
  return { text: `hex: ${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`, kind: "binary" };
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
  const keyLabelId = useId();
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
  const pattern = active ? view.pattern : "*";
  const validPattern = isKeyValueScanPattern(pattern);
  const patternChanged = active && view.hasPage && pattern !== view.appliedPattern;
  return <section aria-label="Local key browser" className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3 text-sm">
    <h3 className="font-semibold">Local key browser</h3>
    <p>Browse a standalone Redis or Valkey server on 127.0.0.1. This read-only connection does not support authentication, TLS or remote hosts.</p>
    <label>Port <input aria-label="Local key-value port" className={`w-24 ${inputClass}`} type="text" inputMode="numeric" value={port}
      disabled={view.status !== "disconnected" || view.cleanupPending} onChange={(event) => setPort(event.target.value)} /></label>
    <label><input type="checkbox" checked={active && view.trusted} disabled={!active}
      onChange={(event) => { if (!event.target.checked || current()) controller.setTrusted(event.target.checked); }} /> Trust this local read-only connection</label>
    <label>Key pattern <input aria-label="Key pattern" className={`w-full max-w-sm ${inputClass}`} value={pattern} maxLength={256}
      disabled={!active || view.status !== "ready"} onChange={(event) => { if (current()) controller.setPattern(event.target.value); }} /></label>
    <p>Use a UTF-8 glob pattern; * matches any byte sequence and ? matches one byte.</p>
    {!validPattern ? <p role="alert">Enter a valid key pattern of at most 256 UTF-8 bytes.</p> : null}
    {patternChanged ? <p role="status">The pattern has changed; restart the scan to apply it.</p> : null}
    <div className="flex flex-wrap gap-2">
      <button className={buttonClass} type="button" disabled={!canConnect} onClick={() => { if (current()) void controller.connect(number); }}>Connect</button>
      <button className={buttonClass} type="button" disabled={!active || view.status !== "ready" || !validPattern || patternChanged || (view.hasPage && view.done)}
        onClick={() => { if (current()) void controller.scan(false); }}>{view.hasPage ? "Next page" : "Browse keys"}</button>
      <button className={buttonClass} type="button" disabled={!active || view.status !== "ready" || !validPattern || !view.hasPage}
        onClick={() => { if (current()) void controller.scan(true); }}>Restart scan</button>
      <button className={buttonClass} type="button" disabled={!active || view.status === "disconnected"}
        onClick={() => { if (current()) controller.disconnect(); }}>Disconnect</button>
    </div>
    {view.cleanupPending ? <p role={view.cleanupFailed ? "alert" : "status"}>
      {view.cleanupFailed ? <>A key browser could not be disconnected. <button className={buttonClass} type="button" onClick={() => controller.retryCleanup()}>Retry disconnect</button></> : "Disconnecting key browser…"}
    </p> : null}
    {active && view.error ? <p role="alert">{view.error}</p> : null}
    {active && view.status === "connecting" ? <p role="status">Connecting…</p> : null}
    {active && view.status === "scanning" ? <p role="status">Reading keys…</p> : null}
    {active && view.status === "inspecting" ? <p role="status">Reading key details…</p> : null}
    {active && view.hasPage ? <>
      <p>Showing keys for pattern <code>{view.appliedPattern || "(empty pattern)"}</code>.</p>
      <p>{view.done ? "Scan complete." : "More pages may be available."} Keys can repeat and the keyspace can change during a scan.</p>
      <p>Select a key to inspect its type, expiry and string value.</p>
      {view.keysBase64.length ? <ul aria-label="Key page" className="space-y-1">{view.keysBase64.map((key, index) => {
        const displayed = displayBytes(key, "(empty key)");
        const description = displayed.kind === "empty" ? "Empty key" : displayed.kind === "binary" ? "Binary key" : "Text key";
        const descriptionId = `${keyLabelId}-${index}`;
        return <li key={`${index}:${key}`} className="break-all font-mono"><button type="button" className={buttonClass + " text-left"}
          aria-describedby={descriptionId} disabled={!active || view.status !== "ready"} onClick={() => { if (current()) void controller.inspect(key); }}>
          {displayed.text}</button> <span id={descriptionId} className="font-sans text-xs text-[var(--text-secondary)]">{description}</span></li>;
      })}</ul> : <p>No keys in this page.</p>}
    </> : null}
    {active && view.inspection ? <section aria-label="Key details" className="rounded border border-[var(--border-default)] p-2">
      <h4 className="font-semibold">Key details</h4>
      <p className="break-all font-mono">Key bytes (hex): {hexBytes(view.inspection.keyBase64)}</p>
      <p>Type when read: {view.inspection.keyType}</p>
      <p>{expiry(view.inspection.expiry)}</p>
      {view.inspection.valueStatus === "available" && view.inspection.valueBase64 !== null
        ? <><p>String value</p><pre className="whitespace-pre-wrap break-all">{displayBytes(view.inspection.valueBase64, "(empty value)").text}</pre></>
        : <p>{view.inspection.valueStatus === "missing" ? "Key was missing when read." : "Value inspection is available for strings only."}</p>}
      <p>Type, expiry and value are read separately and can change between requests.</p>
    </section> : null}
  </section>;
}
