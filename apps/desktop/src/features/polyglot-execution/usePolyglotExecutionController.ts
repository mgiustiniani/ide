import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  preferredPolyglotToolchainForFile,
  type PolyglotExecutionAction,
  type PolyglotExecutionCapabilities,
  type PolyglotExecutionSnapshot,
  type PolyglotOutputLocation,
  type PolyglotToolchainCapability,
  type PolyglotToolchainId,
} from "@ide/contracts";
import type { ProblemItem } from "@ide/ui";
import type { PolyglotExecutionPort } from "@ide/web-core/ports";

export function tokenizeProgramArguments(raw: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (const ch of raw) {
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

export interface UsePolyglotExecutionControllerOptions {
  port: PolyglotExecutionPort;
  workspaceId: string | null;
  generation: number;
  activeFilePath: string | null;
  enabled: boolean;
  prepareSaveAll?: () => Promise<unknown>;
  getWorkspaceContext: () => {
    workspaceId: string | null;
    generation: number;
    isSwitching: boolean;
    isMetadataLoading: boolean;
  };
}

export function usePolyglotExecutionController(
  options: UsePolyglotExecutionControllerOptions,
) {
  const {
    port,
    workspaceId,
    generation,
    activeFilePath,
    enabled,
    prepareSaveAll,
    getWorkspaceContext,
  } = options;

  const [capabilities, setCapabilities] = useState<PolyglotExecutionCapabilities | null>(null);
  const [isLoadingCapabilities, setIsLoadingCapabilities] = useState(false);
  const [selectedToolchain, setSelectedToolchain] = useState<PolyglotToolchainId>("rust");
  const [userPinnedToolchain, setUserPinnedToolchain] = useState(false);
  const [workingDirectory, setWorkingDirectory] = useState("");
  const [target, setTarget] = useState("");
  const [testFilter, setTestFilter] = useState("");
  const [cmakeBuildDir, setCmakeBuildDir] = useState("build");
  const [release, setRelease] = useState(false);
  const [programArgsText, setProgramArgsText] = useState("");
  const [saveBeforeRun, setSaveBeforeRun] = useState(true);
  const [snapshot, setSnapshot] = useState<PolyglotExecutionSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    setCapabilities(null);
    setSnapshot(null);
    setError(null);
    setStarting(false);
    setUserPinnedToolchain(false);
    setWorkingDirectory("");
    setTarget("");
    setTestFilter("");
  }, [workspaceId, generation]);

  const refreshCapabilities = useCallback(async () => {
    if (!workspaceId) return;
    const snap = latest.current.getWorkspaceContext();
    if (
      snap.isSwitching ||
      snap.workspaceId !== workspaceId ||
      snap.generation !== generation
    ) {
      return;
    }
    setIsLoadingCapabilities(true);
    try {
      const caps = await port.getCapabilities({ workspaceId, generation });
      const after = latest.current.getWorkspaceContext();
      if (
        !after.isSwitching &&
        after.workspaceId === workspaceId &&
        after.generation === generation
      ) {
        setCapabilities(caps);
      }
    } catch (reason) {
      const after = latest.current.getWorkspaceContext();
      if (
        !after.isSwitching &&
        after.workspaceId === workspaceId &&
        after.generation === generation
      ) {
        setError(
          reason instanceof Error
            ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
            : "Could not inspect polyglot toolchains.",
        );
      }
    } finally {
      setIsLoadingCapabilities(false);
    }
  }, [generation, port, workspaceId]);

  useEffect(() => {
    if (enabled && workspaceId && !capabilities && !isLoadingCapabilities) {
      void refreshCapabilities();
    }
  }, [capabilities, enabled, isLoadingCapabilities, refreshCapabilities, workspaceId]);

  useEffect(() => {
    if (userPinnedToolchain) return;
    const fromActive = preferredPolyglotToolchainForFile(activeFilePath);
    if (fromActive) {
      const matching = capabilities?.toolchains.find((t) => t.id === fromActive);
      if (!capabilities || matching?.available) {
        setSelectedToolchain(fromActive);
        return;
      }
    }
    if (capabilities?.recommendedToolchain) {
      setSelectedToolchain(capabilities.recommendedToolchain);
    }
  }, [activeFilePath, capabilities, userPinnedToolchain]);

  const selectToolchain = useCallback((toolchain: PolyglotToolchainId) => {
    setSelectedToolchain(toolchain);
    setUserPinnedToolchain(true);
    setError(null);
  }, []);

  const isRunning = starting || snapshot?.status === "running";

  useEffect(() => {
    if (!workspaceId || snapshot?.status !== "running") return;
    let cancelled = false;
    const timer = globalThis.setInterval(() => {
      if (cancelled) return;
      const ctx = latest.current.getWorkspaceContext();
      if (
        ctx.isSwitching ||
        ctx.workspaceId !== workspaceId ||
        ctx.generation !== generation
      ) {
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
  }, [generation, port, snapshot?.sessionId, snapshot?.status, workspaceId]);

  const execute = useCallback(
    async (
      action: PolyglotExecutionAction,
      overrideToolchain?: PolyglotToolchainId,
    ) => {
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

      const effectiveToolchain = overrideToolchain ?? selectedToolchain;
      if (overrideToolchain && overrideToolchain !== selectedToolchain) {
        setSelectedToolchain(overrideToolchain);
      }

      setError(null);
      setStarting(true);
      try {
        if (saveBeforeRun && prepareSaveAll) {
          await prepareSaveAll();
        }
        const afterSave = getWorkspaceContext();
        if (
          afterSave.isSwitching ||
          afterSave.workspaceId !== workspaceId ||
          afterSave.generation !== generation
        ) {
          return;
        }

        let effectiveTarget = target.trim() || undefined;
        if (
          !effectiveTarget &&
          effectiveToolchain === "python" &&
          action === "run" &&
          activeFilePath?.toLowerCase().endsWith(".py")
        ) {
          effectiveTarget = activeFilePath;
        }

        const started = await port.start({
          workspaceId,
          generation,
          toolchain: effectiveToolchain,
          action,
          workingDirectory: workingDirectory.trim() || undefined,
          target: effectiveTarget,
          testFilter: testFilter.trim() || undefined,
          cmakeBuildDir:
            effectiveToolchain === "cmake"
              ? cmakeBuildDir.trim() || "build"
              : undefined,
          release,
          programArgs:
            action === "run" && programArgsText.trim()
              ? tokenizeProgramArguments(programArgsText)
              : undefined,
        });
        const afterStart = getWorkspaceContext();
        if (
          !afterStart.isSwitching &&
          afterStart.workspaceId === workspaceId &&
          afterStart.generation === generation
        ) {
          setSnapshot(started);
        }
      } catch (reason) {
        setError(
          reason instanceof Error
            ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
            : `Could not start ${effectiveToolchain} ${action}.`,
        );
      } finally {
        setStarting(false);
      }
    },
    [
      activeFilePath,
      cmakeBuildDir,
      generation,
      getWorkspaceContext,
      port,
      prepareSaveAll,
      programArgsText,
      release,
      saveBeforeRun,
      selectedToolchain,
      target,
      testFilter,
      workingDirectory,
      workspaceId,
    ],
  );

  const stop = useCallback(async () => {
    if (!workspaceId || !snapshot || snapshot.status !== "running") return;
    setError(null);
    try {
      const stopped = await port.stop({ workspaceId, generation }, snapshot.sessionId);
      if (stopped) {
        setSnapshot(stopped);
      }
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
          : "Could not stop running process.",
      );
    }
  }, [generation, port, snapshot, workspaceId]);

  const clearOutput = useCallback(() => {
    if (snapshot?.status === "running") return;
    setSnapshot(null);
    setError(null);
  }, [snapshot?.status]);

  const activeCapability: PolyglotToolchainCapability | null = useMemo(
    () =>
      capabilities?.toolchains.find((t) => t.id === selectedToolchain) ?? null,
    [capabilities, selectedToolchain],
  );

  const problemItems = useMemo<readonly ProblemItem[]>(() => {
    if (!snapshot || snapshot.locations.length === 0) return [];
    return snapshot.locations.map((loc: PolyglotOutputLocation, idx: number) => {
      const line0 = Math.max(0, loc.line - 1);
      const col0 = Math.max(0, loc.column - 1);
      return {
        id: `polyglot-exec:${snapshot.sessionId}:${idx}`,
        provider: `Polyglot ${snapshot.toolchain} ${snapshot.action}`,
        filePath: loc.file,
        severity:
          loc.severity === "warning"
            ? "warning"
            : loc.severity === "info"
              ? "information"
              : "error",
        message: loc.message,
        range: {
          start: { line: line0, character: col0 },
          end: { line: line0, character: col0 + 1 },
        },
      };
    });
  }, [snapshot]);

  const taskLabel =
    snapshot?.status === "running"
      ? `Running ${snapshot.toolchain} ${snapshot.action}…`
      : starting
        ? `Starting ${selectedToolchain}…`
        : null;

  return {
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
    taskLabel,
    problemItems,
    refreshCapabilities,
    execute,
    stop,
    clearOutput,
  };
}

export type PolyglotExecutionController = ReturnType<typeof usePolyglotExecutionController>;
