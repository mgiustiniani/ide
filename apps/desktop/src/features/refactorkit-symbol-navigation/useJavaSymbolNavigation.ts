import type {
  EditorPoint,
  RefactorKitCapabilities,
  RefactorKitCommandResult,
  RefactorKitStatus,
} from "@ide/contracts";
import type { RefactorKitPort } from "@ide/web-core/ports";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isNavigationWorkspaceCurrent, type SymbolNavigationWorkspace } from "./symbolNavigationWorkspace";

const UNAUTHORIZED = "Authorize a desktop workspace before using semantic search.";
const UNSUPPORTED = "Java symbol navigation is unavailable: the provider does not advertise the Java definition/references capability.";
const SOURCE_UNQUALIFIED = "Java symbol navigation is unavailable because source analysis is not qualified for this project context.";
const DEFINITION_ERROR = "The Java definition could not be resolved.";
const REFERENCES_ERROR = "The Java references could not be resolved.";
const DEFINITION_OPEN_ERROR = "The resolved Java definition could not be opened in the editor.";
const REFERENCE_OPEN_ERROR = "The selected Java reference could not be opened in the editor.";

export type JavaNavigationAvailability = "available" | "unavailable" | "error";
export type JavaNavigationOperation = "definition" | "references";

export interface JavaSymbolLocation {
  readonly filePath: string;
  readonly point: Readonly<EditorPoint>;
}

interface Dependencies extends SymbolNavigationWorkspace {
  refactorKit: Pick<RefactorKitPort, "definition" | "references">;
  status: RefactorKitStatus | null;
  capabilities: RefactorKitCapabilities | null;
  javaSourceAnalysisAvailable?: boolean;
}

export interface JavaSymbolNavigation {
  javaSymbol: string;
  javaAvailability: JavaNavigationAvailability;
  javaAvailabilityReason: string | null;
  javaError: string | null;
  javaResult: RefactorKitCommandResult | null;
  javaLatestOperation: JavaNavigationOperation | null;
  isJavaBusy: boolean;
  setJavaSymbol(symbol: string): void;
  resolveJavaDefinition(symbol: string): Promise<void>;
  resolveJavaReferences(symbol: string): Promise<void>;
  selectJavaReference(location: JavaSymbolLocation): Promise<boolean>;
}

function availableOperation(capabilities: RefactorKitCapabilities | null, operation: JavaNavigationOperation) {
  const engine = capabilities as (RefactorKitCapabilities & {
    operationalSurface?: readonly string[];
    javaNavigation?: { readonly supported: boolean; readonly operations: readonly string[] };
  }) | null;
  const navigation = engine?.javaNavigation;
  return navigation
    ? navigation.supported && navigation.operations.includes(operation)
    : engine?.operationalSurface?.includes(operation) === true;
}

function authorizedWorkspace(dependencies: Dependencies) {
  const id = dependencies.workspaceInfo?.id;
  return id && isNavigationWorkspaceCurrent(dependencies.getWorkspaceContext(), id, dependencies.workspaceGeneration)
    ? id
    : null;
}

function operationError(dependencies: Dependencies, operation: JavaNavigationOperation) {
  if (!authorizedWorkspace(dependencies)) return UNAUTHORIZED;
  if (dependencies.javaSourceAnalysisAvailable === false) return SOURCE_UNQUALIFIED;
  if (!availableOperation(dependencies.capabilities, operation)) return UNSUPPORTED;
  return null;
}

