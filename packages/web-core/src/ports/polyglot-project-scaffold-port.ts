import type {
  PolyglotProjectScaffoldRequest,
  PolyglotProjectScaffoldResult,
} from "@ide/contracts";

/**
 * Provider-neutral port for creating workspace-confined starter projects for
 * Rust (Cargo), Python (pyproject.toml + pytest), Go (go.mod), .NET (SDK csproj),
 * and C/C++ (CMake + CTest).
 */
export interface PolyglotProjectScaffoldPort {
  createProject(
    request: PolyglotProjectScaffoldRequest,
  ): Promise<PolyglotProjectScaffoldResult>;
}
