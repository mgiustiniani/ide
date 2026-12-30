import { useId } from "react";
import {
  preferredPolyglotToolchainForFile,
  type PolyglotOutputLocation,
  type PolyglotToolchainId,
} from "@ide/contracts";
import { Button, Icon } from "@ide/ui";
import type { PolyglotExecutionController } from "./usePolyglotExecutionController";

const TOOLCHAIN_OPTIONS: ReadonlyArray<{ id: PolyglotToolchainId; label: string }> = [
  { id: "nodejs", label: "Node.js / TypeScript" },
  { id: "rust", label: "Rust (Cargo)" },
  { id: "python", label: "Python / pytest" },
  { id: "go", label: "Go" },
  { id: "dotnet", label: ".NET (dotnet)" },
  { id: "cmake", label: "C / C++ (CMake & CTest)" },
];

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function targetPlaceholderFor(toolchain: PolyglotToolchainId): string {
  switch (toolchain) {
    case "rust":
      return "Optional package or --bin name";
    case "python":
      return "Script or test path (e.g. app.py, tests/)";
    case "go":
      return "Package or file (default ./... or .)";
    case "dotnet":
      return "Optional .csproj or .sln path";
    case "cmake":
      return "Build target or executable (e.g. build/app)";
    case "nodejs":
      return "Script or test file (e.g. src/index.ts, tests/math.test.ts)";
  }
}

function filterPlaceholderFor(toolchain: PolyglotToolchainId): string {
  switch (toolchain) {
    case "rust":
      return "cargo test filter (e.g. tests::math)";
    case "python":
      return "pytest -k expression (e.g. test_compute)";
    case "go":
      return "go test -run regex (e.g. ^TestSum$)";
    case "dotnet":
      return "dotnet test --filter (e.g. FullyQualifiedName~Math)";
    case "cmake":
      return "ctest -R regex (e.g. unit_.*)";
    case "nodejs":
      return "vitest -t or node --test-name-pattern (e.g. adds)";
  }
}

export interface PolyglotExecutionPanelProps {
  controller: PolyglotExecutionController;
  activeFilePath: string | null;
  onNavigateLocation(location: PolyglotOutputLocation): void;
}

