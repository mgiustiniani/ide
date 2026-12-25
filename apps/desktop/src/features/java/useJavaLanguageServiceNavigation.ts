import type {
  JavaCallHierarchyRequest,
  JavaReferenceLocation,
  JavaSemanticFailure,
  JavaSemanticRequest,
  JavaSemanticResult,
} from "@ide/contracts";
import type { JavaEditorSemantics } from "@ide/ui";
import { useCallback, useLayoutEffect, useRef } from "react";
import {
  captureJavaLanguageServiceCursor,
  type CursorPosition,
  type JavaLanguageServiceCursorInputs,
} from "./javaLanguageServiceCursor";

type Operation = "definition" | "typeDefinition" | "references" | "call-hierarchy";
type Lane = Exclude<Operation, "typeDefinition">;
type CursorGuard = (afterOpen: boolean) => boolean;
type Read<T> = (service: JavaEditorSemantics, request: JavaSemanticRequest) => Promise<JavaSemanticResult<T>> | undefined;

interface CursorRead {
  isCurrent: CursorGuard;
  cancel?: () => void;
  locations?: Set<JavaReferenceLocation>;
}

interface Dependencies extends Omit<JavaLanguageServiceCursorInputs, "getSemantics"> {
  semantics: JavaEditorSemantics | undefined;
  navigate(location: JavaReferenceLocation, isCurrent: CursorGuard): Promise<boolean>;
}

function unavailable(requestId: string, operation: Operation): JavaSemanticFailure {
  const subject = operation === "call-hierarchy" ? "method" : "symbol";
  return { ok: false, requestId, error: { kind: "unavailable", retryable: true,
    summary: `Open a synchronized Java source and place the cursor on a ${subject}.` } };
}

function retired(requestId: string): JavaSemanticFailure {
  return { ok: false, requestId, error: { kind: "stale-version", summary: "Java editor source or cursor changed" } };
}

/** Owns the Navigation tool's cursor reads through the synchronized Java language service. */
export function useJavaLanguageServiceNavigation({ semantics, getWorkspaceContext, getEditorState, navigate }: Dependencies) {
  const currentSemantics = useRef(semantics);
  useLayoutEffect(() => { currentSemantics.current = semantics; }, [semantics]);
  const sequence = useRef(0);
  const reads = useRef(new Map<Lane, CursorRead>());

  const cancel = useCallback((lane: Lane) => {
    const read = reads.current.get(lane);
    reads.current.delete(lane);
    read?.cancel?.();
  }, []);
  useLayoutEffect(() => () => {
    for (const lane of reads.current.keys()) cancel(lane);
  }, [cancel]);

  const run = useCallback(async <T,>(
    operation: Operation,
    read: Read<T>,
    locations: (result: T) => readonly JavaReferenceLocation[],
    position?: CursorPosition,
  ): Promise<JavaSemanticResult<T>> => {
    const lane = operation === "typeDefinition" ? "definition" : operation;
    cancel(lane);
    const requestId = `java-lsp-${operation}-${Date.now().toString(36)}-${++sequence.current}`;
    const source = captureJavaLanguageServiceCursor({
      getWorkspaceContext, getEditorState, getSemantics: () => currentSemantics.current,
    }, requestId, position);
    if (!source) return unavailable(requestId, operation);
    const entry: CursorRead = {
      isCurrent: source.isCurrent,
      cancel: () => { void Promise.resolve().then(() => source.semantics.cancel(source.request.cancellationId)).catch(() => undefined); },
    };
    reads.current.set(lane, entry);
    try {
      const response = await read(source.semantics, source.request);
      if (reads.current.get(lane) !== entry || !entry.isCurrent(false)) return retired(requestId);
      if (response?.ok) entry.locations = new Set(locations(response.result));
      return response ?? unavailable(requestId, operation);
    } finally {
      entry.cancel = undefined;
      if (!entry.locations && reads.current.get(lane) === entry) reads.current.delete(lane);
    }
  }, [cancel, getEditorState, getWorkspaceContext]);

  const reveal = useCallback(async (lane: Lane, location: JavaReferenceLocation) => {
    const reviewed = reads.current.get(lane);
    if (!reviewed?.locations?.has(location) || !reviewed.isCurrent(false)) return false;
    return navigate(location, reviewed.isCurrent);
  }, [navigate]);

  const definitions = useCallback((position?: CursorPosition, kind: "definition" | "typeDefinition" = "definition") =>
    run(kind, (service, request) => kind === "typeDefinition" ? service.typeDefinitions?.(request) : service.definitions?.(request),
      result => result.locations, position), [run]);
  const panelDefinitions = useCallback((kind?: "definition" | "typeDefinition") => definitions(undefined, kind), [definitions]);
  const references = useCallback(() => run("references", (service, request) =>
    service.references({ ...request, includeDeclaration: true }), result => result.locations), [run]);
  const callHierarchy = useCallback((direction: JavaCallHierarchyRequest["direction"]) =>
    run("call-hierarchy", (service, request) => service.callHierarchy?.({ ...request, direction }),
      result => result.entries.flatMap(entry => [entry.location, ...entry.callSites])), [run]);

  return {
    definitions, panelDefinitions, references, callHierarchy,
    cancelDefinitions: useCallback(() => cancel("definition"), [cancel]),
    cancelReferences: useCallback(() => cancel("references"), [cancel]),
    cancelCallHierarchy: useCallback(() => cancel("call-hierarchy"), [cancel]),
    navigateDefinition: useCallback((location: JavaReferenceLocation) => reveal("definition", location), [reveal]),
    navigateReference: useCallback((location: JavaReferenceLocation) => reveal("references", location), [reveal]),
    navigateCallHierarchy: useCallback((location: JavaReferenceLocation) => reveal("call-hierarchy", location), [reveal]),
  };
}
