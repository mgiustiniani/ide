import { useCallback, useEffect, useRef, useState } from "react";
import type {
  EditorPoint,
  LanguageNavigationLocation,
  LanguageNavigationRequest,
  LanguageNavigationResult,
  LanguageRange,
  LanguageUnsavedOverlay,
  ManagedRefactorLanguageId,
} from "@ide/contracts";
import { managedLanguageDisplayName } from "./useMultiLanguageDiagnosticsController";

export function supportsManagedNavigation(languageId: ManagedRefactorLanguageId): boolean {
  return languageId !== "groovy";
}

export interface LanguageLocationsDialogState {
  readonly kind: "definitions" | "references";
  readonly languageId: ManagedRefactorLanguageId;
  readonly sourceFile: string;
  readonly sourceLine: number;
  readonly sourceColumn: number;
  readonly provider: string | null;
  readonly locations: readonly LanguageNavigationLocation[];
  readonly error: string | null;
}

export interface UseMultiLanguageNavigationControllerOptions {
  queryDefinition?: (request: LanguageNavigationRequest) => Promise<LanguageNavigationResult>;
  queryReferences?: (request: LanguageNavigationRequest) => Promise<LanguageNavigationResult>;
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

  const goToDefinition = useCallback(
    async (
      languageId: ManagedRefactorLanguageId,
      filePath: string,
      point: EditorPoint,
      standard?: string,
    ) => {
      const {
        queryDefinition,
        isFileDirty,
        getUnsavedOverlays,
        getWorkspaceContext,
        navigateToLocation,
      } = latest.current;
      const snap = getWorkspaceContext();
      if (!snap.workspaceId || snap.isSwitching || snap.isMetadataLoading) return;
      if (!queryDefinition || !supportsManagedNavigation(languageId)) return;

      const displayName = managedLanguageDisplayName(languageId);
      if (isFileDirty(filePath) && !getUnsavedOverlays) {
        setDialog({
          kind: "definitions",
          languageId,
          sourceFile: filePath,
          sourceLine: point.lineNumber,
          sourceColumn: point.column,
          provider: null,
          locations: [],
          error: `Save ${filePath} before resolving ${displayName} definitions.`,
        });
        return;
      }

      const overlays = getUnsavedOverlays?.(languageId, filePath);
      const seq = ++requestSeq.current;
      setTaskLabel(`Resolving ${displayName} definition…`);
      try {
        const result = await queryDefinition({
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
          kind: "definitions",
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
          kind: "definitions",
          languageId,
          sourceFile: filePath,
          sourceLine: point.lineNumber,
          sourceColumn: point.column,
          provider: null,
          locations: [],
          error: cleanBridgeError(reason, `Could not resolve ${displayName} definition.`),
        });
      } finally {
        if (seq === requestSeq.current) {
          setTaskLabel(null);
        }
      }
    },
    [],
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

  const closeDialog = useCallback(() => {
    setDialog(null);
  }, []);

  return {
    taskLabel,
    isNavigating: taskLabel !== null,
    dialog,
    goToDefinition,
    findReferences,
    selectLocation,
    closeDialog,
  };
}
