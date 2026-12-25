import type { LanguagePosition, LanguageRange } from "./language-service";
import type { RefactorKitCapabilities } from "./refactorkit";

export type SavedCSymbolOperation = "search" | "definition" | "references";

export function supportsSavedCCursorNavigation(capabilities: RefactorKitCapabilities | null): boolean {
  const methods = capabilities?.methods?.filter(method => method.name === "intelligence.query") ?? [];
  const [method] = methods;
  return methods.length === 1 && method?.requiresProject === true && method.writesWorkspace === false &&
    method.features?.cSavedCompilerPositionNavigationV1 === true;
}

export function supportsSavedCRenamePreview(capabilities: RefactorKitCapabilities | null): boolean {
  const methods = capabilities?.methods?.filter(method => method.name === "c.preview") ?? [];
  const [method] = methods;
  return methods.length === 1 && method?.requiresProject === true && method.writesWorkspace === false;
}

const methods = {
  search: { name: "symbol.search", scope: "cCapturedDeclarations" },
  definition: { name: "symbol.definition", scope: "cCapturedFamily" },
  references: { name: "symbol.references", scope: "cCapturedFamily" },
} as const;

export function supportsSavedCSymbolOperation(
  capabilities: RefactorKitCapabilities | null,
  operation: SavedCSymbolOperation,
): boolean {
  const { name, scope } = methods[operation];
  const matches = capabilities?.methods?.filter((method) => method.name === name) ?? [];
  const [method] = matches;
  return matches.length === 1 && method?.requiresProject === true && method.writesWorkspace === false &&
    method.features?.cSavedCompilerSnapshotV1 === true && method.features.cUtf16Columns === true &&
    method.features[scope] === true;
}

export interface CSavedToolchain {
  clang: string;
  clangd: string;
  clangFormat: string;
}

export interface CSymbolAuthority {
  readonly symbol: string;
  readonly snapshotHash: string;
  readonly compilationContextHash: string;
  readonly compilerSha256: string;
}

export interface CSymbolLocation extends LanguageRange {
  readonly path: string;
}

export interface CSymbolDeclaration {
  readonly name: string;
  readonly kind: string;
  readonly translationUnit: string;
  readonly location: CSymbolLocation;
  readonly authority: CSymbolAuthority;
}

export interface CSavedCursor {
  path: string;
  position: LanguagePosition;
  text: string;
}

export interface CSavedCursorAuthority {
  path: string;
  position: LanguagePosition;
  sha256: string;
  symbol: string;
  snapshotHash: string;
  compilationContextHash: string;
}

export type SavedCSymbolAction =
  | { kind: "search"; query: string }
  | { kind: "definition" | "references"; selected: CSymbolAuthority }
  | { kind: "openReference"; selected: CSymbolAuthority; location: CSymbolLocation }
  | { kind: "definitionAtCursor" | "referencesAtCursor"; source: CSavedCursor }
  | { kind: "openCursorReference" | "openCursorDefinition"; selected: CSavedCursorAuthority; location: CSymbolLocation };

export interface SavedCSymbolApproval {
  approvalId: string;
  workspaceId: string;
  authorityRevision: number;
  toolchain: CSavedToolchain;
}

export interface SavedCSymbolRequest {
  requestId: string;
  approvalId: string;
  operation: SavedCSymbolAction;
}

export interface CSymbolCoverage {
  readonly total: number;
  readonly truncated: boolean;
}

export type SavedCSymbolResult =
  | { kind: "search"; declarations: readonly CSymbolDeclaration[]; coverage: CSymbolCoverage | null }
  | { kind: "references"; locations: readonly CSymbolLocation[]; coverage: CSymbolCoverage | null }
  | { kind: "cursorReferences"; locations: readonly CSymbolLocation[]; authority: CSavedCursorAuthority; definition?: CSymbolLocation }
  | { kind: "open"; location: CSymbolLocation; content: string };

export interface SavedCRenameRequest {
  reviewId: string;
  approvalId: string;
  source: CSavedCursor;
  newName: string;
}

export interface SavedCRenameReview {
  reviewId: string;
  renderedDiff: string;
  affectedFiles: readonly string[];
  warnings: readonly string[];
  diagnostics: readonly { severity: "error" | "warning" | "information" | "hint"; message: string }[];
  applyEligible: boolean;
}

export type SavedCRenameMutation =
  | { kind: "applied"; transactionId: string; path: string }
  | { kind: "rolledBack"; path: string }
  | { kind: "refused" | "uncertain"; message: string };
