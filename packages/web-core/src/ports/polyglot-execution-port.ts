import type {
  PolyglotExecutionCapabilities,
  PolyglotExecutionContext,
  PolyglotExecutionRequest,
  PolyglotExecutionSnapshot,
} from "@ide/contracts";

/**
 * Provider-neutral port for workspace-scoped native build, test, and run
 * toolchains (Cargo/Rust, Python/pytest, Go, .NET, CMake/CTest).
 */
export interface PolyglotExecutionPort {
  getCapabilities(
    context: PolyglotExecutionContext,
  ): Promise<PolyglotExecutionCapabilities>;
  start(request: PolyglotExecutionRequest): Promise<PolyglotExecutionSnapshot>;
  getSnapshot(
    context: PolyglotExecutionContext,
  ): Promise<PolyglotExecutionSnapshot | null>;
  stop(
    context: PolyglotExecutionContext,
    sessionId: number,
  ): Promise<PolyglotExecutionSnapshot | null>;
}
