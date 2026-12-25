import { useLayoutEffect, useMemo, useRef } from "react";
import type { FileNode } from "@ide/contracts";
import type { EditorOpenRangePort } from "@ide/web-core/ports";
import type {
  DocumentNavigationLocation, UseDocumentNavigationControllerDependencies,
} from "../document/useDocumentNavigationController";

interface Dependencies {
  rangePort: EditorOpenRangePort;
  isWorkspaceCurrent(): boolean;
  openFile: UseDocumentNavigationControllerDependencies["openFileProgrammatically"];
  navigate(path: string, location: DocumentNavigationLocation, current: () => boolean, signal: AbortSignal): Promise<boolean>;
}

/** Orders source selections made from the docked Pi Changes view. */
export function usePiSourceNavigation({ rangePort, isWorkspaceCurrent, openFile, navigate }: Dependencies) {
  const binding = useMemo(() => ({ rangePort, isWorkspaceCurrent }), [rangePort, isWorkspaceCurrent]);
  const active = useRef<typeof binding>();
  const selection = useRef<AbortController>();
  useLayoutEffect(() => {
    active.current = binding;
    return () => {
      active.current = undefined;
      selection.current?.abort();
      selection.current = undefined;
    };
  }, [binding]);

  function beginSelection() {
    const currentBinding = () => active.current === binding && isWorkspaceCurrent();
    if (!currentBinding()) return null;
    selection.current?.abort();
    const request = new AbortController();
    selection.current = request;
    const { signal } = request;
    return { signal, current: () => !signal.aborted && currentBinding() };
  }

  async function openChangedFile(node: FileNode) {
    const request = beginSelection();
    if (request) await openFile(node, false, request.signal, undefined, request.current);
  }

  async function openRange(path: string, startLine: number, endLine: number) {
    const request = beginSelection();
    if (!request) return;
    try {
      const result = await rangePort.openRange({ path, startLine, endLine });
      if (!request.current()) return;
      if (result.kind === "unavailable") {
        console.warn("[PiWorkspaceAgent] source range is unavailable; refresh Git Changes.");
        return;
      }
      await navigate(path, {
        kind: "range",
        range: {
          start: { line: startLine - 1, character: 0 },
          end: { line: endLine, character: 0 },
        },
      }, request.current, request.signal);
    } catch {
      if (request.current()) console.warn("[PiWorkspaceAgent] source range is unavailable; refresh Git Changes.");
    }
  }

  return { openChangedFile, openRange };
}
