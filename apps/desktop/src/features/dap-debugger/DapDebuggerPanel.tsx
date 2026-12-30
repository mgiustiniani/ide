import { useId, useState } from "react";
import type { DapAdapterKind } from "@ide/contracts";
import { Button, Icon } from "@ide/ui";
import type { DapDebuggerController } from "./useDapDebuggerController";

const ADAPTER_OPTIONS: ReadonlyArray<{ id: DapAdapterKind; label: string }> = [
  { id: "browser-chromium-cdp", label: "Browser Chromium / Chrome / Edge (CDP → DAP)" },
  { id: "nodejs-inspector", label: "Node.js / TypeScript (V8 Inspector DAP)" },
  { id: "native-lldb-gdb", label: "Rust / C / C++ (LLDB / GDB DAP)" },
  { id: "python-debugpy", label: "Python (debugpy)" },
  { id: "go-delve", label: "Go (Delve DAP)" },
  { id: "dotnet-netcoredbg", label: "C# / .NET (NetCoreDbg)" },
];

function programPlaceholderFor(adapter: DapAdapterKind): string {
  switch (adapter) {
    case "browser-chromium-cdp":
      return "http://localhost:5173 or index.html";
    case "native-lldb-gdb":
      return "target/debug/my_app or build/my_app (compile with -g)";
    case "python-debugpy":
      return "app.py";
    case "go-delve":
      return ". or cmd/server/main.go";
    case "dotnet-netcoredbg":
      return "bin/Debug/net10.0/MyApp.dll";
    case "nodejs-inspector":
      return "src/index.ts or app.mjs";
  }
}

export interface DapDebuggerPanelProps {
  controller: DapDebuggerController;
  activeFilePath: string | null;
  activeCursorLine: number | null;
  onOpenLocation(filePath: string, line: number): void;
}

