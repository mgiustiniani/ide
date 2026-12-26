import {
  supportsSavedCSymbolOperation,
  supportsSavedCCursorNavigation,
  type CSavedToolchain,
  type CSymbolLocation,
  type CSymbolAuthority,
  type RefactorKitCapabilities,
  type SavedCSymbolAction,
  type SavedCSymbolOperation,
  type SavedCSymbolResult,
} from "@ide/contracts";
import type { RefactorKitPort } from "@ide/web-core/ports";
import { useCallback, useEffect, useRef, useState } from "react";
import { isNavigationWorkspaceCurrent, type SymbolNavigationWorkspace } from "./symbolNavigationWorkspace";

export interface SavedCSymbolDependencies extends Omit<SymbolNavigationWorkspace, "navigateToPoint"> {
  port: Pick<RefactorKitPort, "detectSavedCToolchain" | "approveSavedCSymbolSession" |
    "withdrawSavedCSymbolSession" | "querySavedCSymbols" | "cancelSavedCSymbolQuery">;
  capabilities: RefactorKitCapabilities | null;
  active: boolean;
  hasUnsavedInputs(): boolean;
  openLocation(location: CSymbolLocation, content: string, isCurrent: (afterOpen?: boolean) => boolean): Promise<boolean>;
  showCursorFeedback?(): void;
}

export interface EditorCursorOrigin {
  isCurrent(): boolean;
  subscribe(onRetired: () => void): () => void;
}

interface Job {
  id: string;
  retired: boolean;
}

interface Approval {
  id: string;
  ready: boolean;
  withdraw(): void;
}

export interface CSavedApproval {
  id: string;
  isCurrent(): boolean;
}

type Search = Extract<SavedCSymbolResult, { kind: "search" }>;
type References = (Extract<SavedCSymbolResult, { kind: "references" }> & { selected: CSymbolAuthority })
  | Extract<SavedCSymbolResult, { kind: "cursorReferences" }>;

function safeError(failure: unknown) {
  const message = failure instanceof Error ? failure.message : "RefactorKit could not complete the C symbol query.";
  return message.replace(/\s+/gu, " ").slice(0, 180);
}

function discoveredOperation(action: SavedCSymbolAction): SavedCSymbolOperation | "cursor" {
  switch (action.kind) {
    case "openReference": return "references";
    case "definitionAtCursor":
    case "referencesAtCursor":
    case "openCursorDefinition":
    case "openCursorReference": return "cursor";
    default: return action.kind;
  }
}

function supports(capabilities: RefactorKitCapabilities | null, operation: SavedCSymbolOperation | "cursor") {
  return operation === "cursor" ? supportsSavedCCursorNavigation(capabilities) :
    supportsSavedCSymbolOperation(capabilities, operation);
}

