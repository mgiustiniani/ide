import { useState } from "react";
import {
  LOCAL_DISCOVERY_DEFAULT_WINDOW_MS,
  LOCAL_DISCOVERY_MAX_WINDOW_MS,
  LOCAL_DISCOVERY_SERVICE_TYPES,
  type DiscoveredServiceRecord,
  type LocalDiscoveryBrowseReport,
  type LocalDiscoveryTxtEntry,
} from "@ide/contracts";
import type { LocalDiscoveryPort } from "@ide/web-core/ports";
import { Button } from "@ide/ui";

function formatTxtEntry(entry: LocalDiscoveryTxtEntry): string {
  if (entry.isFlag) return entry.key;
  if (entry.isBinary) return `${entry.key}=0x${entry.valueHex ?? ""}`;
  return `${entry.key}=${entry.value ?? ""}`;
}

function errorText(reason: unknown): string {
  return reason instanceof Error
    ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
    : "Local LAN discovery failed.";
}

function recordKey(record: DiscoveredServiceRecord): string {
  return [
    record.instance,
    record.serviceType,
    record.domain,
    record.interfaceIndex,
    record.family,
    record.address,
    record.port,
  ].join("|");
}

export function LocalDiscoverySettings({ port }: { port: LocalDiscoveryPort }) {
  const [serviceType, setServiceType] = useState<string>(LOCAL_DISCOVERY_SERVICE_TYPES.synapseLie);
  const [domain, setDomain] = useState("");
  const [windowMs, setWindowMs] = useState(String(LOCAL_DISCOVERY_DEFAULT_WINDOW_MS));
  const [scanning, setScanning] = useState(false);
  const [report, setReport] = useState<LocalDiscoveryBrowseReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleScan = async () => {
    const trimmedType = serviceType.trim();
    if (!trimmedType) {
      setError("Enter a DNS-SD service type such as _synapse-lie._tcp.");
      return;
    }
    const parsedWindow = Number(windowMs);
    if (
      !Number.isInteger(parsedWindow) ||
      parsedWindow < 1 ||
      parsedWindow > LOCAL_DISCOVERY_MAX_WINDOW_MS
    ) {
      setError(`Browse window must be an integer between 1 and ${LOCAL_DISCOVERY_MAX_WINDOW_MS} ms.`);
      return;
    }

    setScanning(true);
    setError(null);
    setReport(null);
    try {
      const next = await port.browseLocalServices({
        serviceType: trimmedType,
        domain: domain.trim() || null,
        windowMs: parsedWindow,
      });
      setReport(next);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setScanning(false);
    }
  };

  return (
    <section
      aria-label="Local Discovery"
      className="space-y-4 rounded-xl border border-[var(--border-default)] bg-[var(--surface-panel)] p-5 text-sm"
    >
      <div>
        <h3 className="text-base font-semibold text-[var(--text-primary)]">
          Local LAN Discovery (synapse-mdns)
        </h3>
        <p className="mt-1 text-[var(--text-secondary)]">
          Runs a bounded on-demand mDNS/DNS-SD scan through <code>libsynapse-mdns</code> API/ABI 1
          (Avahi on Linux). Observations are untrusted metadata and never prove identity, trust, or
          application readiness.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          disabled={scanning}
          size="sm"
          variant={serviceType === LOCAL_DISCOVERY_SERVICE_TYPES.synapseLie ? "secondary" : "ghost"}
          onClick={() => setServiceType(LOCAL_DISCOVERY_SERVICE_TYPES.synapseLie)}
        >
          Synapse-LIE ({LOCAL_DISCOVERY_SERVICE_TYPES.synapseLie})
        </Button>
        <Button
          disabled={scanning}
          size="sm"
          variant={serviceType === LOCAL_DISCOVERY_SERVICE_TYPES.paranoidIde ? "secondary" : "ghost"}
          onClick={() => setServiceType(LOCAL_DISCOVERY_SERVICE_TYPES.paranoidIde)}
        >
          IDE Peers ({LOCAL_DISCOVERY_SERVICE_TYPES.paranoidIde})
        </Button>
      </div>

      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_180px_140px]">
        <label className="block">
          Service type
          <input
            type="text"
            aria-label="Service type"
            value={serviceType}
            disabled={scanning}
            onChange={(event) => setServiceType(event.target.value)}
            className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-editor)] px-2 py-1.5 font-mono text-xs"
          />
        </label>

        <label className="block">
          Domain (optional)
          <input
            type="text"
            aria-label="Discovery domain"
            placeholder="Avahi default"
            value={domain}
            disabled={scanning}
            onChange={(event) => setDomain(event.target.value)}
            className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-editor)] px-2 py-1.5 text-xs"
          />
        </label>

        <label className="block">
          Window (ms)
          <input
            type="number"
            aria-label="Browse window ms"
            min={1}
            max={LOCAL_DISCOVERY_MAX_WINDOW_MS}
            value={windowMs}
            disabled={scanning}
            onChange={(event) => setWindowMs(event.target.value)}
            className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-editor)] px-2 py-1.5 text-xs"
          />
        </label>
      </div>

      <div>
        <Button
          disabled={scanning || !serviceType.trim()}
          onClick={() => {
            void handleScan();
          }}
        >
          {scanning ? "Scanning LAN…" : "Scan LAN"}
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-red-400">
          {error}
        </p>
      )}

      {report && (
        <div
          role="status"
          className="space-y-3 rounded-lg border border-[var(--border-default)] bg-[var(--surface-editor)] p-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              {report.available
                ? `${report.records.length} observation${report.records.length === 1 ? "" : "s"} (${report.reason})`
                : `Discovery unavailable (${report.reason})`}
            </p>
            <span className="font-mono text-[var(--text-muted)]">
              {report.provider} · {report.platform} · API{" "}
              {report.apiMajor === null ? "n/a" : report.apiMajor}
            </span>
          </div>

          <p className="text-[var(--text-secondary)]">
            Observations: {report.observations} · Resolver failures: {report.resolverFailures}
            {report.limited ? " · Limited (bound reached)" : ""}
          </p>

          {!report.available && (
            <p className="text-[var(--text-muted)]">
              No fallback provider is used. On Linux, ensure{" "}
              <code>libsynapse-mdns.so.1</code> (API major 1) and the system Avahi daemon are
              available, or configure <code>PARANOID_IDE_SYNAPSE_MDNS_LIB</code> before launch.
            </p>
          )}

          {report.available && report.records.length === 0 && (
            <p className="text-[var(--text-muted)]">
              No services answered within the bounded window.
            </p>
          )}

          {report.records.length > 0 && (
            <ul className="space-y-2">
              {report.records.map((record) => (
                <li
                  key={recordKey(record)}
                  className="rounded border border-[var(--border-default)] bg-[var(--surface-panel)] p-3"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {record.instance || "(unnamed instance)"}
                    </span>
                    <span className="font-mono text-[var(--text-secondary)]">
                      {record.family === "ipv6" ? `[${record.address}]` : record.address}:
                      {record.port} (if {record.interfaceIndex})
                    </span>
                  </div>
                  <p className="mt-0.5 text-[var(--text-muted)]">
                    {record.serviceType} · {record.domain} · host {record.host}
                  </p>
                  {record.txt.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {record.txt.map((entry, idx) => (
                        <span
                          key={`${entry.key}-${idx}`}
                          className="rounded border border-[var(--border-default)] bg-[var(--surface-editor)] px-1.5 py-0.5 font-mono text-[11px]"
                        >
                          {formatTxtEntry(entry)}
                        </span>
                      ))}
                    </div>
                  )}
                  {record.txtTruncated && (
                    <p className="mt-1 text-amber-300">TXT payload was truncated.</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
