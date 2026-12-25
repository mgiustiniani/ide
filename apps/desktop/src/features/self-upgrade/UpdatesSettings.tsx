import { useState } from "react";
import type { ReleaseChannel, UpdateCheckResult } from "@ide/contracts";
import type { SelfUpgradePort } from "@ide/web-core/ports";
import { Button } from "@ide/ui";

const STORAGE_KEY = "ide:self-upgrade:preferences";
const DEFAULT_LAN_BASE = "http://192.168.5.161";

function defaultManifestForChannel(channel: ReleaseChannel): string {
  return `${DEFAULT_LAN_BASE}/channels/${channel}.json`;
}

interface StoredPreferences {
  channel: ReleaseChannel;
  manifestSource: string;
  allowInsecureLanHttp: boolean;
}

function loadPreferences(): StoredPreferences {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        channel: "preview",
        manifestSource: defaultManifestForChannel("preview"),
        allowInsecureLanHttp: true,
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredPreferences>;
    const channel: ReleaseChannel = parsed.channel === "stable" ? "stable" : "preview";
    return {
      channel,
      manifestSource:
        typeof parsed.manifestSource === "string" && parsed.manifestSource.trim()
          ? parsed.manifestSource
          : defaultManifestForChannel(channel),
      allowInsecureLanHttp: parsed.allowInsecureLanHttp === true,
    };
  } catch {
    return {
      channel: "preview",
      manifestSource: defaultManifestForChannel("preview"),
      allowInsecureLanHttp: true,
    };
  }
}

function savePreferences(preferences: StoredPreferences): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Storage failures never block explicit update checks.
  }
}

export function UpdatesSettings({ port }: { port: SelfUpgradePort }) {
  const initial = loadPreferences();
  const [channel, setChannel] = useState<ReleaseChannel>(initial.channel);
  const [manifestSource, setManifestSource] = useState(initial.manifestSource);
  const [allowInsecureLanHttp, setAllowInsecureLanHttp] = useState(initial.allowInsecureLanHttp);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCheck = async () => {
    const trimmed = manifestSource.trim();
    if (!trimmed) {
      setError("Enter an absolute manifest file path or an HTTPS URL.");
      return;
    }
    savePreferences({ channel, manifestSource: trimmed, allowInsecureLanHttp });
    setChecking(true);
    setError(null);
    setResult(null);
    try {
      const checked = await port.checkForUpdate({
        channel,
        manifestSource: trimmed,
        allowInsecureLanHttp,
      });
      setResult(checked);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
          : "Could not check for updates.",
      );
    } finally {
      setChecking(false);
    }
  };

  return (
    <section
      aria-label="Updates"
      className="space-y-4 rounded-xl border border-[var(--border-default)] bg-[var(--surface-panel)] p-5 text-sm"
    >
      <div>
        <h3 className="text-base font-semibold text-[var(--text-primary)]">
          Self-Upgrade Channel Check
        </h3>
        <p className="mt-1 text-[var(--text-secondary)]">
          Checks a schema v1 release manifest on demand. No background downloads or silent
          replacements are performed; apply verified Linux AppImage updates explicitly using{" "}
          <code>scripts/self-upgrade/apply-update.mjs</code>.
        </p>
      </div>

      <div className="grid gap-3 md:grid-cols-[180px_minmax(0,1fr)]">
        <label className="block">
          Channel
          <select
            aria-label="Release channel"
            value={channel}
            disabled={checking}
            onChange={(event) => {
              const next: ReleaseChannel =
                event.target.value === "stable" ? "stable" : "preview";
              if (manifestSource === defaultManifestForChannel(channel)) {
                setManifestSource(defaultManifestForChannel(next));
              }
              setChannel(next);
              setResult(null);
            }}
            className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-editor)] px-2 py-1.5"
          >
            <option value="preview">preview</option>
            <option value="stable">stable</option>
          </select>
        </label>

        <label className="block">
          Manifest URL or local path
          <input
            type="text"
            aria-label="Manifest URL or local path"
            placeholder="http://192.168.5.161/channels/preview.json"
            value={manifestSource}
            disabled={checking}
            onChange={(event) => setManifestSource(event.target.value)}
            className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-editor)] px-2 py-1.5"
          />
        </label>
      </div>

      <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
        <input
          type="checkbox"
          checked={allowInsecureLanHttp}
          disabled={checking}
          onChange={(event) => setAllowInsecureLanHttp(event.target.checked)}
        />
        Allow plain HTTP for private LAN IP addresses only (e.g. 192.168.x.x); public HTTP remains
        blocked. Always verify SHA-256 / signature before applying.
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={checking || !manifestSource.trim()}
          onClick={() => {
            void handleCheck();
          }}
        >
          {checking ? "Checking…" : "Check for updates"}
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-red-400">
          {error}
        </p>
      )}

      {result && (
        <div
          role="status"
          className="space-y-2 rounded-lg border border-[var(--border-default)] bg-[var(--surface-editor)] p-4 text-xs"
        >
          <p className="text-sm font-semibold">
            {result.updateAvailable
              ? `Update available: ${result.manifest.version} (current: ${result.currentVersion})`
              : `Up to date on ${result.channel} (${result.currentVersion})`}
          </p>
          <dl className="grid gap-1 sm:grid-cols-2">
            <div>
              <dt className="text-[var(--text-muted)]">Filename</dt>
              <dd className="break-all">{result.manifest.filename}</dd>
            </div>
            <div>
              <dt className="text-[var(--text-muted)]">Size</dt>
              <dd>{result.manifest.sizeBytes.toLocaleString()} bytes</dd>
            </div>
            <div>
              <dt className="text-[var(--text-muted)]">glibc max</dt>
              <dd>{result.manifest.glibcMax ?? "Not declared"}</dd>
            </div>
            <div>
              <dt className="text-[var(--text-muted)]">Manifest signature</dt>
              <dd>
                {result.signaturePresent
                  ? "Present (verify with your PKI hook before applying)"
                  : "Unsigned manifest"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-[var(--text-muted)]">SHA-256</dt>
              <dd className="break-all font-mono">{result.manifest.sha256}</dd>
            </div>
          </dl>
          {result.updateAvailable && (
            <div className="space-y-1 pt-2">
              <p className="text-[var(--text-secondary)]">
                Close the IDE before applying the verified AppImage:
              </p>
              <pre className="overflow-x-auto rounded border border-[var(--border-default)] bg-[var(--surface-panel)] p-2 font-mono">
                {`node scripts/self-upgrade/apply-update.mjs --channel ${result.channel} --manifest ${result.manifestSource} --apply`}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
