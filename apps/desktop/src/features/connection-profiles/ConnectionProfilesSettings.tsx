import { useCallback, useEffect, useState } from "react";
import {
  CONNECTION_PROFILE_SCHEMA_VERSION,
  defaultPolicyForTransport,
  validateWindowConnectionProfile,
  type ConnectionTransportKind,
  type TransportAvailabilityReport,
  type VpnBackendHint,
  type WindowConnectionAssignment,
  type WindowConnectionProfile,
} from "@ide/contracts";
import type { ConnectionProfilePort } from "@ide/web-core/ports";
import { Button } from "@ide/ui";

const TRANSPORT_LABELS: Record<ConnectionTransportKind, string> = {
  direct: "Direct",
  "lan-mdns": "LAN (mDNS)",
  vpn: "VPN",
  thunderbolt: "Thunderbolt",
  tor: "Tor (SOCKS5 / .onion)",
};

const CURRENT_WINDOW_ID = "main";

function errorText(reason: unknown): string {
  return reason instanceof Error
    ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
    : "Connection profile operation failed.";
}

export function ConnectionProfilesSettings({
  port,
  onAssignmentChange,
}: {
  port: ConnectionProfilePort;
  onAssignmentChange?: (assignment: WindowConnectionAssignment | null) => void;
}) {
  const [profiles, setProfiles] = useState<readonly WindowConnectionProfile[]>([]);
  const [assignment, setAssignment] = useState<WindowConnectionAssignment | null>(null);
  const [reports, setReports] = useState<Partial<Record<ConnectionTransportKind, TransportAvailabilityReport>>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState<ConnectionTransportKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const [id, setId] = useState("");
  const [label, setLabel] = useState("");
  const [transport, setTransport] = useState<ConnectionTransportKind>("vpn");
  const [vpnProfileName, setVpnProfileName] = useState("");
  const [vpnInterface, setVpnInterface] = useState("");
  const [vpnBackend, setVpnBackend] = useState<VpnBackendHint>("wireguard");
  const [tbInterface, setTbInterface] = useState("thunderbolt0");
  const [tbPeerAddress, setTbPeerAddress] = useState("");
  const [tbZoneId, setTbZoneId] = useState("");
  const [torHost, setTorHost] = useState("127.0.0.1");
  const [torPort, setTorPort] = useState("9050");
  const [torIsolateStream, setTorIsolateStream] = useState(true);
  const [torOnion, setTorOnion] = useState("");

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextProfiles, nextAssignment] = await Promise.all([
        port.listProfiles(),
        port.getWindowAssignment(CURRENT_WINDOW_ID),
      ]);
      setProfiles(nextProfiles);
      setAssignment(nextAssignment);
      onAssignmentChange?.(nextAssignment);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setLoading(false);
    }
  }, [port]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const handleProbe = async (kind: ConnectionTransportKind) => {
    setProbing(kind);
    setError(null);
    try {
      const report = await port.probeTransportAvailability(kind);
      setReports((prev) => ({ ...prev, [kind]: report }));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setProbing(null);
    }
  };

  const handleSave = async () => {
    setError(null);
    setStatus(null);
    try {
      const draft: WindowConnectionProfile = {
        schemaVersion: CONNECTION_PROFILE_SCHEMA_VERSION,
        id: id.trim(),
        label: label.trim(),
        transport,
        policy: defaultPolicyForTransport(transport),
        ...(transport === "vpn"
          ? {
              vpn: {
                profileName: vpnProfileName.trim(),
                ...(vpnInterface.trim() ? { interfaceName: vpnInterface.trim() } : {}),
                backendHint: vpnBackend,
                requireConnected: true,
              },
            }
          : {}),
        ...(transport === "thunderbolt"
          ? {
              thunderbolt: {
                interfaceName: tbInterface.trim(),
                ...(tbPeerAddress.trim() ? { peerAddress: tbPeerAddress.trim() } : {}),
                ...(tbZoneId.trim() ? { ipv6ZoneId: tbZoneId.trim() } : {}),
              },
            }
          : {}),
        ...(transport === "tor"
          ? {
              tor: {
                socksHost: torHost.trim(),
                socksPort: Number(torPort),
                isolateStream: torIsolateStream,
                ...(torOnion.trim() ? { onionEndpoint: torOnion.trim() } : {}),
                allowLanDestinations: false,
              },
            }
          : {}),
      };
      const validated = validateWindowConnectionProfile(draft);
      setSaving(true);
      await port.saveProfile(validated);
      await reload();
      setStatus(`Saved profile "${validated.label}".`);
      setId("");
      setLabel("");
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setSaving(false);
    }
  };

  const handleAssign = async (profileId: string) => {
    setError(null);
    setStatus(null);
    try {
      const next = await port.assignWindowProfile(CURRENT_WINDOW_ID, profileId);
      setAssignment(next);
      onAssignmentChange?.(next);
      setStatus(`Assigned "${profileId}" to window "${CURRENT_WINDOW_ID}" (${next.availability}).`);
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  const handleRemove = async (profileId: string) => {
    setError(null);
    setStatus(null);
    try {
      await port.removeProfile(profileId);
      await reload();
      setStatus(`Removed profile "${profileId}".`);
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  return (
    <section
      aria-label="Connection Profiles"
      className="space-y-5 rounded-xl border border-[var(--border-default)] bg-[var(--surface-panel)] p-5 text-sm"
    >
      <div>
        <h3 className="text-base font-semibold text-[var(--text-primary)]">
          Dedicated Window Connection Profiles
        </h3>
        <p className="mt-1 text-[var(--text-secondary)]">
          Define per-window VPN, Thunderbolt, and Tor profiles. Profiles fail closed by default:
          unavailable transports are never silently replaced with a direct clearnet route.
          OS-level route binding and SOCKS5/mTLS peer dialing remain planned.
        </p>
      </div>

      <div className="rounded-lg border border-[var(--border-default)] bg-[var(--surface-editor)] p-4 text-xs">
        <p className="font-semibold text-[var(--text-primary)]">
          Active window (<code>{CURRENT_WINDOW_ID}</code>):{" "}
          {assignment ? `${assignment.profileId} (${TRANSPORT_LABELS[assignment.effectiveTransport]})` : "Default (unassigned)"}
        </p>
        {assignment && (
          <p className="mt-1 text-[var(--text-secondary)]">
            Availability: <strong>{assignment.availability}</strong>
            {assignment.failClosed ? " · Fail-closed" : ""}
            {assignment.reason ? ` · ${assignment.reason}` : ""}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <h4 className="font-semibold text-[var(--text-primary)]">Transport Availability (read-only probe)</h4>
        <div className="flex flex-wrap gap-2">
          {(["vpn", "thunderbolt", "tor", "lan-mdns", "direct"] as const).map((kind) => (
            <Button
              key={kind}
              size="sm"
              variant="secondary"
              disabled={probing !== null}
              onClick={() => void handleProbe(kind)}
            >
              {probing === kind ? `Probing ${TRANSPORT_LABELS[kind]}…` : `Probe ${TRANSPORT_LABELS[kind]}`}
            </Button>
          ))}
        </div>
        {Object.values(reports).length > 0 && (
          <ul className="space-y-2 text-xs">
            {Object.values(reports).map((report) => (
              <li
                key={report.transport}
                className="rounded border border-[var(--border-default)] bg-[var(--surface-editor)] p-3"
              >
                <p className="font-semibold text-[var(--text-primary)]">
                  {TRANSPORT_LABELS[report.transport]}: {report.availability} ({report.platform})
                </p>
                {report.reason && <p className="mt-0.5 text-[var(--text-secondary)]">{report.reason}</p>}
                {report.detectedInterfaces.length > 0 && (
                  <p className="mt-1 font-mono text-[var(--text-muted)]">
                    Interfaces: {report.detectedInterfaces.join(", ")}
                  </p>
                )}
                {report.detectedProfiles.length > 0 && (
                  <p className="mt-0.5 font-mono text-[var(--text-muted)]">
                    VPN profiles: {report.detectedProfiles.join(", ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-3 rounded-lg border border-[var(--border-default)] bg-[var(--surface-editor)] p-4">
        <h4 className="font-semibold text-[var(--text-primary)]">New Profile</h4>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="block text-xs">
            Profile ID
            <input
              type="text"
              aria-label="Profile ID"
              placeholder="tor-research"
              value={id}
              onChange={(event) => setId(event.target.value)}
              className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1.5 font-mono"
            />
          </label>
          <label className="block text-xs">
            Label
            <input
              type="text"
              aria-label="Profile label"
              placeholder="Tor Research Window"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1.5"
            />
          </label>
          <label className="block text-xs">
            Transport
            <select
              aria-label="Transport"
              value={transport}
              onChange={(event) => setTransport(event.target.value as ConnectionTransportKind)}
              className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1.5"
            >
              <option value="vpn">VPN</option>
              <option value="thunderbolt">Thunderbolt</option>
              <option value="tor">Tor (SOCKS5 / .onion)</option>
              <option value="lan-mdns">LAN (mDNS)</option>
              <option value="direct">Direct</option>
            </select>
          </label>
        </div>

        {transport === "vpn" && (
          <div className="grid gap-3 md:grid-cols-3">
            <label className="block text-xs">
              VPN profile name
              <input
                type="text"
                aria-label="VPN profile name"
                placeholder="Corporate WireGuard"
                value={vpnProfileName}
                onChange={(event) => setVpnProfileName(event.target.value)}
                className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1.5"
              />
            </label>
            <label className="block text-xs">
              Interface (optional)
              <input
                type="text"
                aria-label="VPN interface"
                placeholder="wg0 / utun4"
                value={vpnInterface}
                onChange={(event) => setVpnInterface(event.target.value)}
                className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1.5 font-mono"
              />
            </label>
            <label className="block text-xs">
              Backend hint
              <select
                aria-label="VPN backend"
                value={vpnBackend}
                onChange={(event) => setVpnBackend(event.target.value as VpnBackendHint)}
                className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1.5"
              >
                <option value="wireguard">WireGuard</option>
                <option value="openvpn">OpenVPN</option>
                <option value="tailscale">Tailscale</option>
                <option value="macos-ne">macOS Network Extension</option>
                <option value="system-nm">NetworkManager</option>
                <option value="unspecified">Unspecified</option>
              </select>
            </label>
          </div>
        )}

        {transport === "thunderbolt" && (
          <div className="grid gap-3 md:grid-cols-3">
            <label className="block text-xs">
              Interface name
              <input
                type="text"
                aria-label="Thunderbolt interface"
                value={tbInterface}
                onChange={(event) => setTbInterface(event.target.value)}
                className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1.5 font-mono"
              />
            </label>
            <label className="block text-xs">
              Peer address (optional)
              <input
                type="text"
                aria-label="Thunderbolt peer address"
                placeholder="169.254.1.2 or fe80::1"
                value={tbPeerAddress}
                onChange={(event) => setTbPeerAddress(event.target.value)}
                className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1.5 font-mono"
              />
            </label>
            <label className="block text-xs">
              IPv6 zone ID (for fe80::)
              <input
                type="text"
                aria-label="Thunderbolt IPv6 zone ID"
                placeholder="thunderbolt0"
                value={tbZoneId}
                onChange={(event) => setTbZoneId(event.target.value)}
                className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1.5 font-mono"
              />
            </label>
          </div>
        )}

        {transport === "tor" && (
          <div className="space-y-2">
            <div className="grid gap-3 md:grid-cols-3">
              <label className="block text-xs">
                SOCKS5 host
                <input
                  type="text"
                  aria-label="Tor SOCKS5 host"
                  value={torHost}
                  onChange={(event) => setTorHost(event.target.value)}
                  className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1.5 font-mono"
                />
              </label>
              <label className="block text-xs">
                SOCKS5 port
                <input
                  type="number"
                  aria-label="Tor SOCKS5 port"
                  min={1}
                  max={65535}
                  value={torPort}
                  onChange={(event) => setTorPort(event.target.value)}
                  className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1.5 font-mono"
                />
              </label>
              <label className="block text-xs">
                .onion endpoint (optional)
                <input
                  type="text"
                  aria-label="Tor onion endpoint"
                  placeholder="...onion:443"
                  value={torOnion}
                  onChange={(event) => setTorOnion(event.target.value)}
                  className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1.5 font-mono"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={torIsolateStream}
                onChange={(event) => setTorIsolateStream(event.target.checked)}
              />
              Isolate Tor circuit per window (remote DNS enforced, mDNS disabled, fail-closed)
            </label>
          </div>
        )}

        <Button disabled={saving} onClick={() => void handleSave()}>
          {saving ? "Saving…" : "Save profile"}
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="text-xs text-[var(--text-secondary)]">
          {status}
        </p>
      )}

      <div className="space-y-2">
        <h4 className="font-semibold text-[var(--text-primary)]">Saved Profiles</h4>
        {loading ? (
          <p className="text-xs text-[var(--text-muted)]">Loading profiles…</p>
        ) : profiles.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">No dedicated connection profiles saved yet.</p>
        ) : (
          <ul className="space-y-2 text-xs">
            {profiles.map((profile) => {
              const isAssigned = assignment?.profileId === profile.id;
              return (
                <li
                  key={profile.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border-default)] bg-[var(--surface-editor)] p-3"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[var(--text-primary)]">
                      {profile.label} <span className="font-mono font-normal text-[var(--text-muted)]">({profile.id})</span>
                    </p>
                    <p className="text-[var(--text-secondary)]">
                      {TRANSPORT_LABELS[profile.transport]}
                      {profile.policy.failClosed ? " · fail-closed" : ""}
                      {profile.policy.remoteDnsOnly ? " · remote DNS" : ""}
                      {isAssigned ? " · active on this window" : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant={isAssigned ? "secondary" : "primary"}
                      disabled={isAssigned}
                      onClick={() => void handleAssign(profile.id)}
                    >
                      {isAssigned ? "Assigned" : "Use on this window"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleRemove(profile.id)}
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
