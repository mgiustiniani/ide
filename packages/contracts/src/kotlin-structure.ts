import type { JavaPlatformSourceAssociation } from "./java-platform-source";
import type { JavaProjectContextSettings, JavaProjectOperationContext } from "./java-project-context";
import type { LanguageDiagnostic, LanguagePosition, LanguageRange } from "./language-service";
import type { RefactorKitAffectedFile } from "./refactorkit";

export interface KotlinCompilerSettings {
  compilerJar: string;
  compilerClasspath: string[];
  formatterJar?: string;
  verifiedRepository?: string;
  verifiedSharedGradleCache?: string;
}

export class KotlinCompilerSettingsRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KotlinCompilerSettingsRequiredError";
  }
}

export class KotlinFormatterSettingsRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KotlinFormatterSettingsRequiredError";
  }
}

export class KotlinProjectJdkRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KotlinProjectJdkRequiredError";
  }
}

export class KotlinScriptToolchainRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KotlinScriptToolchainRequiredError";
  }
}

export interface KotlinStructureRequest extends Omit<JavaProjectContextSettings, "gradle"> {
  workspaceId: string;
  workspaceGeneration: number;
  requestId: string;
  path: string;
  text: string;
  gradleContext?: JavaProjectOperationContext;
}

export interface KotlinStructureResult {
  requestId: string;
  path: string;
  truncated: boolean;
  symbols: Array<{ name: string; kind: string; range: LanguageRange; qualifiedName?: string }>;
  references?: KotlinStructureResult["symbols"];
  parameterHints?: KotlinParameterHint[];
  inferredTypeHints?: KotlinInferredTypeHint[];
  parameterHintLines?: KotlinParameterHintLines;
}

export interface KotlinParameterHintLines {
  startLine: number;
  endLine: number;
}

export interface KotlinParameterHint {
  name: string;
  position: LanguagePosition;
}

export interface KotlinInferredTypeHint {
  type: string;
  position: LanguagePosition;
}

export interface KotlinWorkspaceSymbolRequest {
  workspaceId: string;
  workspaceGeneration: number;
  requestId: string;
  context: JavaProjectOperationContext;
  query: string;
}

export interface KotlinEntryPointRequest extends Omit<KotlinWorkspaceSymbolRequest, "query"> {
  scope: { providerId: string; moduleId: string; sourceSetId: string };
  /** Workspace-relative saved file and optional zero-based UTF-16 position. */
  sourceSelection?: { path: string; contentSha256: string; position?: LanguagePosition };
}

export interface KotlinEntryPoint {
  binaryName: string;
  source: { path: string; range: LanguageRange };
  contentSha256: string;
}

export interface KotlinEntryPointResult {
  requestId: string;
  complete: false;
  truncated: boolean;
  total: number;
  candidates: KotlinEntryPoint[];
}

export interface KotlinWorkspaceSymbolScope {
  buildModelProviderId: string;
  moduleId: string;
  sourceSetId: string;
  sourceSetKind: "main" | "test";
}

export interface KotlinWorkspaceSymbol {
  id: string;
  name: string;
  kind: string;
  location: { path: string; range: LanguageRange };
  contentSha256: string;
  sourceSet: KotlinWorkspaceSymbolScope;
}

export interface KotlinWorkspaceSymbolResult {
  requestId: string;
  complete: boolean;
  truncated: boolean;
  total: number;
  unownedFiles: number;
  omittedSourceSets: Array<KotlinWorkspaceSymbolScope & { code: string }>;
  symbols: KotlinWorkspaceSymbol[];
}

export interface KotlinDependencySourceDocument {
  uri: string;
  associationHash: string;
  sourceEntry: string;
  componentId: string;
  content: string;
  range: LanguageRange;
}

export interface KotlinPlatformSourceDocument {
  association: JavaPlatformSourceAssociation;
  content: string;
  range: LanguageRange;
}