export function useSavedCSymbolQueries(dependencies: SavedCSymbolDependencies) {
  const latest = useRef(dependencies);
  latest.current = dependencies;
  const mounted = useRef(false);
  const running = useRef<Job | null>(null);
  const approval = useRef<Approval | null>(null);
  const [toolchain, setToolchain] = useState<CSavedToolchain>({ clang: "", clangd: "", clangFormat: "" });
  const [detectingToolchain, setDetectingToolchain] = useState(false);
  const [detectStatus, setDetectStatus] = useState<string | null>(null);
  const [approved, setApproved] = useState(false);
  const [approving, setApproving] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<Search | null>(null);
  const [references, setReferences] = useState<References | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const invalidate = useCallback(() => {
    setSearch(null);
    setReferences(null);
    setError(null);
    const request = running.current;
    if (request && !request.retired) {
      request.retired = true;
      void latest.current.port.cancelSavedCSymbolQuery?.(request.id).catch(() => undefined);
    }
  }, []);

  const withdraw = useCallback(() => {
    const previous = approval.current;
    approval.current = null;
    previous?.withdraw();
  }, []);

  const resetApproval = useCallback(() => {
    invalidate();
    withdraw();
    setApproved(false);
    setApproving(false);
  }, [invalidate, withdraw]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      withdraw();
      const request = running.current;
      if (request && !request.retired) {
        request.retired = true;
        void latest.current.port.cancelSavedCSymbolQuery?.(request.id).catch(() => undefined);
      }
    };
  }, [withdraw]);
  const { active, workspaceInfo, workspaceGeneration } = dependencies;
  const unsaved = dependencies.hasUnsavedInputs();
  useEffect(() => {
    resetApproval();
  }, [workspaceInfo?.id, workspaceInfo?.authorityRevision, workspaceGeneration, resetApproval]);
  useEffect(() => {
    if (!active) resetApproval();
    else if (unsaved) invalidate();
  }, [unsaved, active, invalidate, resetApproval]);

  const approve = async (value: boolean) => {
    if (!value) {
      resetApproval();
      return;
    }
    const current = latest.current;
    const { workspaceId, generation } = current.getWorkspaceContext();
    const authorityRevision = current.workspaceInfo?.authorityRevision;
    const { port } = current;
    if (!current.active || !workspaceId || workspaceId !== current.workspaceInfo?.id || !authorityRevision ||
      !port.approveSavedCSymbolSession || !port.withdrawSavedCSymbolSession || approval.current) return;
    const id = crypto.randomUUID();
    const session: Approval = {
      id, ready: false, withdraw: () => {
        void port.withdrawSavedCSymbolSession?.(id).catch(() => undefined);
      },
    };
    approval.current = session;
    setApproving(true);
    setError(null);
    try {
      await port.approveSavedCSymbolSession({ approvalId: id, workspaceId, authorityRevision, toolchain });
      if (approval.current !== session || !mounted.current || !latest.current.active ||
        latest.current.workspaceInfo?.authorityRevision !== authorityRevision ||
        !isNavigationWorkspaceCurrent(latest.current.getWorkspaceContext(), workspaceId, generation)) {
        session.withdraw();
        return;
      }
      session.ready = true;
      setApproved(true);
    } catch (failure) {
      if (approval.current === session && mounted.current) setError(safeError(failure));
    } finally {
      if (approval.current === session) {
        if (!session.ready) approval.current = null;
        if (mounted.current) setApproving(false);
      }
    }
  };

  const submit = useCallback(async (operation: SavedCSymbolAction, source?: EditorCursorOrigin) => {
    const current = latest.current;
    const { workspaceId, generation } = current.getWorkspaceContext();
    const authorityRevision = current.workspaceInfo?.authorityRevision;
    const method = discoveredOperation(operation);
    const session = approval.current;
    if (!current.active || !workspaceId || workspaceId !== current.workspaceInfo?.id ||
      !authorityRevision || !isNavigationWorkspaceCurrent(current.getWorkspaceContext(), workspaceId, generation) ||
      !current.port.querySavedCSymbols || !supports(current.capabilities, method) ||
      !session?.ready || current.hasUnsavedInputs() || running.current || source?.isCurrent() === false) return;

    const job = { id: crypto.randomUUID(), retired: false };
    running.current = job;
    setBusy(true);
    setError(null);
    if (operation.kind === "search") setSearch(null);
    if (operation.kind === "search" || operation.kind === "references" || operation.kind === "referencesAtCursor")
      setReferences(null);
    let opening = false;
    const unsubscribe = source?.subscribe(() => {
      if (opening || job.retired) return;
      job.retired = true;
      void current.port.cancelSavedCSymbolQuery?.(job.id).catch(() => undefined);
    });
    const isCurrent = (afterOpen = false) => {
      const next = latest.current;
      return mounted.current && running.current === job && !job.retired && next.active &&
        approval.current === session && next.workspaceInfo?.authorityRevision === authorityRevision &&
        isNavigationWorkspaceCurrent(next.getWorkspaceContext(), workspaceId, generation) &&
        supports(next.capabilities, method) && !next.hasUnsavedInputs() &&
        (afterOpen || source?.isCurrent() !== false);
    };
    const report = (message: string) => {
      if (!isCurrent()) return;
      setError(message);
      if (method === "cursor") latest.current.showCursorFeedback?.();
    };

    try {
      const result = await current.port.querySavedCSymbols({
        requestId: job.id, approvalId: session.id, operation,
      });
      if (!isCurrent()) return;
      if (operation.kind === "search" && result.kind === "search") setSearch(result);
      else if (operation.kind === "references" && result.kind === "references") {
        setReferences({ ...result, selected: operation.selected });
      } else if (operation.kind === "referencesAtCursor" && result.kind === "cursorReferences") {
        setReferences(result);
        latest.current.showCursorFeedback?.();
      } else if ((operation.kind === "definition" || operation.kind === "openReference" ||
          operation.kind === "definitionAtCursor" || operation.kind === "openCursorDefinition" ||
          operation.kind === "openCursorReference") && result.kind === "open") {
        opening = true;
        if (!(await current.openLocation(result.location, result.content, isCurrent))) {
          report("The saved C location changed before the editor could open it. Search again.");
        }
      } else report("RefactorKit returned an unexpected C symbol result.");
    } catch (failure) {
      report(safeError(failure));
    } finally {
      unsubscribe?.();
      if (running.current === job) {
        running.current = null;
        if (mounted.current) setBusy(false);
      }
    }
  }, []);

  const captureApproval = useCallback((): CSavedApproval | undefined => {
    const selected = approval.current;
    if (!selected?.ready) return;
    return {
      id: selected.id,
      isCurrent: () => mounted.current && latest.current.active && approval.current === selected,
    };
  }, []);

  const detectToolchain = useCallback(async () => {
    const detect = latest.current.port.detectSavedCToolchain;
    if (!detect) return;
    setDetectingToolchain(true);
    setDetectStatus(null);
    setError(null);
    try {
      const detected = await detect();
      if (!mounted.current) return;
      const found: string[] = [];
      const missing: string[] = [];
      setToolchain((previous) => {
        const next: CSavedToolchain = { ...previous };
        for (const [key, label] of [
          ["clang", "clang"],
          ["clangd", "clangd"],
          ["clangFormat", "clang-format"],
        ] as const) {
          const candidate = detected[key]?.trim();
          if (candidate) {
            next[key] = candidate;
            found.push(label);
          } else if (!next[key].trim()) {
            missing.push(label);
          }
        }
        return next;
      });
      if (found.length > 0) {
        resetApproval();
        setDetectStatus(
          missing.length > 0
            ? `Detected ${found.join(", ")}. Missing: ${missing.join(", ")}. Review paths before approving.`
            : `Detected ${found.join(", ")}. Review the paths and check the box to approve.`,
        );
      } else {
        setDetectStatus("No clang, clangd, or clang-format executables were found on PATH.");
      }
    } catch (failure) {
      if (mounted.current) setError(safeError(failure));
    } finally {
      if (mounted.current) setDetectingToolchain(false);
    }
  }, [resetApproval]);

  return {
    approved, approving, busy, error, query, references, search, toolchain, unsaved, submit, approve, captureApproval,
    detectingToolchain, detectStatus, detectToolchain,
    canDetectToolchain: active && Boolean(dependencies.port.detectSavedCToolchain),
    canApprove: active && Boolean(workspaceInfo?.authorityRevision) &&
      Object.values(toolchain).every((path) => path.trim().length > 0),
    canNavigateAtCursor: active && approved && !unsaved && supportsSavedCCursorNavigation(dependencies.capabilities),
    canSubmit: active && Boolean(workspaceInfo?.authorityRevision) && approved && !busy && !unsaved &&
      Object.values(toolchain).every((path) => path.trim().length > 0) && query.trim().length > 0,
    cancel: invalidate,
    updateQuery(value: string) { invalidate(); setQuery(value); },
    updateToolchain(key: keyof CSavedToolchain, value: string) {
      resetApproval();
      setDetectStatus(null);
      setToolchain((paths) => ({ ...paths, [key]: value }));
    },
  };
}
