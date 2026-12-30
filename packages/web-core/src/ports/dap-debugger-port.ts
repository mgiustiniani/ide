import type {
  DapDebuggerCapabilities,
  DapDebuggerContext,
  DapLaunchRequest,
  DapSessionSnapshot,
  DapSourceBreakpointInput,
  DapStepKind,
} from "@ide/contracts";

/**
 * Provider-neutral port for workspace-scoped Debug Adapter Protocol (DAP)
 * debugging across Rust/C/C++ (LLDB / GDB DAP), Python (debugpy), Go (Delve),
 * and .NET (netcoredbg).
 */
export interface DapDebuggerPort {
  getCapabilities(context: DapDebuggerContext): Promise<DapDebuggerCapabilities>;
  launch(request: DapLaunchRequest): Promise<DapSessionSnapshot>;
  getSnapshot(context: DapDebuggerContext): Promise<DapSessionSnapshot | null>;
  control(
    context: DapDebuggerContext,
    sessionId: number,
    action: DapStepKind,
  ): Promise<DapSessionSnapshot>;
  selectFrame(
    context: DapDebuggerContext,
    sessionId: number,
    threadId: number,
    frameId: number,
  ): Promise<DapSessionSnapshot>;
  setBreakpoints(
    context: DapDebuggerContext,
    sessionId: number,
    breakpoints: readonly DapSourceBreakpointInput[],
  ): Promise<DapSessionSnapshot>;
  evaluate(
    context: DapDebuggerContext,
    sessionId: number,
    expression: string,
  ): Promise<DapSessionSnapshot>;
  stop(
    context: DapDebuggerContext,
    sessionId: number,
  ): Promise<DapSessionSnapshot | null>;
}