export function PolyglotExecutionPanel({
  controller,
  activeFilePath,
  onNavigateLocation,
}: PolyglotExecutionPanelProps) {
  const idPrefix = useId();
  const {
    capabilities,
    isLoadingCapabilities,
    selectedToolchain,
    selectToolchain,
    activeCapability,
    workingDirectory,
    setWorkingDirectory,
    target,
    setTarget,
    testFilter,
    setTestFilter,
    cmakeBuildDir,
    setCmakeBuildDir,
    release,
    setRelease,
    programArgsText,
    setProgramArgsText,
    saveBeforeRun,
    setSaveBeforeRun,
    snapshot,
    isRunning,
    error,
    refreshCapabilities,
    execute,
    stop,
    clearOutput,
  } = controller;

  const canBuild =
    !isRunning && (activeCapability ? activeCapability.actions.includes("build") : true);
  const canTest =
    !isRunning && (activeCapability ? activeCapability.actions.includes("test") : true);
  const canRun =
    !isRunning && (activeCapability ? activeCapability.actions.includes("run") : true);

  const activeMatchesSelected =
    Boolean(activeFilePath) &&
    preferredPolyglotToolchainForFile(activeFilePath) === selectedToolchain;

  return (
    <section
      aria-label="Polyglot Build, Test, and Run"
      className="flex h-full flex-col gap-3 overflow-y-auto p-3 text-xs text-[var(--text-primary)]"
    >
      <header className="flex items-center justify-between gap-2 border-b border-[var(--border-default)] pb-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Polyglot Build, Test & Run
          </h2>
          <p className="truncate text-[11px] text-[var(--text-secondary)]">
            Node.js / TypeScript · Cargo · Python / pytest · Go · .NET · CMake / CTest
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={isLoadingCapabilities}
          onClick={() => void refreshCapabilities()}
          title="Refresh detected toolchains and manifests"
        >
          {isLoadingCapabilities ? "Probing…" : "Refresh"}
        </Button>
      </header>

      <div className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] p-2.5">
        <div className="flex flex-col gap-1">
          <label
            htmlFor={`${idPrefix}-toolchain`}
            className="font-medium text-[var(--text-secondary)]"
          >
            Toolchain
          </label>
          <select
            id={`${idPrefix}-toolchain`}
            value={selectedToolchain}
            onChange={(event) =>
              selectToolchain(event.target.value as PolyglotToolchainId)
            }
            className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1.5 text-xs text-[var(--text-primary)]"
          >
            {TOOLCHAIN_OPTIONS.map((opt) => {
              const cap = capabilities?.toolchains.find((t) => t.id === opt.id);
              const suffix = cap
                ? cap.available
                  ? cap.detectedManifests.length > 0
                    ? " · detected in workspace"
                    : " · installed"
                  : " · unavailable"
                : "";
              return (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                  {suffix}
                </option>
              );
            })}
          </select>
        </div>

        {activeCapability ? (
          <div className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1.5 text-[11px] text-[var(--text-secondary)]">
            {activeCapability.available ? (
              <div className="space-y-0.5">
                <p className="font-mono text-[var(--text-primary)]">
                  {activeCapability.version ?? `${activeCapability.label} ready`}
                  {activeCapability.testRunnerVersion &&
                  activeCapability.testRunnerVersion !== activeCapability.version
                    ? ` · ${activeCapability.testRunnerVersion}`
                    : ""}
                </p>
                {activeCapability.detectedManifests.length > 0 ? (
                  <p className="truncate">
                    Manifests:{" "}
                    <code>{activeCapability.detectedManifests.join(", ")}</code>
                  </p>
                ) : (
                  <p>No workspace manifest detected at top level.</p>
                )}
              </div>
            ) : (
              <p role="status">
                {activeCapability.label} is not installed on <code>PATH</code>.
              </p>
            )}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={!canBuild}
            onClick={() => void execute("build")}
            title="Build / Compile Check (Alt+Shift+B)"
          >
            Build
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={!canTest}
            onClick={() => void execute("test")}
            title="Run Tests (Alt+Shift+T)"
          >
            Test
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!canRun}
            onClick={() => void execute("run")}
            title="Run Target / Application (Alt+Shift+X)"
          >
            Run
          </Button>
          {isRunning ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void stop()}
              title="Stop active process group"
            >
              Stop
            </Button>
          ) : null}
        </div>
      </div>

      <div className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] p-2.5">
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-target`}
              className="text-[11px] font-medium text-[var(--text-secondary)]"
            >
              Target / Script / Package
            </label>
            {activeMatchesSelected && activeFilePath && target !== activeFilePath ? (
              <button
                type="button"
                onClick={() => setTarget(activeFilePath)}
                className="text-[11px] text-[var(--accent-primary)] hover:underline"
              >
                Use active file
              </button>
            ) : null}
          </div>
          <input
            id={`${idPrefix}-target`}
            type="text"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            placeholder={targetPlaceholderFor(selectedToolchain)}
            className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor={`${idPrefix}-filter`}
            className="text-[11px] font-medium text-[var(--text-secondary)]"
          >
            Test Filter
          </label>
          <input
            id={`${idPrefix}-filter`}
            type="text"
            value={testFilter}
            onChange={(event) => setTestFilter(event.target.value)}
            placeholder={filterPlaceholderFor(selectedToolchain)}
            className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-workdir`}
              className="text-[11px] font-medium text-[var(--text-secondary)]"
            >
              Working Directory
            </label>
            <input
              id={`${idPrefix}-workdir`}
              type="text"
              value={workingDirectory}
              onChange={(event) => setWorkingDirectory(event.target.value)}
              placeholder=". (workspace root)"
              className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
            />
          </div>

          {selectedToolchain === "cmake" ? (
            <div className="flex flex-col gap-1">
              <label
                htmlFor={`${idPrefix}-cmake-dir`}
                className="text-[11px] font-medium text-[var(--text-secondary)]"
              >
                CMake Build Dir
              </label>
              <input
                id={`${idPrefix}-cmake-dir`}
                type="text"
                value={cmakeBuildDir}
                onChange={(event) => setCmakeBuildDir(event.target.value)}
                placeholder="build"
                className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <label
                htmlFor={`${idPrefix}-args`}
                className="text-[11px] font-medium text-[var(--text-secondary)]"
              >
                Program Arguments
              </label>
              <input
                id={`${idPrefix}-args`}
                type="text"
                value={programArgsText}
                onChange={(event) => setProgramArgsText(event.target.value)}
                placeholder='--port 8080 "arg 2"'
                className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
          )}
        </div>

        {selectedToolchain === "cmake" ? (
          <div className="flex flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-cmake-args`}
              className="text-[11px] font-medium text-[var(--text-secondary)]"
            >
              Program Arguments (for Run)
            </label>
            <input
              id={`${idPrefix}-cmake-args`}
              type="text"
              value={programArgsText}
              onChange={(event) => setProgramArgsText(event.target.value)}
              placeholder="--verbose"
              className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
            />
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-[var(--text-secondary)]">
          {(selectedToolchain === "rust" ||
            selectedToolchain === "dotnet" ||
            selectedToolchain === "cmake") && (
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={release}
                onChange={(event) => setRelease(event.target.checked)}
              />
              <span>Release mode</span>
            </label>
          )}
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={saveBeforeRun}
              onChange={(event) => setSaveBeforeRun(event.target.checked)}
            />
            <span>Save all before run</span>
          </label>
        </div>
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] px-2.5 py-2 text-xs text-red-400"
        >
          {error}
        </p>
      ) : null}

      {snapshot ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-header)] px-2.5 py-1.5">
            <div className="flex items-center gap-1.5">
              {snapshot.status === "running" ? (
                <Icon type="spinner" size={12} className="animate-spin" />
              ) : null}
              <span className="font-semibold uppercase tracking-wide">
                {snapshot.status}
              </span>
              {snapshot.exitCode !== null ? (
                <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                  (exit {snapshot.exitCode})
                </span>
              ) : null}
              <span className="text-[11px] text-[var(--text-secondary)]">
                · {formatDuration(snapshot.durationMs)}
              </span>
            </div>
            {snapshot.status !== "running" ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={clearOutput}
              >
                Clear
              </Button>
            ) : null}
          </div>

          {snapshot.locations.length > 0 ? (
            <div className="space-y-1 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] p-2">
              <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                Reported Locations ({snapshot.locations.length})
              </p>
              <ul className="max-h-36 space-y-1 overflow-y-auto">
                {snapshot.locations.map((loc, idx) => (
                  <li key={`${loc.file}:${loc.line}:${loc.column}:${idx}`}>
                    <button
                      type="button"
                      onClick={() => onNavigateLocation(loc)}
                      className="flex w-full flex-col items-start rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 text-left hover:border-[var(--accent-primary)]"
                    >
                      <span className="font-mono text-[11px] font-medium text-[var(--text-primary)]">
                        [{loc.severity}] {loc.file}:{loc.line}:{loc.column}
                      </span>
                      <span className="w-full truncate font-mono text-[10px] text-[var(--text-secondary)]">
                        {loc.message}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <pre
            aria-label="Execution console output"
            className="min-h-[160px] flex-1 overflow-auto rounded-md border border-[var(--border-default)] bg-[var(--surface-header)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap"
          >
            {snapshot.output}
          </pre>
        </div>
      ) : null}
    </section>
  );
}