/** Name-based Java navigation has no authority over the TypeScript semantic session. */
export function useJavaSymbolNavigation(dependencies: Dependencies) {
  const latest = useRef(dependencies);
  latest.current = dependencies;
  const generation = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const [javaSymbol, setSymbol] = useState("");
  const [javaError, setError] = useState<string | null>(null);
  const [javaResult, setResult] = useState<RefactorKitCommandResult | null>(null);
  const [javaLatestOperation, setOperation] = useState<JavaNavigationOperation | null>(null);
  const [isJavaBusy, setBusy] = useState(false);

  const reset = useCallback(() => {
    generation.current += 1;
    setError(null);
    setResult(null);
    setOperation(null);
    setBusy(false);
  }, []);
  const { workspaceGeneration, workspaceInfo } = dependencies;
  useEffect(() => {
    reset();
    return () => { generation.current += 1; };
  }, [workspaceGeneration, workspaceInfo?.id, reset]);

  const setJavaSymbol = useCallback((symbol: string) => {
    reset();
    setSymbol(symbol);
  }, [reset]);

  const authorizeSelection = useCallback(() => {
    const request = ++generation.current;
    const workspaceId = latest.current.workspaceInfo?.id;
    const workspaceGeneration = latest.current.workspaceGeneration;
    return () => generation.current === request && workspaceId !== undefined &&
      latest.current.workspaceGeneration === workspaceGeneration &&
      authorizedWorkspace(latest.current) === workspaceId;
  }, []);

  const run = useCallback((operation: JavaNavigationOperation, symbol: string) => {
    const refusal = operationError(latest.current, operation);
    const isCurrent = authorizeSelection();
    setOperation(operation);
    setResult(null);
    setError(refusal);
    setBusy(!refusal);
    if (refusal) return Promise.resolve();

    const query = queue.current.then(async () => {
      if (!isCurrent()) return;
      const current = latest.current;
      const refusal = operationError(current, operation);
      try {
        if (refusal) {
          setError(refusal);
          return;
        }
        const result = await current.refactorKit[operation](symbol.trim());
        if (!isCurrent()) return;
        if (operation === "references") {
          setResult(result);
          if (!result.success) setError(REFERENCES_ERROR);
          return;
        }
        const location = result.locations[0];
        if (!result.success || !location) {
          setResult(result);
          setError("The Java symbol could not be resolved.");
          return;
        }
        const opened = await openLocation(current, location.path, {
          lineNumber: location.line, column: location.column ?? 1,
        }, isCurrent);
        if (!opened && isCurrent()) setError(DEFINITION_OPEN_ERROR);
      } catch {
        if (isCurrent()) setError(operation === "definition" ? DEFINITION_ERROR : REFERENCES_ERROR);
      } finally {
        if (isCurrent()) setBusy(false);
      }
    });
    queue.current = query.catch(() => undefined);
    return query;
  }, [authorizeSelection]);

  const resolveJavaDefinition = useCallback((symbol: string) => run("definition", symbol), [run]);
  const resolveJavaReferences = useCallback((symbol: string) => run("references", symbol), [run]);

  const selectJavaReference = useCallback(async (location: JavaSymbolLocation) => {
    const isCurrent = authorizeSelection();
    if (!isCurrent()) return false;
    setBusy(false);
    const opened = await openLocation(latest.current, location.filePath, location.point, isCurrent);
    if (!isCurrent()) return false;
    if (!opened) setError(REFERENCE_OPEN_ERROR);
    return opened;
  }, [authorizeSelection]);

  const javaAvailabilityReason = javaError ? null : !authorizedWorkspace(dependencies) ? UNAUTHORIZED
    : dependencies.javaSourceAnalysisAvailable === false ? SOURCE_UNQUALIFIED
      : dependencies.status?.available && availableOperation(dependencies.capabilities, "definition") &&
          availableOperation(dependencies.capabilities, "references") ? null : UNSUPPORTED;
  const javaAvailability: JavaNavigationAvailability = javaError ? "error"
    : javaAvailabilityReason ? "unavailable" : "available";
  const navigation = useMemo<JavaSymbolNavigation>(() => ({
    javaSymbol, javaAvailability, javaAvailabilityReason, javaError, javaResult, javaLatestOperation,
    isJavaBusy, setJavaSymbol, resolveJavaDefinition, resolveJavaReferences, selectJavaReference,
  }), [javaSymbol, javaAvailability, javaAvailabilityReason, javaError, javaResult, javaLatestOperation,
    isJavaBusy, setJavaSymbol, resolveJavaDefinition, resolveJavaReferences, selectJavaReference]);
  return { navigation, reset };
}

async function openLocation(
  dependencies: Dependencies, path: string, point: EditorPoint, isCurrent: () => boolean,
): Promise<boolean> {
  try {
    return await dependencies.navigateToPoint(path, point, isCurrent);
  } catch {
    return false;
  }
}
