import { useEffect, useRef } from "react";
import type { EditorSessionPort } from "@ide/web-core/ports";

export interface UseWorkspaceEditorSessionOptions {
  port: EditorSessionPort;
  workspaceId: string | null;
  workspaceGeneration: number;
  ready: boolean;
  isSwitching: boolean;
  openFiles: readonly { filePath: string }[];
  activeFilePath: string | null;
  getOpenFilePaths: () => readonly string[];
  openFile: (path: string, canOpen: () => boolean) => Promise<boolean>;
  activateTab: (path: string) => void;
}

const SAVE_DEBOUNCE_MS = 250;

export function useWorkspaceEditorSession(options: UseWorkspaceEditorSessionOptions): void {
  const {
    port,
    workspaceId,
    workspaceGeneration,
    ready,
    isSwitching,
    openFiles,
    activeFilePath,
    getOpenFilePaths,
    openFile,
    activateTab,
  } = options;

  const restoredKeyRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeKeyRef = useRef<string | null>(null);
  const currentKey = workspaceId ? `${workspaceId}:${workspaceGeneration}` : null;
  activeKeyRef.current = currentKey;

  useEffect(() => {
    if (!currentKey || !ready || isSwitching) {
      return;
    }
    if (restoredKeyRef.current === currentKey) {
      return;
    }
    let cancelled = false;
    const expectedKey = currentKey;
    const isCurrent = (): boolean => !cancelled && activeKeyRef.current === expectedKey;

    void (async () => {
      try {
        const snapshot = await port.readSession();
        if (!isCurrent()) return;
        const alreadyOpen = new Set(getOpenFilePaths());
        for (const path of snapshot.openFiles) {
          if (!isCurrent()) return;
          if (!alreadyOpen.has(path)) {
            await openFile(path, isCurrent);
          }
        }
        if (
          isCurrent() &&
          snapshot.activeFilePath &&
          getOpenFilePaths().includes(snapshot.activeFilePath)
        ) {
          activateTab(snapshot.activeFilePath);
        }
      } catch {
        // Unreadable or unavailable session storage never blocks workspace startup.
      } finally {
        if (isCurrent()) {
          restoredKeyRef.current = expectedKey;
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activateTab, currentKey, getOpenFilePaths, isSwitching, openFile, port, ready]);

  useEffect(() => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!currentKey || !ready || isSwitching || restoredKeyRef.current !== currentKey) {
      return;
    }
    const paths = openFiles.map((file) => file.filePath);
    const active = activeFilePath && paths.includes(activeFilePath) ? activeFilePath : null;
    const expectedKey = currentKey;

    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      if (activeKeyRef.current !== expectedKey) return;
      void port
        .saveSession({
          version: 1,
          openFiles: paths,
          activeFilePath: active,
        })
        .catch(() => {
          // Best-effort tab persistence must never interrupt editing or unsaved buffers.
        });
    }, SAVE_DEBOUNCE_MS);

    return () => {
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [activeFilePath, currentKey, isSwitching, openFiles, port, ready]);
}