export interface KotlinDefinitionResult {
  requestId: string;
  path: string;
  location: { path: string; range: LanguageRange; savedText?: string } | null;
  dependencySource?: KotlinDependencySourceDocument;
  platformSource?: KotlinPlatformSourceDocument;
}

export type KotlinTestSourceRequest = {
  workspaceId: string;
  workspaceGeneration: number;
  requestId: string;
  context: JavaProjectOperationContext;
  providerId: string;
  moduleId: string;
  sourceSetId: string;
} & (
  | { className: string; methodName?: string; methodDescriptor?: string; sourceSelection?: never;
      classMethodCandidates?: Array<{ methodName: string; methodDescriptor: string }> }
  | { className?: never; methodName?: never; methodDescriptor?: never; classMethodCandidates?: never; sourceSelection: {
      path: string; contentSha256: string; position: LanguagePosition;
    } }
);

type KotlinTestIdentity = {
  className: string;
  methodName: string;
} & (
  | { framework: "junit4" | "junit-jupiter"; methodDescriptor: "()V" }
  | { framework: "junit-jupiter";
      methodDescriptor: "(B)V" | "(C)V" | "(D)V" | "(F)V" | "(I)V" | "(J)V" | "(S)V" | "(Z)V" | "(Ljava/lang/String;)V" }
);

export type KotlinTestSourceResult =
  | { requestId: string; status: "unavailable"; reason?: string }
  | { requestId: string; status: "ready"; location: { path: string; range: LanguageRange; savedText: string };
      testIdentity?: KotlinTestIdentity };

export interface KotlinReferencesResult {
  requestId: string;
  path: string;
  total: number;
  truncated: boolean;
  complete: false;
  sourceSetKind?: "test";
  testMainDeclarationAnalyzed?: true;
  sameModuleKotlinTestsAnalyzed?: boolean;
  sameModuleJavaMethodReferencesAnalyzed?: true;
  downstreamMainAnalyzed?: true;
  dependentMainModuleCount?: number;
  scriptCoverage?:
    | "same-script-kotlin-direct-calls"
    | "same-script-kotlin-property-accesses"
    | "same-script-kotlin-parameter-references"
    | "same-script-kotlin-type-references";
  scriptIncludesCallableReferences?: true;
  references: Array<{ path: string; range: LanguageRange; accessKind?: "read" | "write" | "read-write" | "callable-reference" | "copy-argument" }>;
  savedFiles: Record<string, string>;
}

export interface KotlinDraftReferencesResult extends KotlinReferencesResult {
  kind: "references";
  version: number;
  draftVersions: Record<string, number>;
  sameModuleSavedJavaCallersAnalyzed?: true;
  sameModuleJavaDraftCallersAnalyzed?: true;
  sameModuleMixedDraftCallersAnalyzed?: true;
}

interface KotlinNavigationDeclaration {
  name: string;
  path: string;
  range: LanguageRange;
}

export interface KotlinImplementationsResult {
  requestId: string;
  path: string;
  rootName: string;
  scopeComplete: boolean;
  implementations: KotlinNavigationDeclaration[];
  savedFiles: Record<string, string>;
}

export interface KotlinDraftImplementationsResult extends KotlinImplementationsResult {
  kind: "implementations";
  version: number;
  draftVersions: Record<string, number>;
}

export interface KotlinTypeHierarchyResult {
  requestId: string;
  path: string;
  root: KotlinNavigationDeclaration;
  scopeComplete: boolean;
  supertypes: KotlinNavigationDeclaration[];
  subtypes: KotlinNavigationDeclaration[];
  savedFiles: Record<string, string>;
}

export interface KotlinDraftTypeHierarchyResult extends KotlinTypeHierarchyResult {
  kind: "typeHierarchy";
  version: number;
  draftVersions: Record<string, number>;
}

interface KotlinCallHierarchyEntry extends KotlinNavigationDeclaration {
  callSites: Array<{ path: string; range: LanguageRange }>;
}

export interface KotlinCallHierarchyResult {
  requestId: string;
  path: string;
  root: KotlinNavigationDeclaration;
  scopeComplete: boolean;
  callers: KotlinCallHierarchyEntry[];
  callees: KotlinCallHierarchyEntry[];
  savedFiles: Record<string, string>;
}

