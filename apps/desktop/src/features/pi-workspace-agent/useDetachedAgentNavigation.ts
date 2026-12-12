import type {
  DetachedAgentNavigationPort,
  DetachedAgentNavigationRequest,
  DetachedAgentNavigationResult,
} from "@ide/web-core/ports";
import { isNormalizedWorkspaceRelativePath } from "@ide/web-core";
import { useEffect, useRef, useState } from "react";
import type { WorkspaceContextSnapshot } from "../workspace/useWorkspaceController";

interface Dependencies {
  port: DetachedAgentNavigationPort;
  workspaceId: string | null;
  generation: number;
  ready: boolean;
  getContext(): WorkspaceContextSnapshot;
  switchWorkspace(id: string): Promise<void>;
  validateRange(request: DetachedAgentNavigationRequest): Promise<boolean>;
  navigate(
    request: DetachedAgentNavigationRequest,
    current: () => boolean,
    signal: AbortSignal,
    beforeReveal: () => Promise<boolean>,
  ): Promise<boolean>;
}

interface Attempt {
  id: string;
  request: DetachedAgentNavigationRequest;
  deadline: number;
  timer: ReturnType<typeof setTimeout>;
}

/** Routes a detached view's request through the main workspace and editor authorities. */
export function useDetachedAgentNavigation(dependencies: Dependencies): void {
  const latest = useRef(dependencies);
  latest.current = dependencies;
  const active = useRef<Attempt | null>(null);
  const [pending, setPending] = useState<Attempt | null>(null);

  useEffect(() => {
    let alive = true;
    let unsubscribe: (() => void) | undefined;
    const finish = (attempt: Attempt, result: DetachedAgentNavigationResult) => {
      if (active.current !== attempt) return;
      active.current = null;
      clearTimeout(attempt.timer);
      if (alive) setPending(null);
      void dependencies.port.complete(attempt.id, result).catch(() => undefined);
    };
    const receive = async (id: string) => {
      let request: DetachedAgentNavigationRequest;
      const claimStarted = performance.now();
      try {
        request = await dependencies.port.claim(id);
      } catch {
        void dependencies.port.complete(id, "unavailable").catch(() => undefined);
        return;
      }
      if (!alive || active.current) {
        void dependencies.port.complete(id, "blocked").catch(() => undefined);
        return;
      }
      const deadline = claimStarted + request.remainingMs;
      const duration = Math.max(0, deadline - performance.now());
      const attempt: Attempt = {
        id,
        request,
        deadline,
        timer: setTimeout(() => finish(attempt, "unavailable"), duration),
      };
      active.current = attempt;
      if (!isNormalizedWorkspaceRelativePath(request.path) || duration === 0) {
        finish(attempt, "unavailable");
        return;
      }
      try {
        const context = latest.current.getContext();
        if (context.isSwitching || context.isMetadataLoading) throw new Error("Workspace busy");
        if (context.workspaceId !== request.workspaceId)
          await latest.current.switchWorkspace(request.workspaceId);
        if (alive && active.current === attempt) setPending(attempt);
      } catch {
        finish(attempt, "blocked");
      }
    };
    void dependencies.port
      .subscribe((id) => void receive(id))
      .then((remove) => {
        if (alive) unsubscribe = remove;
        else remove();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      unsubscribe?.();
      if (active.current) finish(active.current, "unavailable");
    };
  }, [dependencies.port]);

  useEffect(() => {
    if (!pending || !dependencies.ready) return;
    const { request } = pending;
    const context = latest.current.getContext();
    const cancellation = new AbortController();
    const current = () => {
      const now = latest.current.getContext();
      return (
        active.current === pending &&
        !cancellation.signal.aborted &&
        performance.now() < pending.deadline &&
        !now.isSwitching &&
        !now.isMetadataLoading &&
        now.workspaceId === request.workspaceId &&
        now.generation === context.generation
      );
    };
    void (async () => {
      let result: DetachedAgentNavigationResult = "unavailable";
      try {
        if (!current()) return;
        await dependencies.port.validate(pending.id);
        if (!current() || !(await latest.current.validateRange(request)) || !current()) return;
        const beforeReveal = async () => {
          if (!current()) return false;
          await dependencies.port.validate(pending.id);
          return current();
        };
        if ((await latest.current.navigate(request, current, cancellation.signal, beforeReveal)) && current())
          result = "opened";
      } finally {
        if (active.current === pending) {
          active.current = null;
          clearTimeout(pending.timer);
          setPending(null);
          await dependencies.port.complete(pending.id, result).catch(() => undefined);
        }
      }
    })().catch(() => undefined);
    return () => cancellation.abort();
  }, [
    pending,
    dependencies.port,
    dependencies.ready,
    dependencies.workspaceId,
    dependencies.generation,
  ]);
}
