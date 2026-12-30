// ---------------------------------------------------------------------------
// @ide/contracts – Polyglot Native Build, Test, and Run Execution Contracts
// ---------------------------------------------------------------------------
// Build tools and native language runtimes (Cargo, Python/pytest, Go, .NET,
// CMake/CTest) own compilation, test execution, and application execution.

export type PolyglotToolchainId =
  | "rust"
  | "python"
  | "go"
  | "dotnet"
  | "cmake"
  | "nodejs";
export type PolyglotExecutionAction = "build" | "test" | "run";
export type PolyglotExecutionStatus = "running" | "succeeded" | "failed" | "stopped";

export interface PolyglotExecutionContext {
  readonly workspaceId: string;
  readonly generation: number;
}

export interface PolyglotToolchainCapability {
  readonly id: PolyglotToolchainId;
  readonly label: string;
  readonly available: boolean;
  readonly version: string | null;
  readonly testRunnerAvailable: boolean;
  readonly testRunnerVersion: string | null;
  readonly detectedManifests: readonly string[];
  readonly actions: readonly PolyglotExecutionAction[];
}

export interface PolyglotExecutionCapabilities extends PolyglotExecutionContext {
  readonly toolchains: readonly PolyglotToolchainCapability[];
  readonly recommendedToolchain: PolyglotToolchainId | null;
}

export interface PolyglotExecutionRequest extends PolyglotExecutionContext {
  readonly toolchain: PolyglotToolchainId;
  readonly action: PolyglotExecutionAction;
  /** Optional workspace-relative working directory (empty or "." means workspace root). */
  readonly workingDirectory?: string;
  /** Optional workspace-relative target script, package, project, or executable. */
  readonly target?: string;
  /** Optional test name/pattern filter (cargo test, pytest -k, go test -run, dotnet --filter, ctest -R). */
  readonly testFilter?: string;
  /** Optional CMake build directory relative to workingDirectory (defaults to "build"). */
  readonly cmakeBuildDir?: string;
  /** Build/run in release configuration when supported. */
  readonly release?: boolean;
  /** Optional program arguments passed directly to `run` actions without shell evaluation. */
  readonly programArgs?: readonly string[];
}

export interface PolyglotOutputLocation {
  readonly file: string;
  /** 1-based line number reported by the compiler or test runner. */
  readonly line: number;
  /** 1-based column number reported by the compiler or test runner (defaults to 1). */
  readonly column: number;
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
}

export interface PolyglotExecutionSnapshot extends PolyglotExecutionContext {
  readonly sessionId: number;
  readonly toolchain: PolyglotToolchainId;
  readonly action: PolyglotExecutionAction;
  readonly status: PolyglotExecutionStatus;
  readonly commandDisplay: string;
  readonly workingDirectory: string;
  readonly output: string;
  readonly outputTruncated: boolean;
  readonly exitCode: number | null;
  readonly durationMs: number;
  readonly locations: readonly PolyglotOutputLocation[];
}

export function preferredPolyglotToolchainForFile(
  filePath: string | null | undefined,
): PolyglotToolchainId | null {
  if (!filePath) return null;
  const lower = filePath.toLowerCase();
  const base = lower.split(/[\\/]/).pop() ?? lower;
  if (lower.endsWith(".rs") || base === "cargo.toml" || base === "cargo.lock") {
    return "rust";
  }
  if (
    lower.endsWith(".py") ||
    lower.endsWith(".pyi") ||
    base === "pyproject.toml" ||
    base === "pytest.ini" ||
    base === "setup.py" ||
    base === "requirements.txt"
  ) {
    return "python";
  }
  if (lower.endsWith(".go") || base === "go.mod" || base === "go.sum") {
    return "go";
  }
  if (
    lower.endsWith(".cs") ||
    lower.endsWith(".csx") ||
    lower.endsWith(".csproj") ||
    lower.endsWith(".fsproj") ||
    lower.endsWith(".sln") ||
    lower.endsWith(".slnx")
  ) {
    return "dotnet";
  }
  if (
    base === "cmakelists.txt" ||
    filePath.endsWith(".C") ||
    lower.endsWith(".c") ||
    lower.endsWith(".h") ||
    lower.endsWith(".cc") ||
    lower.endsWith(".cpp") ||
    lower.endsWith(".cxx") ||
    lower.endsWith(".c++") ||
    lower.endsWith(".hh") ||
    lower.endsWith(".hpp") ||
    lower.endsWith(".hxx") ||
    lower.endsWith(".h++") ||
    lower.endsWith(".m") ||
    lower.endsWith(".mm")
  ) {
    return "cmake";
  }
  if (
    lower.endsWith(".ts") ||
    lower.endsWith(".tsx") ||
    lower.endsWith(".mts") ||
    lower.endsWith(".cts") ||
    lower.endsWith(".js") ||
    lower.endsWith(".jsx") ||
    lower.endsWith(".mjs") ||
    lower.endsWith(".cjs") ||
    base === "package.json" ||
    base === "tsconfig.json" ||
    base === "jsconfig.json" ||
    base === "vitest.config.ts" ||
    base === "vitest.config.mts" ||
    base === "vitest.config.js"
  ) {
    return "nodejs";
  }
  return null;
}