export interface KotlinDraftCallHierarchyResult extends KotlinCallHierarchyResult {
  kind: "callHierarchy";
  version: number;
  draftVersions: Record<string, number>;
}

interface KotlinEditPreviewBase {
  requestId: string;
  path: string;
  planId: string;
  diff: string;
  warnings: string[];
  snapshotHash: string;
  contextHash: string;
  toolchainProjectionHash: string;
  canApply: boolean;
}

interface KotlinJvmCallableBinding {
  kind: "callable";
  ownerBinaryName: string;
  memberName: string;
  descriptor: string;
}

export interface KotlinRenamePreview extends KotlinEditPreviewBase {
  operation: "renameSymbol";
  newName: string;
  occurrences: number;
  provenCallableReferenceTokenCount?: number;
  propertyDelegateKind?: "standard-lazy";
  renameScope?: "public-jvm";
  renameTargetKind?: "function" | "type" | "property";
  functionDeclarationKind?: "member" | "top-level-extension";
  jvmCallableBindings?: { before: KotlinJvmCallableBinding; after: KotlinJvmCallableBinding };
  affectedFiles?: string[];
}

export interface KotlinOrganizeImportsPreview extends KotlinEditPreviewBase {
  operation: "organizeImports";
}

export interface KotlinFormatPreview extends KotlinEditPreviewBase {
  operation: "formatFile";
}

export interface KotlinMovePreview extends KotlinEditPreviewBase {
  operation: "moveDeclaration";
  targetPackage: string;
  destination: string;
  callers: string[];
}

export interface KotlinSafeDeletePreview extends KotlinEditPreviewBase {
  operation: "safeDelete";
}

export interface KotlinExtractVariablePreview extends KotlinEditPreviewBase {
  operation: "extractVariable";
  newName: string;
}

export interface KotlinInlineVariablePreview extends KotlinEditPreviewBase {
  operation: "inlineVariable";
}

export interface KotlinInlineMethodProposal {
  operation: "inlineMethod";
  requestId: string;
  path: string;
  diff: string;
  warnings: string[];
  canApply: false;
}

export interface KotlinExtractMethodProposal extends Omit<KotlinInlineMethodProposal, "operation"> {
  operation: "extractMethod";
  newName: string;
}

export interface KotlinExtractMethodPreview extends KotlinEditPreviewBase {
  operation: "extractMethod";
  newName: string;
}

export interface KotlinInlineMethodPreview extends KotlinEditPreviewBase {
  operation: "inlineMethod";
}

export type KotlinChangeSignatureOperation =
  "changeSignature.reorderParameters" | "changeSignature.addParameter" | "changeSignature.removeParameter" | "changeSignature.changeParameterType";

export interface KotlinChangeSignatureParameters {
  requestId: string;
  path: string;
  functionName: string;
  parameters: Array<{
    name: string;
    type: "kotlin.Int" | "kotlin.Long" | "kotlin.Boolean" | "kotlin.Byte" | "kotlin.Char" | "kotlin.Short"
      | "kotlin.Float" | "kotlin.Double" | "kotlin.String";
    defaultValue?: number;
    defaultExpression?: string;
  }>;
}

export interface KotlinReorderParametersPreview extends KotlinEditPreviewBase {
  operation: "changeSignature.reorderParameters";
  order: string[];
}

export interface KotlinAddParameterPreview extends KotlinEditPreviewBase {
  operation: "changeSignature.addParameter";
  parameterName: string;
  defaultArgument: number;
}

export interface KotlinRemoveParameterPreview extends KotlinEditPreviewBase {
  operation: "changeSignature.removeParameter";
  parameterName: string;
}

export interface KotlinChangeParameterTypePreview extends KotlinEditPreviewBase {
  operation: "changeSignature.changeParameterType";
  parameterName: string;
  affectedFiles?: string[];
}