export function DapDebuggerPanel({
  controller,
  activeFilePath,
  activeCursorLine,
  onOpenLocation,
}: DapDebuggerPanelProps) {
  const idPrefix = useId();
  const [evalExpr, setEvalExpr] = useState("");
  const {
    capabilities,
    loadingCapabilities,
    selectedAdapter,
    selectAdapter,
    activeAdapterCapability,
    program,
    setProgram,
    workingDirectory,
    setWorkingDirectory,
    argsText,
    setArgsText,
    stopOnEntry,
    setStopOnEntry,
    breakpoints,
    toggleBreakpoint,
    toggleBreakpointAtCursor,
    clearBreakpoints,
    snapshot,
    isSessionActive,
    busy,
    error,
    refreshCapabilities,
    launch,
    control,
    selectFrame,
    evaluate,
    stop,
  } = controller;

  const isSuspended = snapshot?.status === "suspended";
  const isRunning = snapshot?.status === "running" || snapshot?.status === "starting";
  const canLaunch =
    !busy &&
    !isSessionActive &&
    (activeAdapterCapability ? activeAdapterCapability.available : true);

  return (
    <section
      aria-label="Polyglot DAP Debugger"
      className="flex h-full flex-col gap-3 overflow-y-auto p-3 text-xs text-[var(--text-primary)]"
    >
      <header className="flex items-center justify-between gap-2 border-b border-[var(--border-default)] pb-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Polyglot DAP Debugger
          </h2>
          <p className="truncate text-[11px] text-[var(--text-secondary)]">
            Debug Adapter Protocol · Browser CDP · Node V8 Inspector · LLDB / GDB · debugpy · Delve · NetCoreDbg
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={loadingCapabilities}
          onClick={() => void refreshCapabilities()}
        >
          {loadingCapabilities ? "Probing…" : "Refresh"}
        </Button>
      </header>

      <div className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] p-2.5">
        <div className="flex flex-col gap-1">
          <label
            htmlFor={`${idPrefix}-adapter`}
            className="font-medium text-[var(--text-secondary)]"
          >
            Debug Adapter
          </label>
          <select
            id={`${idPrefix}-adapter`}
            value={selectedAdapter}
            disabled={isSessionActive}
            onChange={(event) => selectAdapter(event.target.value as DapAdapterKind)}
            className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1.5 text-xs text-[var(--text-primary)]"
          >
            {ADAPTER_OPTIONS.map((opt) => {
              const cap = capabilities?.adapters.find((a) => a.id === opt.id);
              const suffix = cap
                ? cap.available
                  ? ` · ${cap.adapterBinary ?? "ready"}`
                  : " · not installed"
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

        {activeAdapterCapability ? (
          <div className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1.5 text-[11px] text-[var(--text-secondary)]">
            {activeAdapterCapability.available ? (
              <p className="font-mono text-[var(--text-primary)]">
                {activeAdapterCapability.adapterBinary} ·{" "}
                {activeAdapterCapability.version ?? "ready"}
              </p>
            ) : (
              <p role="status">
                {activeAdapterCapability.installHint ??
                  `${activeAdapterCapability.label} is not installed on PATH.`}
              </p>
            )}
          </div>
        ) : null}

        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-program`}
              className="text-[11px] font-medium text-[var(--text-secondary)]"
            >
              {selectedAdapter === "browser-chromium-cdp"
                ? "Loopback URL or Workspace HTML"
                : "Program / Binary / Script"}
            </label>
            <div className="flex items-center gap-2">
              {selectedAdapter === "browser-chromium-cdp" &&
              program !== "http://localhost:5173" ? (
                <button
                  type="button"
                  onClick={() => setProgram("http://localhost:5173")}
                  className="text-[11px] text-[var(--accent-primary)] hover:underline"
                >
                  localhost:5173
                </button>
              ) : null}
              {activeFilePath &&
              program !== activeFilePath &&
              (selectedAdapter !== "browser-chromium-cdp" ||
                activeFilePath.toLowerCase().endsWith(".html") ||
                activeFilePath.toLowerCase().endsWith(".htm")) ? (
                <button
                  type="button"
                  onClick={() => setProgram(activeFilePath)}
                  className="text-[11px] text-[var(--accent-primary)] hover:underline"
                >
                  Use active file
                </button>
              ) : null}
            </div>
          </div>
          <input
            id={`${idPrefix}-program`}
            type="text"
            value={program}
            disabled={isSessionActive}
            onChange={(event) => setProgram(event.target.value)}
            placeholder={programPlaceholderFor(selectedAdapter)}
            className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1">
            <label
              htmlFor={`${idPrefix}-cwd`}
              className="text-[11px] font-medium text-[var(--text-secondary)]"
            >
              Working Directory
            </label>
            <input
              id={`${idPrefix}-cwd`}
              type="text"
              value={workingDirectory}
              disabled={isSessionActive}
              onChange={(event) => setWorkingDirectory(event.target.value)}
              placeholder=". (workspace root)"
              className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
            />
          </div>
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
              value={argsText}
              disabled={isSessionActive}
              onChange={(event) => setArgsText(event.target.value)}
              placeholder="--flag value"
              className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={stopOnEntry}
              disabled={isSessionActive}
              onChange={(event) => setStopOnEntry(event.target.checked)}
            />
            <span>Stop on entry</span>
          </label>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={!canLaunch}
              onClick={() => void launch()}
            >
              {busy ? "Launching…" : "Start Debugging"}
            </Button>
            {isSessionActive ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void stop()}
              >
                Stop
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Breakpoints management */}
      <div className="space-y-1.5 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-[var(--text-secondary)]">
            Breakpoints ({breakpoints.length})
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!activeFilePath || !activeCursorLine}
              onClick={toggleBreakpointAtCursor}
              title="Toggle Breakpoint at Active Cursor Line (F9)"
            >
              {activeFilePath && activeCursorLine
                ? `Toggle ${activeFilePath.split("/").pop()}:${activeCursorLine}`
                : "Toggle at Cursor"}
            </Button>
            {breakpoints.length > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={clearBreakpoints}
              >
                Clear
              </Button>
            ) : null}
          </div>
        </div>

        {breakpoints.length > 0 ? (
          <ul className="max-h-28 space-y-1 overflow-y-auto">
            {breakpoints.map((bp) => {
              const verifiedInfo = snapshot?.breakpoints.find(
                (v) => v.file === bp.file && v.line === bp.line,
              );
              return (
                <li
                  key={`${bp.file}:${bp.line}`}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1"
                >
                  <button
                    type="button"
                    onClick={() => onOpenLocation(bp.file, bp.line)}
                    className="min-w-0 flex-1 truncate text-left font-mono text-[11px] text-[var(--text-primary)] hover:underline"
                  >
                    {bp.file}:{bp.line}
                    {verifiedInfo ? (
                      <span className="ml-1.5 text-[10px] text-[var(--text-secondary)]">
                        ({verifiedInfo.verified ? "verified" : verifiedInfo.message ?? "pending"})
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove breakpoint ${bp.file}:${bp.line}`}
                    onClick={() => toggleBreakpoint(bp.file, bp.line)}
                    className="px-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-[11px] text-[var(--text-secondary)]">
            Place the cursor in a source file and press <code>F9</code> (or click Toggle) to set a line breakpoint.
          </p>
        )}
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
          <div className="space-y-2 rounded-md border border-[var(--border-default)] bg-[var(--surface-header)] p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {isRunning ? (
                  <Icon type="spinner" size={12} className="animate-spin" />
                ) : null}
                <span className="font-semibold uppercase tracking-wide">
                  {snapshot.status}
                </span>
                {snapshot.stoppedReason ? (
                  <span className="rounded border border-[var(--border-default)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                    {snapshot.stoppedReason}
                  </span>
                ) : null}
                {snapshot.exitCode !== null ? (
                  <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                    (exit {snapshot.exitCode})
                  </span>
                ) : null}
              </div>
              <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                {snapshot.adapterName}
              </span>
            </div>

            {isSessionActive ? (
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={!isSuspended}
                  onClick={() => void control("continue")}
                  title="Continue (F5)"
                >
                  Continue
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!isRunning}
                  onClick={() => void control("pause")}
                  title="Pause execution"
                >
                  Pause
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!isSuspended}
                  onClick={() => void control("stepOver")}
                  title="Step Over (F10)"
                >
                  Step Over
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!isSuspended}
                  onClick={() => void control("stepIn")}
                  title="Step Into (F11)"
                >
                  Step Into
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!isSuspended}
                  onClick={() => void control("stepOut")}
                  title="Step Out (Shift+F11)"
                >
                  Step Out
                </Button>
              </div>
            ) : null}
          </div>

          {isSuspended && snapshot.frames.length > 0 ? (
            <div className="space-y-1 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] p-2">
              <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                Call Stack ({snapshot.frames.length})
              </p>
              <ul className="max-h-32 space-y-1 overflow-y-auto">
                {snapshot.frames.map((frame, idx) => {
                  const selected = frame.id === snapshot.selectedFrameId;
                  return (
                    <li key={`${frame.id}:${idx}`}>
                      <button
                        type="button"
                        onClick={() => void selectFrame(frame)}
                        className={`flex w-full items-center justify-between gap-2 rounded border px-2 py-1 text-left font-mono text-[11px] ${
                          selected
                            ? "border-[var(--accent-primary)] bg-[var(--surface-header)]"
                            : "border-[var(--border-default)] bg-[var(--surface-header)] opacity-85 hover:opacity-100"
                        }`}
                      >
                        <span className="truncate font-medium">
                          #{idx} {frame.name}
                        </span>
                        <span className="shrink-0 text-[10px] text-[var(--text-secondary)]">
                          {frame.file && frame.line
                            ? `${frame.file}:${frame.line}`
                            : "external"}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {isSuspended ? (
            <div className="space-y-1.5 rounded-md border border-[var(--border-default)] bg-[var(--surface-panel)] p-2">
              <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                Variables ({snapshot.variables.length})
              </p>
              {snapshot.variables.length > 0 ? (
                <ul className="max-h-36 space-y-1 overflow-y-auto font-mono text-[11px]">
                  {snapshot.variables.map((v, idx) => (
                    <li
                      key={`${v.scope}:${v.name}:${idx}`}
                      className="flex items-baseline justify-between gap-2 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1"
                    >
                      <span className="font-medium text-[var(--text-primary)]">
                        {v.name}
                        {v.type ? (
                          <span className="ml-1 text-[10px] text-[var(--text-secondary)]">
                            : {v.type}
                          </span>
                        ) : null}
                      </span>
                      <span className="truncate text-[var(--text-secondary)]">
                        {v.value}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11px] text-[var(--text-secondary)]">
                  No local variables in the selected frame.
                </p>
              )}

              <div className="flex items-center gap-1.5 pt-1">
                <input
                  type="text"
                  value={evalExpr}
                  onChange={(event) => setEvalExpr(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && evalExpr.trim()) {
                      event.preventDefault();
                      void evaluate(evalExpr);
                    }
                  }}
                  placeholder="Evaluate expression (Enter)…"
                  aria-label="Evaluate debugger expression"
                  className="min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)]"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!evalExpr.trim()}
                  onClick={() => void evaluate(evalExpr)}
                >
                  Eval
                </Button>
              </div>
              {snapshot.lastEvaluation ? (
                <p className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2 py-1 font-mono text-[11px]">
                  <span className="text-[var(--text-secondary)]">
                    {snapshot.lastEvaluation.expression} ={" "}
                  </span>
                  {snapshot.lastEvaluation.error ? (
                    <span className="text-red-400">
                      {snapshot.lastEvaluation.error}
                    </span>
                  ) : (
                    <span className="text-[var(--text-primary)]">
                      {snapshot.lastEvaluation.result}
                    </span>
                  )}
                </p>
              ) : null}
            </div>
          ) : null}

          {snapshot.output ? (
            <pre
              aria-label="DAP console output"
              className="max-h-36 overflow-auto rounded-md border border-[var(--border-default)] bg-[var(--surface-header)] p-2 font-mono text-[11px] text-[var(--text-primary)] whitespace-pre-wrap"
            >
              {snapshot.output}
            </pre>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
