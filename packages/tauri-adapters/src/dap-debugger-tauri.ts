import type {
  DapDebuggerCapabilities,
  DapDebuggerContext,
  DapLaunchRequest,
  DapSessionSnapshot,
  DapSourceBreakpointInput,
  DapStepKind,
} from "@ide/contracts";
import type { DapDebuggerPort } from "@ide/web-core/ports";
import { invokeTauri } from "./errors";

function ensureCorrelated<T extends DapDebuggerContext>(
  value: unknown,
  context: DapDebuggerContext,
): T {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid DAP debugger response.");
  }
  const record = value as Record<string, unknown>;
  if (
    record.workspaceId !== context.workspaceId ||
    record.generation !== context.generation
  ) {
    throw new Error("Stale DAP debugger response for an inactive workspace generation.");
  }
  return value as T;
}

export class TauriDapDebuggerAdapter implements DapDebuggerPort {
  async getCapabilities(
    context: DapDebuggerContext,
  ): Promise<DapDebuggerCapabilities> {
    const raw = await invokeTauri<unknown>("get_dap_debugger_capabilities", {
      context,
    });
    return ensureCorrelated<DapDebuggerCapabilities>(raw, context);
  }

  async launch(request: DapLaunchRequest): Promise<DapSessionSnapshot> {
    const raw = await invokeTauri<unknown>("launch_dap_debugger", { request });
    return ensureCorrelated<DapSessionSnapshot>(raw, request);
  }

  async getSnapshot(
    context: DapDebuggerContext,
  ): Promise<DapSessionSnapshot | null> {
    const raw = await invokeTauri<unknown>("get_dap_debugger_snapshot", {
      context,
    });
    if (raw === null || raw === undefined) return null;
    return ensureCorrelated<DapSessionSnapshot>(raw, context);
  }

  async control(
    context: DapDebuggerContext,
    sessionId: number,
    action: DapStepKind,
  ): Promise<DapSessionSnapshot> {
    const raw = await invokeTauri<unknown>("control_dap_debugger", {
      context,
      sessionId,
      action,
    });
    return ensureCorrelated<DapSessionSnapshot>(raw, context);
  }

  async selectFrame(
    context: DapDebuggerContext,
    sessionId: number,
    threadId: number,
    frameId: number,
  ): Promise<DapSessionSnapshot> {
    const raw = await invokeTauri<unknown>("select_dap_debugger_frame", {
      context,
      sessionId,
      threadId,
      frameId,
    });
    return ensureCorrelated<DapSessionSnapshot>(raw, context);
  }

  async setBreakpoints(
    context: DapDebuggerContext,
    sessionId: number,
    breakpoints: readonly DapSourceBreakpointInput[],
  ): Promise<DapSessionSnapshot> {
    const raw = await invokeTauri<unknown>("set_dap_debugger_breakpoints", {
      context,
      sessionId,
      breakpoints,
    });
    return ensureCorrelated<DapSessionSnapshot>(raw, context);
  }

  async evaluate(
    context: DapDebuggerContext,
    sessionId: number,
    expression: string,
  ): Promise<DapSessionSnapshot> {
    const raw = await invokeTauri<unknown>("evaluate_dap_debugger_expression", {
      context,
      sessionId,
      expression,
    });
    return ensureCorrelated<DapSessionSnapshot>(raw, context);
  }

  async stop(
    context: DapDebuggerContext,
    sessionId: number,
  ): Promise<DapSessionSnapshot | null> {
    const raw = await invokeTauri<unknown>("stop_dap_debugger", {
      context,
      sessionId,
    });
    if (raw === null || raw === undefined) return null;
    return ensureCorrelated<DapSessionSnapshot>(raw, context);
  }
}
