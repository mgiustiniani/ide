import { useCallback, useEffect, useRef, useState } from "react";
import type {
  EditorPoint,
  LanguageCallHierarchyRequest,
  LanguageCallHierarchyResult,
  LanguageNavigationLocation,
  LanguageNavigationRequest,
  LanguageNavigationResult,
  LanguageRange,
  LanguageUnsavedOverlay,
  ManagedRefactorLanguageId,
} from "@ide/contracts";
import { managedLanguageDisplayName } from "./useMultiLanguageDiagnosticsController";

export function supportsManagedNavigation(_languageId: ManagedRefactorLanguageId): boolean {
  return true;
}

export type LanguageLocationsDialogKind =
  | "definitions"
  | "typeDefinitions"
  | "implementations"
  | "references"
  | "callHierarchy";

export interface LanguageLocationsDialogState {
  readonly kind: LanguageLocationsDialogKind;
  readonly languageId: ManagedRefactorLanguageId;
  readonly sourceFile: string;
  readonly sourceLine: number;
  readonly sourceColumn: number;
  readonly provider: string | null;
  readonly locations: readonly LanguageNavigationLocation[];
  readonly callHierarchy?: LanguageCallHierarchyResult | null;
  readonly error: string | null;
}

export interface UseMultiLanguageNavigationControllerOptions {
  queryDefinition?: (request: LanguageNavigationRequest) => Promise<LanguageNavigationResult>;
  queryTypeDefinition?: (request: LanguageNavigationRequest) => Promise<LanguageNavigationResult>;
  queryImplementation?: (request: LanguageNavigationRequest) => Promise<LanguageNavigationResult>;
  queryReferences?: (request: LanguageNavigationRequest) => Promise<LanguageNavigationResult>;
  queryCallHierarchy?: (
    request: LanguageCallHierarchyRequest,
  ) => Promise<LanguageCallHierarchyResult>;
  navigateToLocation: (
    filePath: string,
    location: { kind: "range"; range: LanguageRange; select?: boolean },
    isCurrent?: () => boolean,
  ) => Promise<boolean>;
  isFileDirty: (filePath: string) => boolean;
  getUnsavedOverlays?: (
    languageId: ManagedRefactorLanguageId,
    filePath: string,
  ) => {
    readonly unsavedContent?: string;
    readonly unsavedOverlays?: readonly LanguageUnsavedOverlay[];
  };
  workspaceId: string | null;
  workspaceGeneration: number;
  getWorkspaceContext: () => {
    workspaceId: string | null;
    generation: number;
    isSwitching: boolean;
    isMetadataLoading: boolean;
  };
}

function cleanBridgeError(reason: unknown, fallback: string): string {
  return reason instanceof Error
    ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
    : typeof reason === "string" && reason.trim()
      ? reason.replace(/^\[tauri:[^\]]+\]\s*/, "")
      : fallback;
}

function toLanguageRange(loc: LanguageNavigationLocation): LanguageRange {
  return {
    start: { line: Math.max(0, loc.line), character: Math.max(0, loc.character) },
    end: {
      line: Math.max(0, loc.endLine),
      character: Math.max(0, loc.endCharacter),
    },
  };
}

