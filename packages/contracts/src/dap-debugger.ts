// ---------------------------------------------------------------------------
// @ide/contracts – Polyglot Debug Adapter Protocol (DAP) Contracts
// ---------------------------------------------------------------------------

export type DapAdapterKind =
  | "native-lldb-gdb"
  | "python-debugpy"
  | "go-delve"
  | "dotnet-netcoredbg"
  | "nodejs-inspector"
  | "browser-chromium-cdp";

export type DapSessionStatus =
  | "starting"
  | "running"
  | "suspended"
  | "terminated"
  | "failed";

export type DapStepKind =
  | "continue"
  | "pause"
  | "stepOver"
  | "stepIn"
  | "stepOut";

export interface DapDebuggerContext {
  readonly workspaceId: string;
  readonly generation: number;
}

export interface DapAdapterCapability {
  readonly id: DapAdapterKind;
  readonly label: string;
  readonly languages: readonly string[];
  readonly available: boolean;
  readonly adapterBinary: string | null;
  readonly version: string | null;
  readonly installHint: string | null;
}

export interface DapDebuggerCapabilities extends DapDebuggerContext {
  readonly adapters: readonly DapAdapterCapability[];
  readonly recommendedAdapter: DapAdapterKind | null;
}

export interface DapSourceBreakpointInput {
  /** Workspace-relative file path. */
  readonly file: string;
  /** 1-based line number. */
  readonly line: number;
  readonly condition?: string;
}

export interface DapVerifiedBreakpoint {
  readonly file: string;
  readonly line: number;
  readonly verified: boolean;
  readonly message: string | null;
}

export interface DapThreadInfo {
  readonly id: number;
  readonly name: string;
}

export interface DapStackFrameInfo {
  readonly id: number;
  readonly name: string;
  /** Workspace-relative path when inside workspace, or null for external/runtime frames. */
  readonly file: string | null;
  readonly line: number | null;
  readonly column: number | null;
}

export interface DapVariableInfo {
  readonly scope: string;
  readonly name: string;
  readonly type: string | null;
  readonly value: string;
  readonly variablesReference: number;
}

export interface DapLaunchRequest extends DapDebuggerContext {
  readonly adapter: DapAdapterKind;
  /** Workspace-relative executable, Python script, Go package/binary, or .NET dll. */
  readonly program: string;
  readonly workingDirectory?: string;
  readonly args?: readonly string[];
  readonly stopOnEntry?: boolean;
  readonly breakpoints: readonly DapSourceBreakpointInput[];
}

export interface DapEvaluationSummary {
  readonly expression: string;
  readonly result: string | null;
  readonly error: string | null;
}

export interface DapSessionSnapshot extends DapDebuggerContext {
  readonly sessionId: number;
  readonly adapter: DapAdapterKind;
  readonly adapterName: string;
  readonly program: string;
  readonly status: DapSessionStatus;
  readonly stoppedReason: string | null;
  readonly activeThreadId: number | null;
  readonly selectedFrameId: number | null;
  readonly threads: readonly DapThreadInfo[];
  readonly frames: readonly DapStackFrameInfo[];
  readonly variables: readonly DapVariableInfo[];
  readonly breakpoints: readonly DapVerifiedBreakpoint[];
  readonly output: string;
  readonly outputTruncated: boolean;
  readonly exitCode: number | null;
  readonly error: string | null;
  readonly lastEvaluation: DapEvaluationSummary | null;
}

export function preferredDapAdapterForFile(
  filePath: string | null | undefined,
): DapAdapterKind | null {
  if (!filePath) return null;
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".py")) return "python-debugpy";
  if (lower.endsWith(".go") || lower.endsWith("go.mod")) return "go-delve";
  if (lower.endsWith(".cs") || lower.endsWith(".csproj")) {
    return "dotnet-netcoredbg";
  }
  if (
    lower.endsWith(".rs") ||
    lower.endsWith("cargo.toml") ||
    filePath.endsWith(".C") ||
    lower.endsWith(".c") ||
    lower.endsWith(".h") ||
    lower.endsWith(".cc") ||
    lower.endsWith(".cpp") ||
    lower.endsWith(".cxx") ||
    lower.endsWith(".hpp") ||
    lower.endsWith(".hxx") ||
    lower.endsWith(".m") ||
    lower.endsWith(".mm") ||
    lower.endsWith("cmakelists.txt")
  ) {
    return "native-lldb-gdb";
  }
  if (
    lower.endsWith(".html") ||
    lower.endsWith(".htm") ||
    lower.endsWith(".vue") ||
    lower.endsWith(".svelte")
  ) {
    return "browser-chromium-cdp";
  }
  if (
    lower.endsWith(".ts") ||
    lower.endsWith(".tsx") ||
    lower.endsWith(".mts") ||
    lower.endsWith(".cts") ||
    lower.endsWith(".js") ||
    lower.endsWith(".jsx") ||
    lower.endsWith(".mjs") ||
    lower.endsWith(".cjs")
  ) {
    return "nodejs-inspector";
  }
  return null;
}