export interface KotlinChangeReturnTypePreview extends KotlinEditPreviewBase {
  operation: "changeSignature.changeReturnType";
  affectedFiles?: string[];
}

export type KotlinEditPreview = KotlinRenamePreview | KotlinOrganizeImportsPreview | KotlinFormatPreview |
  KotlinMovePreview | KotlinSafeDeletePreview | KotlinExtractVariablePreview | KotlinInlineVariablePreview |
  KotlinInlineMethodProposal | KotlinInlineMethodPreview | KotlinExtractMethodProposal | KotlinExtractMethodPreview | KotlinReorderParametersPreview | KotlinAddParameterPreview | KotlinRemoveParameterPreview | KotlinChangeParameterTypePreview | KotlinChangeReturnTypePreview;

export interface KotlinEditMutation {
  path: string;
  transactionId: string;
  warnings: string[];
  changedFiles?: RefactorKitAffectedFile[];
}

export interface KotlinDiagnosticsResult {
  requestId: string;
  path: string;
  /** The provider checked Gradle Kotlin DSL syntax without evaluating the build. */
  analysisMode?: "syntax-only";
  diagnostics: LanguageDiagnostic[];
  otherDiagnostics: number;
}

export interface KotlinDraftDiagnosticsResult {
  kind: "diagnostics";
  requestId: string;
  path: string;
  version: number;
  analysisMode?: "syntax-only";
  diagnostics: LanguageDiagnostic[];
  total: number;
  truncated: boolean;
  mainDependencyDraftAnalyzed?: true;
}

export interface KotlinDraftOverlayDocument {
  path: string;
  text: string;
  version: number;
}

export type KotlinDraftDefinitionResult<Kind extends "definition" | "typeDefinition" = "definition"> = {
  kind: Kind;
  requestId: string;
  path: string;
  version: number;
} & (
  | {
      dependencySource?: never;
      platformSource?: never;
      location: { path: string; range: LanguageRange } & (
        | { version: number; savedText?: never }
        | { savedText: string; version?: never }
      );
    }
  | { location?: never; platformSource?: never; dependencySource: KotlinDependencySourceDocument }
  | (Kind extends "typeDefinition"
      ? { location?: never; dependencySource?: never; platformSource: KotlinPlatformSourceDocument }
      : never)
);

export type KotlinDraftQuery = KotlinDraftOverlayDocument & (
  | { kind: "completion" | "hover" | "signatureHelp" | "quickFix"; position: LanguagePosition }
  | { kind: "format"; position?: never; formatLines?: { startLine: number; endLine: number } }
  | { kind: "organizeImports"; position?: never }
  | { kind: "documentSymbols"; position?: never; parameterHintLines?: KotlinParameterHintLines }
);

export type KotlinCompletionSymbolKind =
  | "function" | "method" | "constructor" | "class" | "object" | "interface" | "enum" | "annotation"
  | "property" | "field" | "parameter" | "variable" | "constant" | "type_alias";

export type KotlinDraftResult = {
  path: string;
  version: number;
} & (
  | { kind: "completion"; incomplete: boolean; items: Array<{
      label: string; detail?: string; range: LanguageRange; newText: string; symbolKind?: KotlinCompletionSymbolKind;
    }> }
  | { kind: "format"; formattedText: string }
  | { kind: "hover"; text: string; range?: LanguageRange }
  | { kind: "quickFix"; qualifiedName: string; edit: { range: LanguageRange; newText: string } }
  | { kind: "organizeImports"; edit?: { range: LanguageRange; newText: string } }
  | { kind: "documentSymbols"; symbols: KotlinStructureResult["symbols"]; references?: KotlinStructureResult["symbols"];
      parameterHints?: KotlinParameterHint[]; inferredTypeHints?: KotlinInferredTypeHint[]; parameterHintLines?: KotlinParameterHintLines }
  | { kind: "signatureHelp"; signatures: Array<{
      label: string; parameters: Array<{ label: string; labelRange?: [number, number] }>; activeParameter?: number;
    }>; activeSignature: number; activeParameter: number }
);