export function useMultiLanguageNavigationController(
  options: UseMultiLanguageNavigationControllerOptions,
) {
  const [taskLabel, setTaskLabel] = useState<string | null>(null);
  const [dialog, setDialog] = useState<LanguageLocationsDialogState | null>(null);
  const requestSeq = useRef(0);
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    requestSeq.current += 1;
    setTaskLabel(null);
    setDialog(null);
  }, [options.workspaceId, options.workspaceGeneration]);

  const selectLocation = useCallback((loc: LanguageNavigationLocation) => {
    const snap = latest.current.getWorkspaceContext();
    if (!snap.workspaceId || snap.isSwitching || snap.isMetadataLoading) return;
    setDialog(null);
    void latest.current.navigateToLocation(
      loc.file,
      { kind: "range", range: toLanguageRange(loc), select: true },
      () => {
        const now = latest.current.getWorkspaceContext();
        return (
          !now.isSwitching &&
          !now.isMetadataLoading &&
          now.workspaceId === snap.workspaceId &&
          now.generation === snap.generation
        );
      },
    );
  }, []);

  const runJumpOrListQuery = useCallback(
    async (
      kind: "definitions" | "typeDefinitions" | "implementations",
      queryFn: ((request: LanguageNavigationRequest) => Promise<LanguageNavigationResult>) | undefined,
      nounSingular: string,
      nounPlural: string,
      languageId: ManagedRefactorLanguageId,
      filePath: string,
      point: EditorPoint,
      standard?: string,
    ) => {
      const { isFileDirty, getUnsavedOverlays, getWorkspaceContext, navigateToLocation } =
        latest.current;
      const snap = getWorkspaceContext();
      if (!snap.workspaceId || snap.isSwitching || snap.isMetadataLoading) return;
      if (!queryFn || !supportsManagedNavigation(languageId)) return;

      const displayName = managedLanguageDisplayName(languageId);
      if (isFileDirty(filePath) && !getUnsavedOverlays) {
        setDialog({
          kind,
          languageId,
          sourceFile: filePath,
          sourceLine: point.lineNumber,
          sourceColumn: point.column,
          provider: null,
          locations: [],
          error: `Save ${filePath} before resolving ${displayName} ${nounPlural}.`,
        });
        return;
      }

      const overlays = getUnsavedOverlays?.(languageId, filePath);
      const seq = ++requestSeq.current;
      setTaskLabel(`Resolving ${displayName} ${nounSingular}…`);
      try {
        const result = await queryFn({
          languageId,
          file: filePath,
          line: Math.max(0, point.lineNumber - 1),
          character: Math.max(0, point.column - 1),
          standard,
          ...overlays,
        });
        const after = getWorkspaceContext();
        if (
          seq !== requestSeq.current ||
          after.isSwitching ||
          after.workspaceId !== snap.workspaceId ||
          after.generation !== snap.generation
        ) {
          return;
        }
        if (result.locations.length === 1) {
          const only = result.locations[0]!;
          await navigateToLocation(
            only.file,
            { kind: "range", range: toLanguageRange(only), select: true },
            () => {
              const now = latest.current.getWorkspaceContext();
              return (
                !now.isSwitching &&
                now.workspaceId === snap.workspaceId &&
                now.generation === snap.generation
              );
            },
          );
          return;
        }
        setDialog({
          kind,
          languageId,
          sourceFile: filePath,
          sourceLine: point.lineNumber,
          sourceColumn: point.column,
          provider: result.provider,
          locations: result.locations,
          error: null,
        });
      } catch (reason) {
        const after = getWorkspaceContext();
        if (
          seq !== requestSeq.current ||
          after.isSwitching ||
          after.workspaceId !== snap.workspaceId ||
          after.generation !== snap.generation
        ) {
          return;
        }
        setDialog({
          kind,
          languageId,
          sourceFile: filePath,
          sourceLine: point.lineNumber,
          sourceColumn: point.column,
          provider: null,
          locations: [],
          error: cleanBridgeError(reason, `Could not resolve ${displayName} ${nounSingular}.`),
        });
      } finally {
        if (seq === requestSeq.current) {
          setTaskLabel(null);
        }
      }
    },
    [],
  );

  const goToDefinition = useCallback(
    (
      languageId: ManagedRefactorLanguageId,
      filePath: string,
      point: EditorPoint,
      standard?: string,
    ) =>
      runJumpOrListQuery(
        "definitions",
        latest.current.queryDefinition,
        "definition",
        "definitions",
        languageId,
        filePath,
        point,
        standard,
      ),
    [runJumpOrListQuery],
  );

  const goToTypeDefinition = useCallback(
    (
      languageId: ManagedRefactorLanguageId,
      filePath: string,
      point: EditorPoint,
      standard?: string,
    ) =>
      runJumpOrListQuery(
        "typeDefinitions",
        latest.current.queryTypeDefinition,
        "type definition",
        "type definitions",
        languageId,
        filePath,
        point,
        standard,
      ),
    [runJumpOrListQuery],
  );

  const goToImplementation = useCallback(
    (
      languageId: ManagedRefactorLanguageId,
      filePath: string,
      point: EditorPoint,
      standard?: string,
    ) =>
      runJumpOrListQuery(
        "implementations",
        latest.current.queryImplementation,
        "implementation",
        "implementations",
        languageId,
        filePath,
        point,
        standard,
      ),
    [runJumpOrListQuery],
  );

  const findReferences = useCallback(
    async (
      languageId: ManagedRefactorLanguageId,
      filePath: string,
      point: EditorPoint,
      standard?: string,
    ) => {
      const { queryReferences, isFileDirty, getUnsavedOverlays, getWorkspaceContext } =
        latest.current;
      const snap = getWorkspaceContext();
      if (!snap.workspaceId || snap.isSwitching || snap.isMetadataLoading) return;
      if (!queryReferences || !supportsManagedNavigation(languageId)) return;

      const displayName = managedLanguageDisplayName(languageId);
      if (isFileDirty(filePath) && !getUnsavedOverlays) {
        setDialog({
          kind: "references",
          languageId,
          sourceFile: filePath,
          sourceLine: point.lineNumber,
          sourceColumn: point.column,
          provider: null,
          locations: [],
          error: `Save ${filePath} before finding ${displayName} references.`,
        });
        return;
      }

      const overlays = getUnsavedOverlays?.(languageId, filePath);
      const seq = ++requestSeq.current;
      setTaskLabel(`Finding ${displayName} references…`);
      try {
        const result = await queryReferences({
          languageId,
          file: filePath,
          line: Math.max(0, point.lineNumber - 1),
          character: Math.max(0, point.column - 1),
          standard,
          includeDeclaration: true,
          ...overlays,
        });
        const after = getWorkspaceContext();
        if (
          seq !== requestSeq.current ||
          after.isSwitching ||
          after.workspaceId !== snap.workspaceId ||
          after.generation !== snap.generation
        ) {
          return;
        }
        setDialog({
          kind: "references",
          languageId,
          sourceFile: filePath,
          sourceLine: point.lineNumber,
          sourceColumn: point.column,
          provider: result.provider,
          locations: result.locations,
          error: null,
        });
      } catch (reason) {
        const after = getWorkspaceContext();
        if (
          seq !== requestSeq.current ||
          after.isSwitching ||
          after.workspaceId !== snap.workspaceId ||
          after.generation !== snap.generation
        ) {
          return;
        }
        setDialog({
          kind: "references",
          languageId,
          sourceFile: filePath,
          sourceLine: point.lineNumber,
          sourceColumn: point.column,
          provider: null,
          locations: [],
          error: cleanBridgeError(reason, `Could not find ${displayName} references.`),
        });
      } finally {
        if (seq === requestSeq.current) {
          setTaskLabel(null);
        }
      }
    },
    [],
  );

  const showCallHierarchy = useCallback(
    async (
      languageId: ManagedRefactorLanguageId,
      filePath: string,
      point: EditorPoint,
      standard?: string,
    ) => {
      const { queryCallHierarchy, isFileDirty, getUnsavedOverlays, getWorkspaceContext } =
        latest.current;
      const snap = getWorkspaceContext();
      if (!snap.workspaceId || snap.isSwitching || snap.isMetadataLoading) return;
      if (!queryCallHierarchy || !supportsManagedNavigation(languageId)) return;

      const displayName = managedLanguageDisplayName(languageId);
      if (isFileDirty(filePath) && !getUnsavedOverlays) {
        setDialog({
          kind: "callHierarchy",
          languageId,
          sourceFile: filePath,
          sourceLine: point.lineNumber,
          sourceColumn: point.column,
          provider: null,
          locations: [],
          callHierarchy: null,
          error: `Save ${filePath} before inspecting ${displayName} call hierarchy.`,
        });
        return;
      }

      const overlays = getUnsavedOverlays?.(languageId, filePath);
      const seq = ++requestSeq.current;
      setTaskLabel(`Inspecting ${displayName} call hierarchy…`);
      try {
        const result = await queryCallHierarchy({
          languageId,
          file: filePath,
          line: Math.max(0, point.lineNumber - 1),
          character: Math.max(0, point.column - 1),
          direction: "both",
          standard,
          ...overlays,
        });
        const after = getWorkspaceContext();
        if (
          seq !== requestSeq.current ||
          after.isSwitching ||
          after.workspaceId !== snap.workspaceId ||
          after.generation !== snap.generation
        ) {
          return;
        }
        setDialog({
          kind: "callHierarchy",
          languageId,
          sourceFile: filePath,
          sourceLine: point.lineNumber,
          sourceColumn: point.column,
          provider: result.provider,
          locations: [],
          callHierarchy: result,
          error: null,
        });
      } catch (reason) {
        const after = getWorkspaceContext();
        if (
          seq !== requestSeq.current ||
          after.isSwitching ||
          after.workspaceId !== snap.workspaceId ||
          after.generation !== snap.generation
        ) {
          return;
        }
        setDialog({
          kind: "callHierarchy",
          languageId,
          sourceFile: filePath,
          sourceLine: point.lineNumber,
          sourceColumn: point.column,
          provider: null,
          locations: [],
          callHierarchy: null,
          error: cleanBridgeError(reason, `Could not inspect ${displayName} call hierarchy.`),
        });
      } finally {
        if (seq === requestSeq.current) {
          setTaskLabel(null);
        }
      }
    },
    [],
  );

  const closeDialog = useCallback(() => {
    setDialog(null);
  }, []);

  return {
    taskLabel,
    isNavigating: taskLabel !== null,
    dialog,
    goToDefinition,
    goToTypeDefinition,
    goToImplementation,
    findReferences,
    showCallHierarchy,
    selectLocation,
    closeDialog,
  };
}
