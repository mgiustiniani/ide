import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  preferredDapAdapterForFile,
  type DapAdapterCapability,
  type DapAdapterKind,
  type DapDebuggerCapabilities,
  type DapSessionSnapshot,
  type DapSourceBreakpointInput,
  type DapStackFrameInfo,
  type DapStepKind,
} from "@ide/contracts";
import type { DapDebuggerPort } from "@ide/web-core/ports";
import { tokenizeProgramArguments } from "../polyglot-execution/usePolyglotExecutionController";

export interface UseDapDebuggerControllerOptions {
  port: DapDebuggerPort;
  workspaceId: string | null;
  generation: number;
  activeFilePath: string | null;
  activeCursorLine: number | null;
  enabled: boolean;
  prepareSaveAll?: () => Promise<unknown>;
  onRevealSourceLocation?: (filePath: string, line: number, column?: number) => void;
  getWorkspaceContext: () => {
    workspaceId: string | null;
    generation: number;
    isSwitching: boolean;
    isMetadataLoading: boolean;
  };
}

export function useDapDebuggerController(options: UseDapDebuggerControllerOptions) {
  const {
    port,
    workspaceId,
    generation,
    activeFilePath,
    activeCursorLine,
    enabled,
    prepareSaveAll,
    getWorkspaceContext,
  } = options;

  const [capabilities, setCapabilities] = useState<DapDebuggerCapabilities | null>(null);
  const [loadingCapabilities, setLoadingCapabilities] = useState(false);
  const [selectedAdapter, setSelectedAdapter] = useState<DapAdapterKind>("native-lldb-gdb");
  const [userPinnedAdapter, setUserPinnedAdapter] = useState(false);
  const [program, setProgram] = useState("");
  const [workingDirectory, setWorkingDirectory] = useState("");
  const [argsText, setArgsText] = useState("");
  const [stopOnEntry, setStopOnEntry] = useState(false);
  const [breakpoints, setBreakpoints] = useState<readonly DapSourceBreakpointInput[]>([]);
  const [snapshot, setSnapshot] = useState<DapSessionSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const latest = useRef(options);
  latest.current = options;
  const lastRevealedStopKey = useRef<string | null>(null);

  useEffect(() => {
    setCapabilities(null);
    setSnapshot(null);
    setBreakpoints([]);
    setProgram("");
    setWorkingDirectory("");
    setArgsText("");
    setError(null);
    setBusy(false);
    setUserPinnedAdapter(false);
    lastRevealedStopKey.current = null;
  }, [workspaceId, generation]);

  const refreshCapabilities = useCallback(async () => {
    if (!workspaceId) return;
    const snap = latest.current.getWorkspaceContext();
    if (snap.isSwitching || snap.workspaceId !== workspaceId || snap.generation !== generation) {
      return;
    }
    setLoadingCapabilities(true);
    try {
      const caps = await port.getCapabilities({ workspaceId, generation });
      const after = latest.current.getWorkspaceContext();
      if (!after.isSwitching && after.workspaceId === workspaceId && after.generation === generation) {
        setCapabilities(caps);
      }
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
          : "Could not inspect DAP debug adapters.",
      );
    } finally {
      setLoadingCapabilities(false);
    }
  }, [generation, port, workspaceId]);

  useEffect(() => {
    if (enabled && workspaceId && !capabilities && !loadingCapabilities) {
      void refreshCapabilities();
    }
  }, [capabilities, enabled, loadingCapabilities, refreshCapabilities, workspaceId]);

  useEffect(() => {
    if (userPinnedAdapter) return;
    const fromFile = preferredDapAdapterForFile(activeFilePath);
    if (fromFile) {
      setSelectedAdapter(fromFile);
      return;
    }
    if (capabilities?.recommendedAdapter) {
      setSelectedAdapter(capabilities.recommendedAdapter);
    }
  }, [activeFilePath, capabilities, userPinnedAdapter]);

  const selectAdapter = useCallback((adapter: DapAdapterKind) => {
    setSelectedAdapter(adapter);
    setUserPinnedAdapter(true);
    setError(null);
  }, []);

  const isSessionActive =
    snapshot !== null &&
    (snapshot.status === "starting" ||
      snapshot.status === "running" ||
      snapshot.status === "suspended");

  useEffect(() => {
    if (!workspaceId || !isSessionActive) return;
    let cancelled = false;
    const timer = globalThis.setInterval(() => {
      if (cancelled) return;
      const ctx = latest.current.getWorkspaceContext();
      if (ctx.isSwitching || ctx.workspaceId !== workspaceId || ctx.generation !== generation) {
        return;
      }
      void port
        .getSnapshot({ workspaceId, generation })
        .then((next) => {
          if (!cancelled && next) {
            setSnapshot(next);
          }
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      cancelled = true;
      globalThis.clearInterval(timer);
    };
  }, [generation, isSessionActive, port, workspaceId]);

  // Automatically reveal top workspace frame when session suspends at a new frame
  useEffect(() => {
    if (!snapshot || snapshot.status !== "suspended") {
      lastRevealedStopKey.current = null;
      return;
    }
    const frame: DapStackFrameInfo | undefined =
      snapshot.frames.find((f) => f.id === snapshot.selectedFrameId && f.file && f.line) ??
      snapshot.frames.find((f) => f.file && f.line);
    if (!frame || !frame.file || !frame.line) return;
    const stopKey = `${snapshot.sessionId}:${frame.id}:${frame.file}:${frame.line}`;
    if (lastRevealedStopKey.current === stopKey) return;
    lastRevealedStopKey.current = stopKey;
    latest.current.onRevealSourceLocation?.(
      frame.file,
      frame.line,
      frame.column ?? 1,
    );
  }, [snapshot]);

  const syncLiveBreakpoints = useCallback(
    async (nextBps: readonly DapSourceBreakpointInput[]) => {
      if (!workspaceId || !snapshot || !isSessionActive) return;
      try {
        const updated = await port.setBreakpoints(
          { workspaceId, generation },
          snapshot.sessionId,
          nextBps,
        );
        setSnapshot(updated);
      } catch {
        // Ignore transient sync error if debuggee already exited
      }
    },
    [generation, isSessionActive, port, snapshot, workspaceId],
  );

  const toggleBreakpoint = useCallback(
    (file: string, line: number) => {
      if (!file || line < 1) return;
      setBreakpoints((prev) => {
        const exists = prev.some((bp) => bp.file === file && bp.line === line);
        const next = exists
          ? prev.filter((bp) => !(bp.file === file && bp.line === line))
          : [...prev, { file, line }].sort(
              (a, b) => a.file.localeCompare(b.file) || a.line - b.line,
            );
        void syncLiveBreakpoints(next);
        return next;
      });
    },
    [syncLiveBreakpoints],
  );

  const toggleBreakpointAtCursor = useCallback(() => {
    if (!activeFilePath || !activeCursorLine) return;
    toggleBreakpoint(activeFilePath, activeCursorLine);
  }, [activeCursorLine, activeFilePath, toggleBreakpoint]);

  const clearBreakpoints = useCallback(() => {
    setBreakpoints([]);
    void syncLiveBreakpoints([]);
  }, [syncLiveBreakpoints]);

  const launch = useCallback(async () => {
    if (!workspaceId) return;
    const ctx = getWorkspaceContext();
    if (
      ctx.isSwitching ||
      ctx.isMetadataLoading ||
      ctx.workspaceId !== workspaceId ||
      ctx.generation !== generation
    ) {
      return;
    }

    let effectiveProgram = program.trim();
    if (
      !effectiveProgram &&
      (selectedAdapter === "python-debugpy" || selectedAdapter === "go-delve") &&
      activeFilePath
    ) {
      effectiveProgram = activeFilePath;
    } else if (
      !effectiveProgram &&
      selectedAdapter === "browser-chromium-cdp" &&
      activeFilePath &&
      (activeFilePath.toLowerCase().endsWith(".html") ||
        activeFilePath.toLowerCase().endsWith(".htm"))
    ) {
      effectiveProgram = activeFilePath;
    }
    if (!effectiveProgram) {
      setError(
        selectedAdapter === "browser-chromium-cdp"
          ? "Enter a loopback dev-server URL (for example `http://localhost:5173`) or workspace-relative `.html` file to debug."
          : "Enter the workspace-relative binary or script path to debug (for example `build/my_app`, `target/debug/my_app`, or `app.py`).",
      );
      return;
    }

    setBusy(true);
    setError(null);
    lastRevealedStopKey.current = null;
    try {
      if (prepareSaveAll) {
        await prepareSaveAll();
      }
      const started = await port.launch({
        workspaceId,
        generation,
        adapter: selectedAdapter,
        program: effectiveProgram,
        workingDirectory: workingDirectory.trim() || undefined,
        args: argsText.trim() ? tokenizeProgramArguments(argsText) : undefined,
        stopOnEntry,
        breakpoints,
      });
      setSnapshot(started);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
          : "Could not start DAP debug session.",
      );
    } finally {
      setBusy(false);
    }
  }, [
    activeFilePath,
    argsText,
    breakpoints,
    generation,
    getWorkspaceContext,
    port,
    prepareSaveAll,
    program,
    selectedAdapter,
    stopOnEntry,
    workingDirectory,
    workspaceId,
  ]);

  const control = useCallback(
    async (action: DapStepKind) => {
      if (!workspaceId || !snapshot) return;
      setError(null);
      try {
        const next = await port.control(
          { workspaceId, generation },
          snapshot.sessionId,
          action,
        );
        setSnapshot(next);
      } catch (reason) {
        setError(
          reason instanceof Error
            ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
            : `DAP ${action} failed.`,
        );
      }
    },
    [generation, port, snapshot, workspaceId],
  );

  const selectFrame = useCallback(
    async (frame: DapStackFrameInfo) => {
      if (!workspaceId || !snapshot) return;
      if (frame.file && frame.line) {
        latest.current.onRevealSourceLocation?.(
          frame.file,
          frame.line,
          frame.column ?? 1,
        );
      }
      const tid = snapshot.activeThreadId ?? snapshot.threads[0]?.id ?? 1;
      try {
        const next = await port.selectFrame(
          { workspaceId, generation },
          snapshot.sessionId,
          tid,
          frame.id,
        );
        setSnapshot(next);
      } catch {
        // Ignore if session resumed concurrently
      }
    },
    [generation, port, snapshot, workspaceId],
  );

  const evaluate = useCallback(
    async (expression: string) => {
      if (!workspaceId || !snapshot || !expression.trim()) return;
      setError(null);
      try {
        const next = await port.evaluate(
          { workspaceId, generation },
          snapshot.sessionId,
          expression,
        );
        setSnapshot(next);
      } catch (reason) {
        setError(
          reason instanceof Error
            ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
            : "Expression evaluation failed.",
        );
      }
    },
    [generation, port, snapshot, workspaceId],
  );

  const stop = useCallback(async () => {
    if (!workspaceId || !snapshot) return;
    setError(null);
    try {
      const next = await port.stop(
        { workspaceId, generation },
        snapshot.sessionId,
      );
      if (next) setSnapshot(next);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
          : "Could not stop DAP session.",
      );
    }
  }, [generation, port, snapshot, workspaceId]);

  const activeAdapterCapability: DapAdapterCapability | null = useMemo(
    () =>
      capabilities?.adapters.find((a) => a.id === selectedAdapter) ?? null,
    [capabilities, selectedAdapter],
  );

  const taskLabel = isSessionActive
    ? snapshot?.status === "suspended"
      ? `DAP paused (${snapshot.program})`
      : `Debugging ${snapshot?.program ?? program}…`
    : null;

  return {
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
    taskLabel,
    refreshCapabilities,
    launch,
    control,
    selectFrame,
    evaluate,
    stop,
  };
}

export type DapDebuggerController = ReturnType<typeof useDapDebuggerController>;
