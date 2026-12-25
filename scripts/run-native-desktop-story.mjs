#!/usr/bin/env node

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants as fsConstants, createReadStream } from "node:fs";
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { discoverCucumberSelection } from "./cucumber-selection.mjs";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const cucumberEntry = path.join(repositoryRoot, "node_modules/@cucumber/cucumber/bin/cucumber.js");
const defaultApplicationPath = path.join(
  repositoryRoot,
  "apps/desktop/src-tauri/target/release/ide-desktop",
);
const defaultArtifactRoot = path.join(repositoryRoot, "test-results/native-desktop-story");
export const NATIVE_DESKTOP_BUILD_TIMEOUT_MS = 600_000;
export const NATIVE_DESKTOP_OUTER_TIMEOUT_MS = 90_000;
export const NATIVE_DESKTOP_SANDBOX_STOP_TIMEOUT_MS = 2_000;
export const NATIVE_DESKTOP_DESIRED_WEBVIEW_WIDTH = 1440;
export const NATIVE_DESKTOP_DESIRED_WEBVIEW_HEIGHT = 900;
const PROCESS_STOP_TIMEOUT_MS = 2_000;
const NATIVE_JAVA_IMPORT_TAG = "@REQ-REFACTORKIT-JAVA-IMPORT-002";
const NATIVE_JAVA_IMPORT_PYTHON_PATH = "/usr/bin/python3";
const NATIVE_JAVA_IMPORT_GTK_PREFLIGHT =
  "import gi; gi.require_version('Gtk', '3.0'); from gi.repository import Gtk";

const supportedProfiles = new Set([
  "implementedDesktopTauriWebdriver",
  "desktopTauriWebdriver",
  "desktopFileOpenNativeGui",
  "desktopFileOpenAppImageNativeGui",
  "workspaceSwitcherAppImageNativeGui",
  "workspaceFolderOpenAppImageNativeGui",
  "workspaceCloneAppImageNativeGui",
  "xcom2UnrealScriptEditorNativeGui",
  "xcom2UnrealScriptEditorAppImageNativeGui",
  "editorPathIdentityAppImageNativeGui",
  "javaSourceFileCreationNativeGui",
  "javaLargePackageAppImageNativeGui",
  "javaCompilerAndSourceCreationAppImageNativeGui",
  "desktopStartupResponsivenessNativeGui",
  "editorRecoveryNativeGui",
  "editorDiskComparisonNativeGui",
  "editorBufferReviewAppImageNativeGui",
  "editorAppImageReplacementNativeGui",
  "editorDiskComparisonFormatRaceNativeGui",
  "editorDiskComparisonFormatRaceAppImageNativeGui",
  "editorExternalChangesNativeGui",
  "editorRecoveryHistoryNativeGui",
  "editorRecoveryFailuresNativeGui",
  "editorRecoveryCapacityCorruptionNativeGui",
  "editorStorageFullNativeGui",
  "editorCloseGuardsNativeGui",
  "javaExecutionNativeGui",
  "javaFlightRecorderNativeGui",
  "javaFlightRecorderAppImageNativeGui",
  "javaBuildToolsNativeGui",
  "javaFailsafeReactorNativeGui",
  "javaFailsafeReactorAppImageNativeGui",
  "javaDebuggerNativeGui",
  "javaDebuggerAppImageNativeGui",
  "workspaceTerminalNativeGui",
  "workspaceTerminalAppImageNativeGui",
  "workspaceTerminalRecoveryAppImageNativeGui",
  "workspaceAgentWorkbenchAppImageNativeGui",
  "workspaceAgentConversationHistoryAppImageNativeGui",
  "workspaceAgentConversationFollowUpAppImageNativeGui",
  "workspaceAgentConversationStartAppImageNativeGui",
  "workspaceMultipleHarnessesAppImageNativeGui",
  "workspaceLocalModelTerminalAppImageNativeGui",
  "workspaceLocalModelPresetsAppImageNativeGui",
  "desktopAppearanceAppImageNativeGui",
  "desktopPanelLayoutPreferencesAppImageNativeGui",
  "desktopWorkbenchKeymapAppImageNativeGui",
  "workspaceCodexTerminalAppImageNativeGui",
  "javaJdiDebuggerNativeGui",
  "javaJdiDebuggerAppImageNativeGui",
  "javaClassChangeReviewNativeGui",
  "javaDropFrameNativeGui",
  "javaRestartExecutionNativeGui",
  "javaExecutionCommandsNativeGui",
  "javaJdiRunToCursorNativeGui",
  "javaTestJvmNativeGui",
  "javaCoverageNativeGui",
  "javaCoverageAppImageNativeGui",
  "javaConditionalDebuggerNativeGui",
  "javaConditionalDebuggerAppImageNativeGui",
  "javaExceptionBreakpointsNativeGui",
  "javaAttachDebuggerNativeGui",
  "javaFileOperationsNativeGui",
  "javaTestDiscoveryNativeGui",
  "javaTestNgDiscoveryNativeGui",
  "javaJupiterTestExecutionNativeGui",
  "javaTestNgTestExecutionNativeGui",
  "javaPlainJdkTestNgNativeGui",
  "javaPlainJdkTestNgAppImageNativeGui",
  "javaWorkingDirectoryNativeGui",
  "java8MavenRunNativeGui",
  "java8MavenRunAppImageNativeGui",
  "javaApplicationInputNativeGui",
  "javaCursorNavigationNativeGui",
  "javaCursorNavigationAppImageNativeGui",
  "javaSavedSymbolsAppImageNativeGui",
  "javaGradleSavedSymbolsAppImageNativeGui",
  "javaClosedOverlayNavigationAppImageNativeGui",
  "javaOverlayDefinitionCancellationAppImageNativeGui",
  "javaCodeActionsNativeGui",
  "javaOnTypeFormattingNativeGui",
  "javaJavadocNativeGui",
  "javaLanguageResponsivenessNativeGui",
  "javaLanguageResponsivenessAppImageNativeGui",
  "javaOrganizeImportsNativeGui",
  "javaParameterRenameNativeGui",
  "javaCrossFileRenameNativeGui",
  "javaSemanticTypeRenameNativeGui",
  "javaMultiDocumentCodeActionNativeGui",
  "javaTryCatchCodeActionNativeGui",
  "javaFormatterProfileNativeGui",
  "javaLocalRenameNativeGui",
  "javaLanguageIntelligenceNativeGui",
  "javaJdtlsRuntimePreferenceNativeGui",
  "javaJdtlsCompatiblePathAppImageNativeGui",
  "javaSearchEverywhereNativeGui",
  "javaTemplatesNativeGui",
  "javaLibraryNavigationNativeGui",
  "javaModularLibraryNavigationNativeGui",
  "javaPlatformSourceNativeGui",
  "javaProjectContextNativeGui",
  "javaDependencyCyclesAppImageNativeGui",
  "javaDependencyCycleCancellationAppImageNativeGui",
  "javaModuleRelationshipsAppImageNativeGui",
  "javaReferenceBackendNativeGui",
  "javaReferenceBackendAppImageNativeGui",
  "javaCompactSourceNativeGui",
  "javaGradleCompactSourceNativeGui",
  "javaNamedModuleSourceCreationNativeGui",
  "javaGradleProjectModelNativeGui",
  "javaGradleJpmsV5NativeGui",
  "javaMavenJpmsV5NativeGui",
  "javaGradlePreviewNativeGui",
  "javaMavenFailsafeContextNativeGui",
  "javaMavenFailsafeContextAppImageNativeGui",
  "javaMavenTestJvmSelectionAppImageNativeGui",
  "javaSelectedTestDebuggerNativeGui",
  "javaSelectedTestDebuggerAppImageNativeGui",
  "javaFailedTestDebuggerNativeGui",
  "javaFailedTestDebuggerAppImageNativeGui",
  "javaMavenFailedTestDebuggerAppImageNativeGui",
  "javaFrameworkTestDebuggerNativeGui",
  "javaMavenModuleRenameNativeGui",
  "javaMavenModuleCreateNativeGui",
  "javaGradleModuleCreateNativeGui",
  "javaModuleCreationAppImageNativeGui",
  "javaModuleRenameAppImageNativeGui",
  "javaGradleModuleRenameInboundAppImageNativeGui",
  "javaGradleApplicationModuleRenameAppImageNativeGui",
  "javaProjectTestTemplatesNativeGui",
  "javaProjectTestTemplatesGradleNativeGui",
  "javaProjectScaffoldNativeGui",
  "kotlinJvmScaffoldNativeGui",
  "kotlinJvmScaffoldRunNativeGui",
  "kotlinJvmScaffoldRunAppImageNativeGui",
  "javaSpringBootStarterAppImageNativeGui",
  "javaSpringBootGradleStarterAppImageNativeGui",
  "java26ScaffoldNativeGui",
  "java26ScaffoldAppImageNativeGui",
  "java26ScaffoldBuildNativeGui",
  "java26ScaffoldWrapperBuildAppImageNativeGui",
  "java27ScaffoldWrapperBuildAppImageNativeGui",
  "javaUnsupportedReleaseContextNativeGui",
  "java26ProjectContextNativeGui",
  "java26ProjectContextAppImageNativeGui",
  "java26MavenContextNativeGui",
  "java26GradleContextNativeGui",
  "java27ProjectContextNativeGui",
  "java27ProjectContextAppImageNativeGui",
  "java27GradleContextNativeGui",
  "java27MavenContextNativeGui",
  "java27PreviewSourceOwnershipNativeGui",
  "java27V7OwnerOnlySourceOwnershipNativeGui",
  "java27V7JdtlsDefinitionNativeGui",
  "java27PreviewImportNativeGui",
  "javaProjectTextSearchNativeGui",
  "typeScriptSymbolNavigationNativeGui",
  "typeScriptSymbolNavigationAppImageNativeGui",
  "cSymbolNavigationNativeGui",
  "cSymbolNavigationAppImageNativeGui",
  "cIndependentMethodCatalogAppImageNativeGui",
  "cCursorNavigationAppImageNativeGui",
  "cCursorFeedbackAppImageNativeGui",
  "cParallelReferenceFamilyAppImageNativeGui",
  "mixedCTypeScriptNavigationAppImageNativeGui",
  "cLegacyRenameAppImageNativeGui",
  "cManagedRenameAppImageNativeGui",
  "javaEntryPointsNativeGui",
  "javaDeclaredProjectNativeGui",
  "javaDeclaredProjectTestsNativeGui",
  "javaEditorDiagnosticsNativeGui",
  "javaEditorDiagnosticsAppImageNativeGui",
  "java26EditorDiagnosticsNativeGui",
  "java26TestSourceEditorDiagnosticsNativeGui",
  "java26EditorDiagnosticsAppImageNativeGui",
  "javaGradleEditorDiagnosticsNativeGui",
  "javaMultiModuleEditorDiagnosticsNativeGui",
  "javaTestSourceEditorDiagnosticsNativeGui",
  "javaMetadataOnlyEditorDiagnosticsNativeGui",
  "javaExternalSourceEditorDiagnosticsNativeGui",
  "javaProjectExecutionNativeGui",
  "javaGradleDiagnosticsNativeGui",
  "javaGradleDiagnosticsAppImageNativeGui",
  "javaMavenPreparationAppImageNativeGui",
  "javaProjectWorkingDirectoryNativeGui",
  "javaProjectWorkingDirectoryAppImageNativeGui",
  "javaProjectWrapperNativeGui",
  "javaProjectCustomOutputNativeGui",
  "javaProjectDebuggerNativeGui",
  "javaProjectExecutionAndDebuggerAppImageNativeGui",
  "javaProjectDebuggerAppImageNativeGui",
  "javaGradleProjectExecutionNativeGui",
  "javaGradleMixedJvmNativeGui",
  "javaGradleKotlinDefinitionNativeGui",
  "javaGradleKotlinDefinitionAppImageNativeGui",
  "kotlinGradleReadsAppImageNativeGui",
  "kotlinMavenReadsAppImageNativeGui",
  "kotlinBinarySignatureAppImageNativeGui",
  "kotlinDependencySourceAppImageNativeGui",
  "kotlinAttachedExpressionTypeDefinitionAppImageNativeGui",
  "kotlinPlatformExpressionTypeDefinitionAppImageNativeGui",
  "refactorKitRuntimeSelectionAppImageNativeGui",
  "kotlinDependencySourceCancellationAppImageNativeGui",
  "kotlinDependencyPropertyAppImageNativeGui",
  "kotlinDependencySuspendAppImageNativeGui",
  "kotlinDependencyGenericReceiverAppImageNativeGui",
  "kotlinWorkspaceGenericSignatureAppImageNativeGui",
  "kotlinTypedHoverAppImageNativeGui",
  "kotlinValueHoverAppImageNativeGui",
  "kotlinReceiverCompletionAppImageNativeGui",
  "kotlinArgumentNameCompletionAppImageNativeGui",
  "kotlinConstructorInferenceCompletionAppImageNativeGui",
  "kotlinDependencyArgumentCompletionAppImageNativeGui",
  "kotlinLexicalCompletionAppImageNativeGui",
  "kotlinArithmeticCompletionAppImageNativeGui",
  "kotlinTypedArithmeticCompletionAppImageNativeGui",
  "kotlinAliasCompletionAppImageNativeGui",
  "kotlinObjectAliasNavigationAppImageNativeGui",
  "kotlinSavedObjectAliasNavigationAppImageNativeGui",
  "kotlinLexicalRenameAppImageNativeGui",
  "kotlinPublicJvmRenameAppImageNativeGui",
  "kotlinPublicJvmMemberFunctionRenameAppImageNativeGui",
  "kotlinPublicJvmExtensionFunctionRenameAppImageNativeGui",
  "kotlinPublicJvmFixedNameFunctionRenameAppImageNativeGui",
  "kotlinPublicJvmSuspendFunctionRenameAppImageNativeGui",
  "kotlinTypeAliasUsagesAppImageNativeGui",
  "kotlinTypeAliasDefinitionAppImageNativeGui",
  "kotlinGeneratedDataMemberDefinitionAppImageNativeGui",
  "kotlinTestToMainGeneratedDataMemberDefinitionAppImageNativeGui",
  "kotlinDataClassCopyArgumentReferencesAppImageNativeGui",
  "kotlinPublicJvmSuspendExtensionRenameAppImageNativeGui",
  "kotlinReciprocalPublicJvmRenameAppImageNativeGui",
  "kotlinPublicJvmTypeRenameAppImageNativeGui",
  "kotlinPublicJvmPropertyRenameAppImageNativeGui",
  "kotlinPublicJvmDependencyPropertyRenameAppImageNativeGui",
  "kotlinPublicJvmConstructorArgumentRenameAppImageNativeGui",
  "kotlinPublicJvmImportedTypeRenameAppImageNativeGui",
  "kotlinPublicJvmAliasedTypeRenameAppImageNativeGui",
  "kotlinPublicJvmDependencyFunctionRenameAppImageNativeGui",
  "kotlinPublicJvmDependencyTypeRenameAppImageNativeGui",
  "kotlinPublicJvmDependencyTypeUsagesAppImageNativeGui",
  "kotlinPublicJvmDependencyPropertyNavigationAppImageNativeGui",
  "kotlinStandaloneScriptAppImageNativeGui",
  "gradleKotlinBuildScriptNavigationAppImageNativeGui",
  "gradleKotlinScriptSyntaxAppImageNativeGui",
  "kotlinScriptFormatAppImageNativeGui",
  "kotlinStandaloneScriptDraftAppImageNativeGui",
  "kotlinStandaloneScriptOutlineHoverAppImageNativeGui",
  "kotlinStandaloneScriptAssistanceAppImageNativeGui",
  "kotlinStandaloneScriptUsagesAppImageNativeGui",
  "kotlinStandaloneScriptCallHierarchyAppImageNativeGui",
  "kotlinStandaloneScriptTypeNavigationAppImageNativeGui",
  "kotlinStandaloneScriptsAppImageNativeGui",
  "kotlinStandaloneScriptTypeDeclarationsAppImageNativeGui",
  "kotlinExtensionNavigationAppImageNativeGui",
  "kotlinSuspendNavigationAppImageNativeGui",
  "javaKotlinDependencyPropertyDefinitionAppImageNativeGui",
  "javaKotlinJvmStaticDefinitionAppImageNativeGui",
  "javaKotlinJvmNameDefinitionAppImageNativeGui",
  "javaKotlinJvmNameDraftDefinitionAppImageNativeGui",
  "javaKotlinJvmStaticDraftDefinitionAppImageNativeGui",
  "javaKotlinJvmStaticMixedDraftDefinitionAppImageNativeGui",
  "javaDraftKotlinJvmStaticUsagesAppImageNativeGui",
  "kotlinSavedJavaDraftJvmStaticUsagesAppImageNativeGui",
  "kotlinJavaMixedDraftJvmStaticUsagesAppImageNativeGui",
  "kotlinJavaMethodDefinitionAppImageNativeGui",
  "kotlinJavaMethodUsagesAppImageNativeGui",
  "javaKotlinMethodUsagesAppImageNativeGui",
  "javaMixedDraftKotlinJvmStaticUsagesAppImageNativeGui",
  "javaKotlinJvmStaticUsagesAppImageNativeGui",
  "javaKotlinJvmNameUsagesAppImageNativeGui",
  "javaKotlinJvmNameDraftUsagesAppImageNativeGui",
  "kotlinDraftSavedJavaJvmStaticUsagesAppImageNativeGui",
  "kotlinUpstreamKotlinTypeDefinitionAppImageNativeGui",
  "kotlinCrossModuleDraftDiagnosticsAppImageNativeGui",
  "kotlinCrossModuleDraftCompletionAppImageNativeGui",
  "kotlinCrossModuleDraftCallAssistanceAppImageNativeGui",
  "kotlinCrossModuleDraftImportAppImageNativeGui",
  "kotlinCrossModuleDraftDefinitionAppImageNativeGui",
  "kotlinDraftSavedUpstreamDefinitionAppImageNativeGui",
  "kotlinDraftUpstreamTypeDefinitionAppImageNativeGui",
  "kotlinTransitiveTypeUsagesAppImageNativeGui",
  "kotlinDraftSavedUpstreamJavaDefinitionAppImageNativeGui",
  "jvmDownstreamJavaMethodUsagesAppImageNativeGui",
  "kotlinJavaDependencyDiagnosticsAppImageNativeGui",
  "kotlinWorkspaceDependencyDiagnosticsAppImageNativeGui",
  "kotlinUpstreamDraftDiagnosticsAppImageNativeGui",
  "kotlinWorkspaceDependencyCompletionAppImageNativeGui",
  "kotlinWorkspaceDependencyImportAppImageNativeGui",
  "kotlinImportReferenceSitesAppImageNativeGui",
  "kotlinImportTopLevelFunctionsAppImageNativeGui",
  "kotlinImportExtensionFunctionsAppImageNativeGui",
  "kotlinImportCallShapesAppImageNativeGui",
  "kotlinImportObjectFunctionsAppImageNativeGui",
  "kotlinImportCompanionFunctionsAppImageNativeGui",
  "kotlinImportJavaStaticFunctionsAppImageNativeGui",
  "kotlinImportBinaryStaticFunctionsAppImageNativeGui",
  "kotlinWorkspaceDependencyJavaImportAppImageNativeGui",
  "kotlinUpstreamCallAssistanceAppImageNativeGui",
  "kotlinUpstreamJavaCallAssistanceAppImageNativeGui",
  "kotlinUpstreamJavaDraftDiagnosticsAppImageNativeGui",
  "kotlinDraftUsagesAppImageNativeGui",
  "kotlinTestDraftUsagesAppImageNativeGui",
  "kotlinDraftMemberUsagesAppImageNativeGui",
  "kotlinDraftCompanionUsagesAppImageNativeGui",
  "kotlinDraftJvmStaticCompanionUsagesAppImageNativeGui",
  "kotlinDraftTypeUsagesAppImageNativeGui",
  "kotlinDraftPropertyUsagesAppImageNativeGui",
  "kotlinDraftMemberPropertyUsagesAppImageNativeGui",
  "kotlinDraftConstructorPropertyUsagesAppImageNativeGui",
  "kotlinDraftMutablePropertyUsagesAppImageNativeGui",
  "kotlinDraftMutableConstructorPropertyUsagesAppImageNativeGui",
  "kotlinDraftReadWritePropertyUsagesAppImageNativeGui",
  "kotlinDraftReadWriteConstructorPropertyUsagesAppImageNativeGui",
  "kotlinDraftReadWriteTopLevelPropertyUsagesAppImageNativeGui",
  "kotlinDraftDownstreamTypeUsagesAppImageNativeGui",
  "kotlinDraftImplementationsAppImageNativeGui",
  "kotlinDraftTypeHierarchyAppImageNativeGui",
  "kotlinDraftCallHierarchyAppImageNativeGui",
  "kotlinSameSourceSetDraftDefinitionAppImageNativeGui",
  "kotlinTestDraftDefinitionAppImageNativeGui",
  "kotlinDraftToSavedDefinitionAppImageNativeGui",
  "kotlinDraftMemberDefinitionAppImageNativeGui",
  "kotlinDraftCompanionDefinitionAppImageNativeGui",
  "kotlinDraftJvmStaticCompanionDefinitionAppImageNativeGui",
  "kotlinDraftTypeDefinitionAppImageNativeGui",
  "kotlinMutableDelegatedPropertyNavigationAppImageNativeGui",
  "kotlinDelegatedMemberNavigationAppImageNativeGui",
  "kotlinPropertyImportAliasAppImageNativeGui",
  "kotlinDelegatedPropertyNavigationAppImageNativeGui",
  "kotlinDraftPropertyDefinitionAppImageNativeGui",
  "kotlinDraftMemberPropertyDefinitionAppImageNativeGui",
  "kotlinDraftConstructorPropertyDefinitionAppImageNativeGui",
  "kotlinDraftMutablePropertyDefinitionAppImageNativeGui",
  "kotlinDraftMutableConstructorPropertyDefinitionAppImageNativeGui",
  "kotlinDraftMutableTopLevelPropertyDefinitionAppImageNativeGui",
  "kotlinDraftReadWritePropertyDefinitionAppImageNativeGui",
  "kotlinDraftReadWriteConstructorPropertyDefinitionAppImageNativeGui",
  "kotlinDraftReadWriteTopLevelPropertyDefinitionAppImageNativeGui",
  "kotlinDraftJavaDefinitionAppImageNativeGui",
  "kotlinDraftJavaOverlayDefinitionAppImageNativeGui",
  "kotlinDraftJavaOverlayUsagesAppImageNativeGui",
  "javaDraftJavaMethodUsagesAppImageNativeGui",
  "javaSavedJavaMethodUsagesAppImageNativeGui",
  "kotlinControlClickDefinitionAppImageNativeGui",
  "kotlinTestDraftMainJavaDefinitionAppImageNativeGui",
  "kotlinOwningTestJavaNavigationAppImageNativeGui",
  "kotlinMixedTestOverloadNavigationAppImageNativeGui",
  "kotlinReciprocalTestDraftNavigationAppImageNativeGui",
  "javaOwningTestKotlinNavigationAppImageNativeGui",
  "kotlinReciprocalTestDiagnosticsAppImageNativeGui",
  "kotlinReciprocalTestMissingImportAppImageNativeGui",
  "kotlinReciprocalTestSignatureHelpAppImageNativeGui",
  "kotlinOrganizeImportsAppImageNativeGui",
  "kotlinReviewCapabilitiesAppImageNativeGui",
  "kotlinExternalFieldImportsAppImageNativeGui",
  "kotlinMissingImportAppImageNativeGui",
  "kotlinProjectImportsAppImageNativeGui",
  "kotlinMoveAppImageNativeGui",
  "kotlinMixedMoveAppImageNativeGui",
  "kotlinSafeDeleteAppImageNativeGui",
  "kotlinExtractVariableAppImageNativeGui",
  "kotlinExtractVariableUnavailableAppImageNativeGui",
  "kotlinInlineVariableAppImageNativeGui",
  "kotlinInlineMethodProposalAppImageNativeGui",
  "kotlinExtractMethodProposalAppImageNativeGui",
  "kotlinManagedExtractMethodAppImageNativeGui",
  "kotlinManagedInlineMethodAppImageNativeGui",
  "kotlinReorderParametersAppImageNativeGui",
  "kotlinConstructorReorderAppImageNativeGui",
  "kotlinConstructorAddRemoveAppImageNativeGui",
  "kotlinSecondaryConstructorEditsAppImageNativeGui",
  "kotlinPrivateMemberParameterEditsAppImageNativeGui",
  "kotlinPrivateExtensionParameterEditsAppImageNativeGui",
  "kotlinPrivateSuspendParameterEditsAppImageNativeGui",
  "kotlinPrivateJvmNameParameterEditsAppImageNativeGui",
  "kotlinPublicParameterRenameAppImageNativeGui",
  "kotlinPublicConstructorParameterRenameAppImageNativeGui",
  "kotlinPublicSuspendParameterRenameAppImageNativeGui",
  "kotlinPrivateMemberParameterRenameAppImageNativeGui",
  "kotlinPrivateExtensionParameterRenameAppImageNativeGui",
  "kotlinPrivateConstructorParameterRenameAppImageNativeGui",
  "kotlinSuspendAndJvmNameParameterRenameAppImageNativeGui",
  "kotlinAddParameterAppImageNativeGui",
  "kotlinRemoveParameterAppImageNativeGui",
  "kotlinChangeParameterTypeAppImageNativeGui",
  "kotlinTestChangeParameterTypeAppImageNativeGui",
  "kotlinTestRemoveParameterAppImageNativeGui",
  "kotlinTestAddParameterAppImageNativeGui",
  "kotlinTestReorderParametersAppImageNativeGui",
  "kotlinImplementationsAppImageNativeGui",
  "kotlinImplementationsBeforeBuildAppImageNativeGui",
  "kotlinTypeHierarchyAppImageNativeGui",
  "kotlinCallHierarchyAppImageNativeGui",
  "kotlinTestSourceSetAppImageNativeGui",
  "kotlinTestSourceSetBeforeBuildAppImageNativeGui",
  "kotlinTestUsagesAppImageNativeGui",
  "kotlinOwnedTestUsagesAppImageNativeGui",
  "kotlinTestDraftAssistAppImageNativeGui",
  "kotlinTestDraftOutlineAppImageNativeGui",
  "kotlinWorkspaceSymbolsAppImageNativeGui",
  "kotlinParameterHintsAppImageNativeGui",
  "kotlinExpressionTypeDefinitionAppImageNativeGui",
  "kotlinUpstreamExpressionTypeDefinitionAppImageNativeGui",
  "kotlinDraftUpstreamExpressionTypeDefinitionAppImageNativeGui",
  "kotlinJavaExpressionTypeDefinitionAppImageNativeGui",
  "kotlinTestJavaDraftTypeDefinitionAppImageNativeGui",
  "kotlinUpstreamJavaExpressionTypeDefinitionAppImageNativeGui",
  "kotlinFileCreationAppImageNativeGui",
  "kotlinDraftDiagnosticsAppImageNativeGui",
  "kotlinAutomaticSavedDiagnosticsAppImageNativeGui",
  "kotlinMixedDraftDiagnosticsAppImageNativeGui",
  "kotlinMixedDraftCallAssistanceAppImageNativeGui",
  "kotlinJavaDraftImportAppImageNativeGui",
  "kotlinMultiFileDraftAppImageNativeGui",
  "kotlinMultiFileDraftActionsAppImageNativeGui",
  "kotlinTestDraftImportAppImageNativeGui",
  "kotlinTestStructuralNavigationAppImageNativeGui",
  "kotlinTestRenameAppImageNativeGui",
  "kotlinTestLexicalRenameAppImageNativeGui",
  "kotlinPrivatePropertyRenameAppImageNativeGui",
  "kotlinPrivatePropertyRenameExtensionsAppImageNativeGui",
  "kotlinPrivateConstructorPropertyRenameAppImageNativeGui",
  "kotlinPrivateCompoundConstructorPropertyRenameAppImageNativeGui",
  "kotlinPrivateStandardLazyPropertyRenameAppImageNativeGui",
  "kotlinPrivateMemberFunctionRenameAppImageNativeGui",
  "kotlinPrivateExtensionFunctionRenameAppImageNativeGui",
  "kotlinPrivateSuspendFunctionRenameAppImageNativeGui",
  "kotlinPrivateJvmNameFunctionRenameAppImageNativeGui",
  "kotlinTestSafeDeleteAppImageNativeGui",
  "kotlinTestOrganizeImportsAppImageNativeGui",
  "kotlinDraftOrganizeImportsAppImageNativeGui",
  "kotlinTestFormatAppImageNativeGui",
  "kotlinTestLocalVariableAppImageNativeGui",
  "kotlinTestManagedMethodsAppImageNativeGui",
  "kotlinInlineCallableBindingAppImageNativeGui",
  "kotlinUpstreamJavaDefinitionAppImageNativeGui",
  "kotlinFormatDocumentAppImageNativeGui",
  "kotlinFormatSelectionAppImageNativeGui",
  "kotlinEditorAppImageNativeGui",
  "kotlinCompilerCacheAppImageNativeGui",
  "kotlinStructuralEditingAppImageNativeGui",
  "kotlinAutomaticPairsAppImageNativeGui",
  "kotlinImportPreambleAppImageNativeGui",
  "kotlinReturnTypeAppImageNativeGui",
  "kotlinMemberReturnTypeAppImageNativeGui",
  "kotlinExtensionReturnTypeAppImageNativeGui",
  "kotlinSafeCallReturnTypeAppImageNativeGui",
  "kotlinBlockReturnTypeAppImageNativeGui",
  "kotlinSuspendReturnTypeAppImageNativeGui",
  "kotlinJvmNameReturnTypeAppImageNativeGui",
  "kotlinSuspendReceiverReturnTypeAppImageNativeGui",
  "kotlinRecursiveReturnTypeAppImageNativeGui",
  "kotlinOverloadedReturnTypeAppImageNativeGui",
  "kotlinCheckedReturnTypeAppImageNativeGui",
  "kotlinInferredReturnTypeAppImageNativeGui",
  "kotlinNullableReturnTypeAppImageNativeGui",
  "kotlinPublicReturnTypeAppImageNativeGui",
  "kotlinPublicMultifileReturnAppImageNativeGui",
  "kotlinPublicNarrowReturnAppImageNativeGui",
  "kotlinPublicBlockReturnAppImageNativeGui",
  "kotlinPublicExtensionReturnAppImageNativeGui",
  "kotlinPublicMemberReturnAppImageNativeGui",
  "kotlinPublicJvmNameReturnAppImageNativeGui",
  "kotlinPublicSuspendReturnAppImageNativeGui",
  "kotlinPublicNullableReturnAppImageNativeGui",
  "kotlinPublicDownstreamReturnAppImageNativeGui",
  "kotlinPublicDownstreamNullableReturnAppImageNativeGui",
  "kotlinPublicDownstreamExtensionReturnAppImageNativeGui",
  "kotlinPublicDownstreamJvmNameReturnAppImageNativeGui",
  "kotlinPublicDownstreamMemberReturnAppImageNativeGui",
  "kotlinPublicDownstreamSuspendReturnAppImageNativeGui",
  "kotlinReturnFromDownstreamCallAppImageNativeGui",
  "kotlinReturnWithPrerequisitesAppImageNativeGui",
  "kotlinReturnFromJavaCallAppImageNativeGui",
  "kotlinDownstreamNamedReturnJavaAppImageNativeGui",
  "kotlinReturnFromJavaJvmNameAppImageNativeGui",
  "kotlinReturnFromTransitiveJavaAppImageNativeGui",
  "kotlinAddFirstParameterAppImageNativeGui",
  "kotlinRemoveLastParameterAppImageNativeGui",
  "kotlinTestTemplatesAppImageNativeGui",
  "kotlinModifiedClickAppImageNativeGui",
  "kotlinUsagesDiscoveryAppImageNativeGui",
  "kotlinStructuralNavigationDiscoveryAppImageNativeGui",
  "kotlinScriptDiscoveryAppImageNativeGui",
  "kotlinSymbolDiscoveryAppImageNativeGui",
  "kotlinJdkRecoveryAppImageNativeGui",
  "kotlinGradleOutlineAppImageNativeGui",
  "kotlinProjectSymbolRecoveryAppImageNativeGui",
  "kotlinReciprocalOutlineAppImageNativeGui",
  "kotlinDraftOutlineAppImageNativeGui",
  "kotlinEnumOutlineAppImageNativeGui",
  "kotlinDraftDefinitionCancellationAppImageNativeGui",
  "kotlinUsagesCancellationAppImageNativeGui",
  "kotlinImplementationsCancellationAppImageNativeGui",
  "kotlinHierarchyCancellationAppImageNativeGui",
  "kotlinTestProductionUsagesAppImageNativeGui",
  "kotlinScriptNavigationCancellationAppImageNativeGui",
  "kotlinDiagnosticPriorityAppImageNativeGui",
  "kotlinLegacyClasspathAppImageNativeGui",
  "javaMavenMixedJvmNativeGui",
  "javaMixedJvmAppImageNativeGui",
  "kotlinSourceDebuggerAppImageNativeGui",
  "kotlinEditorExecutionShortcutsAppImageNativeGui",
  "gradleKotlinScriptBuildLocationsAppImageNativeGui",
  "kotlinCompilerLocationsAppImageNativeGui",
  "kotlinMainLaunchAppImageNativeGui",
  "kotlinMainDiscoveryNativeGui",
  "kotlinMainDiscoveryAppImageNativeGui",
  "kotlinEditorSourceLaunchNativeGui",
  "kotlinEditorSourceLaunchAppImageNativeGui",
  "kotlinEditorSourceScopeAppImageNativeGui",
  "kotlinTestDebuggerAppImageNativeGui",
  "kotlinLibraryTestDebuggerAppImageNativeGui",
  "kotlinIncludedLibraryTestDebuggerAppImageNativeGui",
  "kotlinTestSourceAppImageNativeGui",
  "kotlinTestReportCompilerRecoveryAppImageNativeGui",
  "kotlinTestAtCursorAppImageNativeGui",
  "kotlinTestAtCursorCompilerRecoveryAppImageNativeGui",
  "kotlinJupiterTestAtCursorAppImageNativeGui",
  "kotlinValueSourceTestAtCursorAppImageNativeGui",
  "kotlinParameterizedTestReportAppImageNativeGui",
  "kotlinMavenParameterizedTestReportAppImageNativeGui",
  "kotlinFailsafeParameterizedTestReportAppImageNativeGui",
  "kotlinFailsafeTestAtCursorAppImageNativeGui",
  "kotlinFailsafeCoverageAppImageNativeGui",
  "kotlinGradleCoverageAppImageNativeGui",
  "kotlinGradleDependencyCoverageAppImageNativeGui",
  "kotlinTestCoverageAtCursorAppImageNativeGui",
  "kotlinSourceSteppingAppImageNativeGui",
  "kotlinHotSwapAppImageNativeGui",
  "kotlinTestBreakpointConditionsAppImageNativeGui",
  "kotlinTestRunToCursorAppImageNativeGui",
  "kotlinTestFailureLocationAppImageNativeGui",
  "kotlinParameterizedTestRerunAppImageNativeGui",
  "kotlinParameterizedTestDebugFailedAppImageNativeGui",
  "kotlinMixedTestAtCursorAppImageNativeGui",
  "kotlinMixedTestSourceAppImageNativeGui",
  "kotlinJavaCallsKotlinTestSourceAppImageNativeGui",
  "kotlinJavaKotlinTestCycleAppImageNativeGui",
  "kotlinMavenSourceDebuggerAppImageNativeGui",
  "javaGradleCompositeExecutionNativeGui",
  "javaGradleCompositeExecutionAppImageNativeGui",
  "javaGradleCustomSourceSetNativeGui",
  "javaGradleKotlinDslNativeGui",
  "javaProjectDiscoveryNativeGui",
  "javaProjectCoverageNativeGui",
  "javaProjectCoverageAppImageNativeGui",
  "javaProjectGradleMultimoduleCoverageNativeGui",
  "javaProjectTestRerunNativeGui",
  "javaProjectJupiterTestsNativeGui",
  "javaProjectTestNgTestsNativeGui",
  "javaProjectMixedTestEnginesNativeGui",
  "javaProjectTestWorkflowsAppImageNativeGui",
  "javaMavenProjectTestScopeAppImageNativeGui",
  "javaMavenAggregatorDiscoveryAppImageNativeGui",
  "javaGradleBatchCleanupNativeGui",
  "javaBatchCleanupNativeGui",
  "javaSdkRefactoringNativeGui",
  "javaSignatureHierarchyNativeGui",
  "javaFunctionalReferencesNativeGui",
  "javaFunctionalReferencesAppImageNativeGui",
  "javaConstructorSelectionNativeGui",
  "javaGradleModuleRenameKotlinNativeGui",
  "javaGradleModuleRenameGroovyNativeGui",
  "javaFieldTypeNativeGui",
  "javaFieldTypeAppImageNativeGui",
  "javaProjectGradleCommandsNativeGui",
  "javaProjectMavenCommandsNativeGui",
  "javaConstructorDelegationNativeGui",
  "javaConstructorDelegationVariantsNativeGui",
  "javaConstructorRefactoringAppImageNativeGui",
  "javaConstructorReferencesNativeGui",
  "javaConstructorSignatureNativeGui",
  "javaConstructorSignatureVariantsNativeGui",
  "javaJpqlReviewNativeGui",
  "javaJpqlReviewAppImageNativeGui",
  "javaJpqlOpaqueResourceAppImageNativeGui",
  "javaJpqlManagedAppImageNativeGui",
  "javaJpqlNamedQueryAppImageNativeGui",
  "javaSdkFormatterProfileNativeGui",
  "javaSavedFileRefactoringAppImageNativeGui",
  "javaCleanupAppImageNativeGui",
  "javaCleanupGroupSelectionAppImageNativeGui",
  "javaOrderedCleanupAppImageNativeGui",
  "javaOrderedCleanupProjectStyleAppImageNativeGui",
  "javaBatchFormatterProfileAppImageNativeGui",
  "javaExtractMethodNativeGui",
  "javaExtractVariableNativeGui",
  "javaInlineRefactoringsNativeGui",
  "javaInlineRefactoringsAppImageNativeGui",
  "javaGradleInlineMethodAppImageNativeGui",
  "javaInlineMethodUpgradeAppImageNativeGui",
  "javaParameterObjectAppImageNativeGui",
  "javaExtractDelegateAppImageNativeGui",
  "javaInlineVariableNativeGui",
  "javaInlineConstantNativeGui",
  "javaExtractParameterNativeGui",
  "javaExtractFieldNativeGui",
  "javaExtractVariableInitializerNativeGui",
  "javaExtractExpressionAppImageNativeGui",
  "javaCursorParameterReorderNativeGui",
  "javaCursorParameterRenameNativeGui",
  "javaPublicParameterReorderRefusalNativeGui",
  "javaMakeStaticNativeGui",
  "javaMakePublicNativeGui",
  "javaRefactorKitLspNativeGui",
  "javaLspFieldReviewAppImageNativeGui",
  "javaExtractInterfaceNativeGui",
  "javaExtractSuperclassNativeGui",
  "javaMoveMemberNativeGui",
  "javaPullUpMemberNativeGui",
  "javaPushDownMemberNativeGui",
  "javaEncapsulateFieldNativeGui",
  "javaMemberRefactoringAppImageNativeGui",
  "javaCursorParameterAdditionNativeGui",
  "javaCursorParameterRemovalNativeGui",
  "javaCursorParameterTypeChangeNativeGui",
  "javaParameterTypeAppImageNativeGui",
  "javaDraftRefactoringNativeGui",
  "javaDraftLocalRenameNativeGui",
  "javaDraftLocalRenameAppImageNativeGui",
  "javaUnifiedRenameAppImageNativeGui",
  "javaUnifiedRenameRaceAppImageNativeGui",
  "javaSignatureInspectionAppImageNativeGui",
  "javaStaticMemberCompletionAppImageNativeGui",
  "javaGradleStaticMemberCompletionAppImageNativeGui",
  "javaEditorAssistanceSwitchingAppImageNativeGui",
  "javaMavenStaticCompletionRecoveryAppImageNativeGui",
  "javaOpenSignatureInspectionAppImageNativeGui",
  "javaDraftRefactoringAppImageNativeGui",
  "javaDraftMemberRenameAppImageNativeGui",
  "javaGradleDraftRecoveryAppImageNativeGui",
  "javaMethodRefactoringAppImageNativeGui",
  "javaGradleExtractMethodAppImageNativeGui",
  "javaDraftImportsRenameNativeGui",
  "javaProjectModelClassRefactoringNativeGui",
  "httpClientNativeGui",
  "httpClientWorkbenchAppImageNativeGui",
  "httpOAuthAuthorizationNativeGui",
  "gitWorkspaceNativeGui",
  "gitHistoryNativeGui",
  "gitBranchDeletionNativeGui",
  "javaProjectContextGitBranchNativeGui",
  "javaGradleProjectContextGitBranchNativeGui",
  "javaProjectContextGitRebaseNativeGui",
  "javaGradleProjectContextGitRebaseNativeGui",
  "httpRequestFilesNativeGui",
  "httpRequestFilesAppImageNativeGui",
  "javaDatabaseNativeGui",
  "javaDatabaseWorkbenchAppImageNativeGui",
  "javaDatabaseStopAppImageNativeGui",
  "localKeyBrowserAppImageNativeGui",
  "localRedisBrowserAppImageNativeGui",
  "localMongoBrowserAppImageNativeGui",
  "javaDatabaseTransactionAppImageNativeGui",
  "javaDatabasePlansNativeGui",
  "javaDatabasePlansAppImageNativeGui",
  "javaSqliteDatabasePlansAppImageNativeGui",
  "javaPostgresqlDatabasePlansAppImageNativeGui",
  "javaDatabaseSavepointsAppImageNativeGui",
  "javaDatabaseIndexesAppImageNativeGui",
  "javaProjectModelPackageMoveNativeGui",
  "javaProjectModelPackageMoveCommandPaletteNativeGui",
  "javaGradleProjectModelPackageMoveNativeGui",
  "javaProjectModelPackageMoveAppImageNativeGui",
  "javaNamedModulePackageMoveAppImageNativeGui",
  "javaNamedModulePackageReviewOnlyAppImageNativeGui",
  "javaNamedModulePackageCompilerRefusalAppImageNativeGui",
  "javaGradleProjectModelClassRefactoringNativeGui",
  "javaProjectModelClassRefactoringAppImageNativeGui",
  "javaSafeDeleteTabReconciliationAppImageNativeGui",
  "javaGradleCrossModuleClassMoveAppImageNativeGui",
  "javaReferenceDevelopmentAppImageNativeGui",
  "javaGradleClassMoveRecoveryAppImageNativeGui",
  "javaProjectModelSourceRootRefactoringNativeGui",
  "javaProjectModelSourceRootRefactoringAppImageNativeGui",
  "javaDraftRecoveryNativeGui",
  "refactorKitJavaImportNativeGui",
  "refactorKitLegacyJavaImportNativeGui",
  "refactorKitCommentJavaImportNativeGui",
  "desktopLayoutNativeGui",
  "piWorkspaceAgentNativeGui",
  "piWorkspaceAgentAppImageNativeGui",
  "piRealAgentAppImageNativeGui",
  "piSyntheticLieAppImageNativeGui",
  "piInferenceLieAppImageNativeGui",
  "xcom2MachineSettingsMissingSteamNativeGui",
  "xcom2ModuleActivationNativeGui",
  "xcom2ModuleConfigurationActivationNativeGui",
  "xcom2ModuleConfigurationDiagnosticsNativeGui",
  "javaLanguageIntelligenceCoreNativeGui",
  "java26PreviewImportNativeGui",
  "javaPreviewCompatibilityNativeGui",
  "javaLanguageIntelligenceAppImageNativeGui",
  "javaApplicationInputAppImageNativeGui",
]);

const executablePrerequisites = [
  {
    name: "tauri-driver",
    variable: "TAURI_DRIVER_PATH",
    command: "tauri-driver",
    exposedAs: "IDE_STORY_NATIVE_GUI_TAURI_DRIVER_PATH",
  },
  {
    name: "WebKitWebDriver",
    variable: "WEBKIT_WEBDRIVER_PATH",
    command: "WebKitWebDriver",
    exposedAs: "IDE_STORY_NATIVE_GUI_WEBKIT_WEBDRIVER_PATH",
  },
  {
    name: "xvfb-run",
    variable: "XVFB_RUN_PATH",
    command: "xvfb-run",
    exposedAs: "IDE_STORY_NATIVE_GUI_XVFB_RUN_PATH",
  },
  {
    name: "D-Bus session launcher",
    variable: "DBUS_RUN_SESSION_PATH",
    command: "dbus-run-session",
    exposedAs: "IDE_STORY_NATIVE_GUI_DBUS_RUN_SESSION_PATH",
  },
];
const waylandPrerequisites = [
  {
    name: "D-Bus activation environment updater",
    variable: "DBUS_UPDATE_ACTIVATION_ENVIRONMENT_PATH",
    command: "dbus-update-activation-environment",
    exposedAs: "IDE_STORY_NATIVE_GUI_DBUS_UPDATE_ACTIVATION_ENVIRONMENT_PATH",
  },
  {
    name: "KWin Wayland compositor",
    variable: "KWIN_WAYLAND_PATH",
    command: "kwin_wayland",
    exposedAs: "IDE_STORY_NATIVE_GUI_KWIN_WAYLAND_PATH",
  },
  {
    name: "Qt 6 D-Bus client",
    variable: "QDBUS6_PATH",
    command: "qdbus6",
    exposedAs: "IDE_STORY_NATIVE_GUI_QDBUS6_PATH",
  },
];
const waylandClipboardPrerequisites = [
  {
    name: "Wayland clipboard writer (wl-clipboard 2.3 or newer)",
    variable: "WL_COPY_PATH",
    command: "wl-copy",
    exposedAs: "IDE_STORY_NATIVE_GUI_WL_COPY_PATH",
  },
  {
    name: "Wayland clipboard reader (wl-clipboard 2.3 or newer)",
    variable: "WL_PASTE_PATH",
    command: "wl-paste",
    exposedAs: "IDE_STORY_NATIVE_GUI_WL_PASTE_PATH",
  },
];

// The value states whether the profile uses the Wayland clipboard tools.
export const waylandAppImageProfiles = new Map([
  ["desktopFileOpenAppImageNativeGui", false],
  ["workspaceSwitcherAppImageNativeGui", false],
  ["workspaceFolderOpenAppImageNativeGui", false],
  ["workspaceCloneAppImageNativeGui", false],
  ["xcom2UnrealScriptEditorAppImageNativeGui", false],
  ["editorPathIdentityAppImageNativeGui", false],
  ["javaDatabaseWorkbenchAppImageNativeGui", true],
  ["httpRequestFilesAppImageNativeGui", true],
  ["httpClientWorkbenchAppImageNativeGui", false],
  ["javaDatabasePlansAppImageNativeGui", false],
  ["javaSqliteDatabasePlansAppImageNativeGui", false],
  ["javaPostgresqlDatabasePlansAppImageNativeGui", false],
  ["javaDatabaseSavepointsAppImageNativeGui", false],
  ["javaDatabaseIndexesAppImageNativeGui", true],
  ["javaDatabaseStopAppImageNativeGui", false],
  ["javaDatabaseTransactionAppImageNativeGui", false],
  ["localKeyBrowserAppImageNativeGui", false],
  ["localRedisBrowserAppImageNativeGui", false],
  ["localMongoBrowserAppImageNativeGui", false],
  ["kotlinJvmScaffoldNativeGui", true],
  ["kotlinJvmScaffoldRunNativeGui", true],
  ["kotlinJvmScaffoldRunAppImageNativeGui", true],
  ["kotlinSourceDebuggerAppImageNativeGui", true],
  ["kotlinEditorExecutionShortcutsAppImageNativeGui", true],
  ["gradleKotlinScriptBuildLocationsAppImageNativeGui", true],
  ["kotlinCompilerLocationsAppImageNativeGui", true],
  ["kotlinMainLaunchAppImageNativeGui", true],
  ["kotlinMainDiscoveryNativeGui", true],
  ["kotlinMainDiscoveryAppImageNativeGui", true],
  ["kotlinEditorSourceLaunchNativeGui", true],
  ["kotlinEditorSourceLaunchAppImageNativeGui", true],
  ["kotlinEditorSourceScopeAppImageNativeGui", true],
  ["kotlinTestDebuggerAppImageNativeGui", true],
  ["kotlinLibraryTestDebuggerAppImageNativeGui", true],
  ["kotlinIncludedLibraryTestDebuggerAppImageNativeGui", true],
  ["kotlinTestSourceAppImageNativeGui", true],
  ["kotlinTestReportCompilerRecoveryAppImageNativeGui", true],
  ["kotlinTestAtCursorAppImageNativeGui", true],
  ["kotlinTestAtCursorCompilerRecoveryAppImageNativeGui", true],
  ["kotlinJupiterTestAtCursorAppImageNativeGui", true],
  ["kotlinValueSourceTestAtCursorAppImageNativeGui", true],
  ["kotlinParameterizedTestReportAppImageNativeGui", true],
  ["kotlinMavenParameterizedTestReportAppImageNativeGui", true],
  ["kotlinFailsafeParameterizedTestReportAppImageNativeGui", true],
  ["kotlinFailsafeTestAtCursorAppImageNativeGui", true],
  ["kotlinFailsafeCoverageAppImageNativeGui", true],
  ["kotlinGradleCoverageAppImageNativeGui", true],
  ["kotlinGradleDependencyCoverageAppImageNativeGui", true],
  ["kotlinTestCoverageAtCursorAppImageNativeGui", true],
  ["kotlinSourceSteppingAppImageNativeGui", true],
  ["kotlinHotSwapAppImageNativeGui", true],
  ["kotlinTestBreakpointConditionsAppImageNativeGui", true],
  ["kotlinTestRunToCursorAppImageNativeGui", true],
  ["kotlinTestFailureLocationAppImageNativeGui", true],
  ["kotlinParameterizedTestRerunAppImageNativeGui", true],
  ["kotlinParameterizedTestDebugFailedAppImageNativeGui", true],
  ["kotlinMixedTestAtCursorAppImageNativeGui", true],
  ["kotlinMixedTestSourceAppImageNativeGui", true],
  ["kotlinJavaCallsKotlinTestSourceAppImageNativeGui", true],
  ["kotlinJavaKotlinTestCycleAppImageNativeGui", true],
  ["kotlinMavenSourceDebuggerAppImageNativeGui", true],
  ["kotlinEditorAppImageNativeGui", false],
  ["kotlinCompilerCacheAppImageNativeGui", false],
  ["kotlinStructuralEditingAppImageNativeGui", true],
  ["kotlinAutomaticPairsAppImageNativeGui", false],
  ["kotlinImportPreambleAppImageNativeGui", true],
  ["kotlinReturnTypeAppImageNativeGui", true],
  ["kotlinMemberReturnTypeAppImageNativeGui", true],
  ["kotlinExtensionReturnTypeAppImageNativeGui", true],
  ["kotlinSafeCallReturnTypeAppImageNativeGui", true],
  ["kotlinBlockReturnTypeAppImageNativeGui", true],
  ["kotlinSuspendReturnTypeAppImageNativeGui", true],
  ["kotlinJvmNameReturnTypeAppImageNativeGui", true],
  ["kotlinSuspendReceiverReturnTypeAppImageNativeGui", true],
  ["kotlinRecursiveReturnTypeAppImageNativeGui", true],
  ["kotlinOverloadedReturnTypeAppImageNativeGui", true],
  ["kotlinCheckedReturnTypeAppImageNativeGui", true],
  ["kotlinInferredReturnTypeAppImageNativeGui", true],
  ["kotlinNullableReturnTypeAppImageNativeGui", true],
  ["kotlinPublicReturnTypeAppImageNativeGui", true],
  ["kotlinPublicMultifileReturnAppImageNativeGui", true],
  ["kotlinPublicNarrowReturnAppImageNativeGui", true],
  ["kotlinPublicBlockReturnAppImageNativeGui", true],
  ["kotlinPublicExtensionReturnAppImageNativeGui", true],
  ["kotlinPublicMemberReturnAppImageNativeGui", true],
  ["kotlinPublicJvmNameReturnAppImageNativeGui", true],
  ["kotlinPublicSuspendReturnAppImageNativeGui", true],
  ["kotlinPublicNullableReturnAppImageNativeGui", true],
  ["kotlinPublicDownstreamReturnAppImageNativeGui", true],
  ["kotlinPublicDownstreamNullableReturnAppImageNativeGui", true],
  ["kotlinPublicDownstreamExtensionReturnAppImageNativeGui", true],
  ["kotlinPublicDownstreamJvmNameReturnAppImageNativeGui", true],
  ["kotlinPublicDownstreamMemberReturnAppImageNativeGui", true],
  ["kotlinPublicDownstreamSuspendReturnAppImageNativeGui", true],
  ["kotlinReturnFromDownstreamCallAppImageNativeGui", true],
  ["kotlinReturnWithPrerequisitesAppImageNativeGui", true],
  ["kotlinReturnFromJavaCallAppImageNativeGui", true],
  ["kotlinDownstreamNamedReturnJavaAppImageNativeGui", true],
  ["kotlinReturnFromJavaJvmNameAppImageNativeGui", true],
  ["kotlinReturnFromTransitiveJavaAppImageNativeGui", true],
  ["kotlinAddFirstParameterAppImageNativeGui", true],
  ["kotlinRemoveLastParameterAppImageNativeGui", true],
  ["kotlinTestTemplatesAppImageNativeGui", false],
  ["kotlinModifiedClickAppImageNativeGui", true],
  ["kotlinUsagesDiscoveryAppImageNativeGui", true],
  ["kotlinStructuralNavigationDiscoveryAppImageNativeGui", true],
  ["kotlinScriptDiscoveryAppImageNativeGui", true],
  ["kotlinSymbolDiscoveryAppImageNativeGui", true],
  ["kotlinJdkRecoveryAppImageNativeGui", false],
  ["kotlinGradleOutlineAppImageNativeGui", true],
  ["kotlinProjectSymbolRecoveryAppImageNativeGui", true],
  ["kotlinReciprocalOutlineAppImageNativeGui", false],
  ["kotlinDraftOutlineAppImageNativeGui", true],
  ["kotlinEnumOutlineAppImageNativeGui", true],
  ["kotlinDraftDefinitionCancellationAppImageNativeGui", true],
  ["kotlinUsagesCancellationAppImageNativeGui", true],
  ["kotlinImplementationsCancellationAppImageNativeGui", true],
  ["kotlinHierarchyCancellationAppImageNativeGui", true],
  ["kotlinTestProductionUsagesAppImageNativeGui", true],
  ["kotlinScriptNavigationCancellationAppImageNativeGui", true],
  ["kotlinDiagnosticPriorityAppImageNativeGui", true],
  ["kotlinLegacyClasspathAppImageNativeGui", false],
  ["javaGradleKotlinDefinitionAppImageNativeGui", true],
  ["kotlinGradleReadsAppImageNativeGui", true],
  ["kotlinMavenReadsAppImageNativeGui", true],
  ["kotlinBinarySignatureAppImageNativeGui", true],
  ["kotlinDependencySourceAppImageNativeGui", true],
  ["kotlinAttachedExpressionTypeDefinitionAppImageNativeGui", true],
  ["kotlinPlatformExpressionTypeDefinitionAppImageNativeGui", true],
  ["refactorKitRuntimeSelectionAppImageNativeGui", true],
  ["kotlinDependencySourceCancellationAppImageNativeGui", true],
  ["kotlinDependencyPropertyAppImageNativeGui", true],
  ["kotlinDependencySuspendAppImageNativeGui", true],
  ["kotlinDependencyGenericReceiverAppImageNativeGui", true],
  ["kotlinWorkspaceGenericSignatureAppImageNativeGui", true],
  ["kotlinTypedHoverAppImageNativeGui", true],
  ["kotlinValueHoverAppImageNativeGui", true],
  ["kotlinReceiverCompletionAppImageNativeGui", true],
  ["kotlinArgumentNameCompletionAppImageNativeGui", true],
  ["kotlinConstructorInferenceCompletionAppImageNativeGui", true],
  ["kotlinDependencyArgumentCompletionAppImageNativeGui", true],
  ["kotlinLexicalCompletionAppImageNativeGui", true],
  ["kotlinArithmeticCompletionAppImageNativeGui", true],
  ["kotlinTypedArithmeticCompletionAppImageNativeGui", true],
  ["kotlinAliasCompletionAppImageNativeGui", true],
  ["kotlinObjectAliasNavigationAppImageNativeGui", true],
  ["kotlinSavedObjectAliasNavigationAppImageNativeGui", true],
  ["kotlinLexicalRenameAppImageNativeGui", true],
  ["kotlinPublicJvmRenameAppImageNativeGui", true],
  ["kotlinPublicJvmMemberFunctionRenameAppImageNativeGui", true],
  ["kotlinPublicJvmExtensionFunctionRenameAppImageNativeGui", true],
  ["kotlinPublicJvmFixedNameFunctionRenameAppImageNativeGui", true],
  ["kotlinPublicJvmSuspendFunctionRenameAppImageNativeGui", true],
  ["kotlinTypeAliasUsagesAppImageNativeGui", true],
  ["kotlinTypeAliasDefinitionAppImageNativeGui", true],
  ["kotlinGeneratedDataMemberDefinitionAppImageNativeGui", true],
  ["kotlinTestToMainGeneratedDataMemberDefinitionAppImageNativeGui", true],
  ["kotlinDataClassCopyArgumentReferencesAppImageNativeGui", true],
  ["kotlinPublicJvmSuspendExtensionRenameAppImageNativeGui", true],
  ["kotlinReciprocalPublicJvmRenameAppImageNativeGui", true],
  ["kotlinPublicJvmTypeRenameAppImageNativeGui", true],
  ["kotlinPublicJvmPropertyRenameAppImageNativeGui", true],
  ["kotlinPublicJvmDependencyPropertyRenameAppImageNativeGui", true],
  ["kotlinPublicJvmConstructorArgumentRenameAppImageNativeGui", true],
  ["kotlinPublicJvmImportedTypeRenameAppImageNativeGui", true],
  ["kotlinPublicJvmAliasedTypeRenameAppImageNativeGui", true],
  ["kotlinPublicJvmDependencyFunctionRenameAppImageNativeGui", true],
  ["kotlinPublicJvmDependencyTypeRenameAppImageNativeGui", true],
  ["kotlinPublicJvmDependencyTypeUsagesAppImageNativeGui", true],
  ["kotlinPublicJvmDependencyPropertyNavigationAppImageNativeGui", true],
  ["kotlinStandaloneScriptAppImageNativeGui", true],
  ["gradleKotlinBuildScriptNavigationAppImageNativeGui", true],
  ["gradleKotlinScriptSyntaxAppImageNativeGui", true],
  ["kotlinScriptFormatAppImageNativeGui", true],
  ["kotlinStandaloneScriptDraftAppImageNativeGui", true],
  ["kotlinStandaloneScriptOutlineHoverAppImageNativeGui", true],
  ["kotlinStandaloneScriptAssistanceAppImageNativeGui", true],
  ["kotlinStandaloneScriptUsagesAppImageNativeGui", true],
  ["kotlinStandaloneScriptCallHierarchyAppImageNativeGui", true],
  ["kotlinStandaloneScriptTypeNavigationAppImageNativeGui", true],
  ["kotlinStandaloneScriptsAppImageNativeGui", true],
  ["kotlinStandaloneScriptTypeDeclarationsAppImageNativeGui", true],
  ["kotlinExtensionNavigationAppImageNativeGui", true],
  ["kotlinSuspendNavigationAppImageNativeGui", true],
  ["javaKotlinDependencyPropertyDefinitionAppImageNativeGui", true],
  ["javaKotlinJvmStaticDefinitionAppImageNativeGui", true],
  ["javaKotlinJvmNameDefinitionAppImageNativeGui", true],
  ["javaKotlinJvmNameDraftDefinitionAppImageNativeGui", true],
  ["javaKotlinJvmStaticDraftDefinitionAppImageNativeGui", true],
  ["javaKotlinJvmStaticMixedDraftDefinitionAppImageNativeGui", true],
  ["javaDraftKotlinJvmStaticUsagesAppImageNativeGui", true],
  ["kotlinSavedJavaDraftJvmStaticUsagesAppImageNativeGui", true],
  ["kotlinJavaMixedDraftJvmStaticUsagesAppImageNativeGui", true],
  ["kotlinJavaMethodDefinitionAppImageNativeGui", true],
  ["kotlinJavaMethodUsagesAppImageNativeGui", true],
  ["javaKotlinMethodUsagesAppImageNativeGui", true],
  ["javaMixedDraftKotlinJvmStaticUsagesAppImageNativeGui", true],
  ["javaKotlinJvmStaticUsagesAppImageNativeGui", true],
  ["javaKotlinJvmNameUsagesAppImageNativeGui", true],
  ["javaKotlinJvmNameDraftUsagesAppImageNativeGui", true],
  ["kotlinDraftSavedJavaJvmStaticUsagesAppImageNativeGui", true],
  ["kotlinUpstreamKotlinTypeDefinitionAppImageNativeGui", true],
  ["kotlinCrossModuleDraftDiagnosticsAppImageNativeGui", true],
  ["kotlinCrossModuleDraftCompletionAppImageNativeGui", true],
  ["kotlinCrossModuleDraftCallAssistanceAppImageNativeGui", true],
  ["kotlinCrossModuleDraftImportAppImageNativeGui", true],
  ["kotlinCrossModuleDraftDefinitionAppImageNativeGui", true],
  ["kotlinDraftSavedUpstreamDefinitionAppImageNativeGui", true],
  ["kotlinDraftUpstreamTypeDefinitionAppImageNativeGui", true],
  ["kotlinTransitiveTypeUsagesAppImageNativeGui", true],
  ["kotlinDraftSavedUpstreamJavaDefinitionAppImageNativeGui", true],
  ["jvmDownstreamJavaMethodUsagesAppImageNativeGui", true],
  ["kotlinJavaDependencyDiagnosticsAppImageNativeGui", true],
  ["kotlinWorkspaceDependencyDiagnosticsAppImageNativeGui", true],
  ["kotlinUpstreamDraftDiagnosticsAppImageNativeGui", true],
  ["kotlinWorkspaceDependencyCompletionAppImageNativeGui", true],
  ["kotlinWorkspaceDependencyImportAppImageNativeGui", true],
  ["kotlinImportReferenceSitesAppImageNativeGui", true],
  ["kotlinImportTopLevelFunctionsAppImageNativeGui", true],
  ["kotlinImportExtensionFunctionsAppImageNativeGui", true],
  ["kotlinImportCallShapesAppImageNativeGui", true],
  ["kotlinImportObjectFunctionsAppImageNativeGui", true],
  ["kotlinImportCompanionFunctionsAppImageNativeGui", true],
  ["kotlinImportJavaStaticFunctionsAppImageNativeGui", true],
  ["kotlinImportBinaryStaticFunctionsAppImageNativeGui", true],
  ["kotlinWorkspaceDependencyJavaImportAppImageNativeGui", true],
  ["kotlinUpstreamCallAssistanceAppImageNativeGui", true],
  ["kotlinUpstreamJavaCallAssistanceAppImageNativeGui", true],
  ["kotlinUpstreamJavaDraftDiagnosticsAppImageNativeGui", true],
  ["kotlinDraftUsagesAppImageNativeGui", true],
  ["kotlinTestDraftUsagesAppImageNativeGui", true],
  ["kotlinDraftMemberUsagesAppImageNativeGui", true],
  ["kotlinDraftCompanionUsagesAppImageNativeGui", true],
  ["kotlinDraftJvmStaticCompanionUsagesAppImageNativeGui", true],
  ["kotlinDraftTypeUsagesAppImageNativeGui", true],
  ["kotlinDraftPropertyUsagesAppImageNativeGui", true],
  ["kotlinDraftMemberPropertyUsagesAppImageNativeGui", true],
  ["kotlinDraftConstructorPropertyUsagesAppImageNativeGui", true],
  ["kotlinDraftMutablePropertyUsagesAppImageNativeGui", true],
  ["kotlinDraftMutableConstructorPropertyUsagesAppImageNativeGui", true],
  ["kotlinDraftReadWritePropertyUsagesAppImageNativeGui", true],
  ["kotlinDraftReadWriteConstructorPropertyUsagesAppImageNativeGui", true],
  ["kotlinDraftReadWriteTopLevelPropertyUsagesAppImageNativeGui", true],
  ["kotlinDraftDownstreamTypeUsagesAppImageNativeGui", true],
  ["kotlinDraftImplementationsAppImageNativeGui", true],
  ["kotlinDraftTypeHierarchyAppImageNativeGui", true],
  ["kotlinDraftCallHierarchyAppImageNativeGui", true],
  ["kotlinSameSourceSetDraftDefinitionAppImageNativeGui", true],
  ["kotlinTestDraftDefinitionAppImageNativeGui", true],
  ["kotlinDraftToSavedDefinitionAppImageNativeGui", true],
  ["kotlinDraftMemberDefinitionAppImageNativeGui", true],
  ["kotlinDraftCompanionDefinitionAppImageNativeGui", true],
  ["kotlinDraftJvmStaticCompanionDefinitionAppImageNativeGui", true],
  ["kotlinDraftTypeDefinitionAppImageNativeGui", true],
  ["kotlinMutableDelegatedPropertyNavigationAppImageNativeGui", true],
  ["kotlinDelegatedMemberNavigationAppImageNativeGui", true],
  ["kotlinPropertyImportAliasAppImageNativeGui", true],
  ["kotlinDelegatedPropertyNavigationAppImageNativeGui", true],
  ["kotlinDraftPropertyDefinitionAppImageNativeGui", true],
  ["kotlinDraftMemberPropertyDefinitionAppImageNativeGui", true],
  ["kotlinDraftConstructorPropertyDefinitionAppImageNativeGui", true],
  ["kotlinDraftMutablePropertyDefinitionAppImageNativeGui", true],
  ["kotlinDraftMutableConstructorPropertyDefinitionAppImageNativeGui", true],
  ["kotlinDraftMutableTopLevelPropertyDefinitionAppImageNativeGui", true],
  ["kotlinDraftReadWritePropertyDefinitionAppImageNativeGui", true],
  ["kotlinDraftReadWriteConstructorPropertyDefinitionAppImageNativeGui", true],
  ["kotlinDraftReadWriteTopLevelPropertyDefinitionAppImageNativeGui", true],
  ["kotlinDraftJavaDefinitionAppImageNativeGui", true],
  ["kotlinDraftJavaOverlayDefinitionAppImageNativeGui", true],
  ["kotlinDraftJavaOverlayUsagesAppImageNativeGui", true],
  ["javaDraftJavaMethodUsagesAppImageNativeGui", true],
  ["javaSavedJavaMethodUsagesAppImageNativeGui", true],
  ["kotlinControlClickDefinitionAppImageNativeGui", true],
  ["kotlinTestDraftMainJavaDefinitionAppImageNativeGui", true],
  ["kotlinOwningTestJavaNavigationAppImageNativeGui", true],
  ["kotlinMixedTestOverloadNavigationAppImageNativeGui", true],
  ["kotlinReciprocalTestDraftNavigationAppImageNativeGui", true],
  ["javaOwningTestKotlinNavigationAppImageNativeGui", true],
  ["kotlinReciprocalTestDiagnosticsAppImageNativeGui", true],
  ["kotlinReciprocalTestMissingImportAppImageNativeGui", true],
  ["kotlinReciprocalTestSignatureHelpAppImageNativeGui", true],
  ["kotlinOrganizeImportsAppImageNativeGui", true],
  ["kotlinReviewCapabilitiesAppImageNativeGui", true],
  ["kotlinExternalFieldImportsAppImageNativeGui", true],
  ["kotlinMissingImportAppImageNativeGui", true],
  ["kotlinProjectImportsAppImageNativeGui", true],
  ["kotlinMoveAppImageNativeGui", true],
  ["kotlinMixedMoveAppImageNativeGui", true],
  ["kotlinSafeDeleteAppImageNativeGui", true],
  ["kotlinExtractVariableAppImageNativeGui", true],
  ["kotlinExtractVariableUnavailableAppImageNativeGui", true],
  ["kotlinInlineVariableAppImageNativeGui", true],
  ["kotlinInlineMethodProposalAppImageNativeGui", true],
  ["kotlinExtractMethodProposalAppImageNativeGui", true],
  ["kotlinManagedExtractMethodAppImageNativeGui", true],
  ["kotlinManagedInlineMethodAppImageNativeGui", true],
  ["kotlinReorderParametersAppImageNativeGui", true],
  ["kotlinConstructorReorderAppImageNativeGui", true],
  ["kotlinConstructorAddRemoveAppImageNativeGui", true],
  ["kotlinSecondaryConstructorEditsAppImageNativeGui", true],
  ["kotlinPrivateMemberParameterEditsAppImageNativeGui", true],
  ["kotlinPrivateExtensionParameterEditsAppImageNativeGui", true],
  ["kotlinPrivateSuspendParameterEditsAppImageNativeGui", true],
  ["kotlinPrivateJvmNameParameterEditsAppImageNativeGui", true],
  ["kotlinPublicParameterRenameAppImageNativeGui", true],
  ["kotlinPublicConstructorParameterRenameAppImageNativeGui", true],
  ["kotlinPublicSuspendParameterRenameAppImageNativeGui", true],
  ["kotlinPrivateMemberParameterRenameAppImageNativeGui", true],
  ["kotlinPrivateExtensionParameterRenameAppImageNativeGui", true],
  ["kotlinPrivateConstructorParameterRenameAppImageNativeGui", true],
  ["kotlinSuspendAndJvmNameParameterRenameAppImageNativeGui", true],
  ["kotlinAddParameterAppImageNativeGui", true],
  ["kotlinRemoveParameterAppImageNativeGui", true],
  ["kotlinChangeParameterTypeAppImageNativeGui", true],
  ["kotlinTestChangeParameterTypeAppImageNativeGui", true],
  ["kotlinTestRemoveParameterAppImageNativeGui", true],
  ["kotlinTestAddParameterAppImageNativeGui", true],
  ["kotlinTestReorderParametersAppImageNativeGui", true],
  ["kotlinImplementationsAppImageNativeGui", true],
  ["kotlinImplementationsBeforeBuildAppImageNativeGui", true],
  ["kotlinTypeHierarchyAppImageNativeGui", true],
  ["kotlinCallHierarchyAppImageNativeGui", true],
  ["kotlinTestSourceSetAppImageNativeGui", true],
  ["kotlinTestSourceSetBeforeBuildAppImageNativeGui", true],
  ["kotlinTestUsagesAppImageNativeGui", true],
  ["kotlinOwnedTestUsagesAppImageNativeGui", true],
  ["kotlinTestDraftAssistAppImageNativeGui", true],
  ["kotlinTestDraftOutlineAppImageNativeGui", true],
  ["kotlinWorkspaceSymbolsAppImageNativeGui", true],
  ["kotlinParameterHintsAppImageNativeGui", true],
  ["kotlinExpressionTypeDefinitionAppImageNativeGui", true],
  ["kotlinUpstreamExpressionTypeDefinitionAppImageNativeGui", true],
  ["kotlinDraftUpstreamExpressionTypeDefinitionAppImageNativeGui", true],
  ["kotlinJavaExpressionTypeDefinitionAppImageNativeGui", true],
  ["kotlinTestJavaDraftTypeDefinitionAppImageNativeGui", true],
  ["kotlinUpstreamJavaExpressionTypeDefinitionAppImageNativeGui", true],
  ["kotlinFileCreationAppImageNativeGui", true],
  ["kotlinDraftDiagnosticsAppImageNativeGui", true],
  ["kotlinAutomaticSavedDiagnosticsAppImageNativeGui", true],
  ["kotlinMixedDraftDiagnosticsAppImageNativeGui", true],
  ["kotlinMixedDraftCallAssistanceAppImageNativeGui", true],
  ["kotlinJavaDraftImportAppImageNativeGui", true],
  ["kotlinMultiFileDraftAppImageNativeGui", true],
  ["kotlinMultiFileDraftActionsAppImageNativeGui", true],
  ["kotlinTestDraftImportAppImageNativeGui", true],
  ["kotlinTestStructuralNavigationAppImageNativeGui", true],
  ["kotlinTestRenameAppImageNativeGui", true],
  ["kotlinTestLexicalRenameAppImageNativeGui", true],
  ["kotlinPrivatePropertyRenameAppImageNativeGui", true],
  ["kotlinPrivatePropertyRenameExtensionsAppImageNativeGui", true],
  ["kotlinPrivateConstructorPropertyRenameAppImageNativeGui", true],
  ["kotlinPrivateCompoundConstructorPropertyRenameAppImageNativeGui", true],
  ["kotlinPrivateStandardLazyPropertyRenameAppImageNativeGui", true],
  ["kotlinPrivateMemberFunctionRenameAppImageNativeGui", true],
  ["kotlinPrivateExtensionFunctionRenameAppImageNativeGui", true],
  ["kotlinPrivateSuspendFunctionRenameAppImageNativeGui", true],
  ["kotlinPrivateJvmNameFunctionRenameAppImageNativeGui", true],
  ["kotlinTestSafeDeleteAppImageNativeGui", true],
  ["kotlinTestOrganizeImportsAppImageNativeGui", true],
  ["kotlinDraftOrganizeImportsAppImageNativeGui", true],
  ["kotlinTestFormatAppImageNativeGui", true],
  ["kotlinTestLocalVariableAppImageNativeGui", true],
  ["kotlinTestManagedMethodsAppImageNativeGui", true],
  ["kotlinInlineCallableBindingAppImageNativeGui", true],
  ["kotlinUpstreamJavaDefinitionAppImageNativeGui", true],
  ["kotlinFormatDocumentAppImageNativeGui", true],
  ["kotlinFormatSelectionAppImageNativeGui", true],
  ["javaFailsafeReactorAppImageNativeGui", true],
  ["javaCursorNavigationAppImageNativeGui", false],
  ["javaSavedSymbolsAppImageNativeGui", false],
  ["javaGradleSavedSymbolsAppImageNativeGui", false],
  ["javaClosedOverlayNavigationAppImageNativeGui", false],
  ["javaOverlayDefinitionCancellationAppImageNativeGui", false],
  ["javaLanguageIntelligenceAppImageNativeGui", true],
  ["javaLanguageResponsivenessAppImageNativeGui", true],
  ["javaSearchEverywhereNativeGui", true],
  ["javaJdtlsCompatiblePathAppImageNativeGui", true],
  ["javaJdiDebuggerAppImageNativeGui", true],
  ["javaFlightRecorderAppImageNativeGui", true],
  ["javaSelectedTestDebuggerAppImageNativeGui", true],
  ["javaFailedTestDebuggerAppImageNativeGui", true],
  ["javaMavenFailedTestDebuggerAppImageNativeGui", true],
  ["javaProjectDebuggerAppImageNativeGui", true],
  ["javaGradleDiagnosticsAppImageNativeGui", true],
  ["javaMavenPreparationAppImageNativeGui", true],
  ["javaGradleCompositeExecutionAppImageNativeGui", true],
  ["javaGradleCrossModuleClassMoveAppImageNativeGui", true],
  ["javaProjectModelClassRefactoringAppImageNativeGui", true],
  ["javaSafeDeleteTabReconciliationAppImageNativeGui", true],
  ["javaGradleClassMoveRecoveryAppImageNativeGui", true],
  ["javaProjectCoverageAppImageNativeGui", true],
  ["javaProjectTestWorkflowsAppImageNativeGui", true],
  ["javaMavenProjectTestScopeAppImageNativeGui", true],
  ["javaMavenAggregatorDiscoveryAppImageNativeGui", true],
  ["javaProjectWorkingDirectoryAppImageNativeGui", true],
  ["javaDraftRefactoringAppImageNativeGui", true],
  ["javaDraftLocalRenameAppImageNativeGui", true],
  ["javaUnifiedRenameAppImageNativeGui", true],
  ["javaUnifiedRenameRaceAppImageNativeGui", true],
  ["javaSignatureInspectionAppImageNativeGui", true],
  ["javaStaticMemberCompletionAppImageNativeGui", true],
  ["javaGradleStaticMemberCompletionAppImageNativeGui", true],
  ["javaEditorAssistanceSwitchingAppImageNativeGui", true],
  ["javaMavenStaticCompletionRecoveryAppImageNativeGui", true],
  ["javaOpenSignatureInspectionAppImageNativeGui", true],
  ["workspaceCodexTerminalAppImageNativeGui", true],
  ["workspaceAgentWorkbenchAppImageNativeGui", false],
  ["workspaceAgentConversationHistoryAppImageNativeGui", false],
  ["workspaceAgentConversationFollowUpAppImageNativeGui", false],
  ["workspaceAgentConversationStartAppImageNativeGui", false],
  ["workspaceMultipleHarnessesAppImageNativeGui", false],
  ["workspaceLocalModelTerminalAppImageNativeGui", false],
  ["workspaceLocalModelPresetsAppImageNativeGui", false],
  ["desktopAppearanceAppImageNativeGui", false],
  ["desktopPanelLayoutPreferencesAppImageNativeGui", false],
  ["desktopWorkbenchKeymapAppImageNativeGui", false],
  ["editorDiskComparisonFormatRaceAppImageNativeGui", true],
  ["editorBufferReviewAppImageNativeGui", true],
  ["editorAppImageReplacementNativeGui", true],
  ["typeScriptSymbolNavigationAppImageNativeGui", true],
  ["cSymbolNavigationAppImageNativeGui", true],
  ["cIndependentMethodCatalogAppImageNativeGui", true],
  ["cCursorNavigationAppImageNativeGui", true],
  ["cCursorFeedbackAppImageNativeGui", true],
  ["cParallelReferenceFamilyAppImageNativeGui", true],
  ["mixedCTypeScriptNavigationAppImageNativeGui", true],
  ["cLegacyRenameAppImageNativeGui", true],
  ["cManagedRenameAppImageNativeGui", true],
  ["piRealAgentAppImageNativeGui", false],
  ["piSyntheticLieAppImageNativeGui", false],
  ["piInferenceLieAppImageNativeGui", false],
  ["javaDraftMemberRenameAppImageNativeGui", true],
  ["javaGradleDraftRecoveryAppImageNativeGui", true],
  ["javaMethodRefactoringAppImageNativeGui", true],
  ["javaExtractExpressionAppImageNativeGui", true],
  ["javaInlineRefactoringsAppImageNativeGui", true],
  ["javaGradleInlineMethodAppImageNativeGui", true],
  ["javaLargePackageAppImageNativeGui", false],
  ["javaConditionalDebuggerAppImageNativeGui", true],
  ["javaCleanupAppImageNativeGui", true],
  ["javaCleanupGroupSelectionAppImageNativeGui", true],
  ["javaOrderedCleanupAppImageNativeGui", true],
  ["javaOrderedCleanupProjectStyleAppImageNativeGui", true],
  ["javaSavedFileRefactoringAppImageNativeGui", true],
  ["javaBatchFormatterProfileAppImageNativeGui", true],
  ["javaInlineMethodUpgradeAppImageNativeGui", true],
  ["javaParameterObjectAppImageNativeGui", true],
  ["javaFunctionalReferencesAppImageNativeGui", true],
  ["javaExtractDelegateAppImageNativeGui", true],
  ["javaParameterTypeAppImageNativeGui", true],
  ["javaModuleCreationAppImageNativeGui", true],
  ["javaModuleRenameAppImageNativeGui", true],
  ["javaGradleModuleRenameInboundAppImageNativeGui", true],
  ["javaGradleApplicationModuleRenameAppImageNativeGui", true],
  ["javaConstructorRefactoringAppImageNativeGui", true],
  ["javaFieldTypeAppImageNativeGui", true],
  ["javaMemberRefactoringAppImageNativeGui", true],
  ["javaJpqlReviewAppImageNativeGui", true],
  ["javaJpqlOpaqueResourceAppImageNativeGui", true],
  ["javaJpqlManagedAppImageNativeGui", true],
  ["javaJpqlNamedQueryAppImageNativeGui", true],
  ["javaGradleExtractMethodAppImageNativeGui", true],
  ["javaMavenTestJvmSelectionAppImageNativeGui", true],
  ["javaMavenFailsafeContextAppImageNativeGui", true],
  ["java26EditorDiagnosticsAppImageNativeGui", true],
  ["javaEditorDiagnosticsAppImageNativeGui", true],
  ["java27ProjectContextAppImageNativeGui", true],
  ["javaCoverageAppImageNativeGui", false],
  ["javaReferenceDevelopmentAppImageNativeGui", true],
  ["javaReferenceBackendAppImageNativeGui", true],
  ["javaDependencyCyclesAppImageNativeGui", true],
  ["javaDependencyCycleCancellationAppImageNativeGui", true],
  ["javaModuleRelationshipsAppImageNativeGui", true],
  ["javaLspFieldReviewAppImageNativeGui", true],
  ["javaSpringBootStarterAppImageNativeGui", true],
  ["javaSpringBootGradleStarterAppImageNativeGui", true],
  ["javaProjectModelSourceRootRefactoringAppImageNativeGui", true],
  ["javaProjectModelPackageMoveAppImageNativeGui", true],
  ["javaNamedModulePackageMoveAppImageNativeGui", true],
  ["javaNamedModulePackageReviewOnlyAppImageNativeGui", true],
  ["javaNamedModulePackageCompilerRefusalAppImageNativeGui", true],
]);

export class NativeDesktopStoryError extends Error {
  constructor(message, { code, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = new.target.name;
    this.code = code;
  }
}

export class NativeDesktopStoryPrerequisiteError extends NativeDesktopStoryError {
  constructor(message, options = {}) {
    super(message, { ...options, code: "NATIVE_DESKTOP_STORY_PREREQUISITE" });
  }
}

export class NativeDesktopStoryTimeoutError extends NativeDesktopStoryError {
  constructor(message) {
    super(message, { code: "NATIVE_DESKTOP_STORY_TIMEOUT" });
  }
}

export class NativeDesktopStoryAbortedError extends NativeDesktopStoryError {
  constructor(message) {
    super(message, { code: "NATIVE_DESKTOP_STORY_ABORTED" });
  }
}

export class NativeDesktopStoryExecutionError extends NativeDesktopStoryError {
  constructor(message, options = {}) {
    super(message, { ...options, code: "NATIVE_DESKTOP_STORY_EXECUTION" });
  }
}

function commandLabel(command, arguments_) {
  return [command, ...arguments_].map((value) => JSON.stringify(value)).join(" ");
}

function pathEntries(environment) {
  return (environment.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .map((entry) => path.resolve(entry));
}

async function assertExecutable(absolutePath, name) {
  if (!path.isAbsolute(absolutePath)) {
    throw new NativeDesktopStoryPrerequisiteError(
      `${name} must resolve to an absolute path, received ${absolutePath}`,
    );
  }

  try {
    await access(absolutePath, fsConstants.X_OK);
  } catch (error) {
    throw new NativeDesktopStoryPrerequisiteError(
      `${name} is unavailable or not executable at ${absolutePath}`,
      { cause: error },
    );
  }
}

async function resolveExecutable(prerequisite, environment) {
  const configured = environment[prerequisite.variable];
  if (configured) {
    if (!path.isAbsolute(configured)) {
      throw new NativeDesktopStoryPrerequisiteError(
        `${prerequisite.variable} must be absolute, received ${configured}`,
      );
    }
    const absolutePath = path.normalize(configured);
    await assertExecutable(absolutePath, prerequisite.name);
    return absolutePath;
  }

  for (const directory of pathEntries(environment)) {
    const candidate = path.join(directory, prerequisite.command);
    try {
      await access(candidate, fsConstants.X_OK);
      return candidate;
    } catch {
      // Continue until every explicit PATH entry has been checked.
    }
  }

  throw new NativeDesktopStoryPrerequisiteError(
    `${prerequisite.name} was not found; set ${prerequisite.variable} to its absolute executable path`,
  );
}

export function preflightNativeJavaImportPython({
  pythonPath = NATIVE_JAVA_IMPORT_PYTHON_PATH,
  run = spawnSync,
} = {}) {
  if (pythonPath !== NATIVE_JAVA_IMPORT_PYTHON_PATH) {
    throw new NativeDesktopStoryPrerequisiteError(
      `Native Java import Python must be ${NATIVE_JAVA_IMPORT_PYTHON_PATH}`,
    );
  }

  const result = run(pythonPath, ["-c", NATIVE_JAVA_IMPORT_GTK_PREFLIGHT], {
    encoding: "utf8",
    timeout: 10_000,
  });
  if (result.error || result.status !== 0) {
    const diagnostic = `${result.stderr ?? result.stdout ?? ""}`.trim().slice(-2_000);
    throw new NativeDesktopStoryPrerequisiteError(
      `Native Java import requires ${pythonPath} with PyGObject GTK3${diagnostic ? `: ${diagnostic}` : ""}`,
      { cause: result.error },
    );
  }
  return pythonPath;
}

export async function resolveNativeDesktopPrerequisites(
  environment = process.env,
  {
    applicationPath = defaultApplicationPath,
    requiresNativeJavaImport = false,
    preflightPython = preflightNativeJavaImportPython,
    displayBackend = "x11",
    requiresWaylandClipboard = false,
  } = {},
) {
  if (process.platform !== "linux") {
    throw new NativeDesktopStoryPrerequisiteError(
      `desktop/tauri-webdriver scaffolding requires Linux, received ${process.platform}`,
    );
  }

  const resolved = {};
  const prerequisites = displayBackend === "wayland"
    ? [
        ...executablePrerequisites.filter(({ command }) => command !== "xvfb-run"),
        ...waylandPrerequisites,
        ...(requiresWaylandClipboard ? waylandClipboardPrerequisites : []),
      ]
    : executablePrerequisites;
  for (const prerequisite of prerequisites) {
    resolved[prerequisite.exposedAs] = await resolveExecutable(prerequisite, environment);
  }

  const application = path.normalize(applicationPath);
  const configuredApplication = environment.IDE_DESKTOP_APPLICATION_PATH;
  if (configuredApplication && path.normalize(configuredApplication) !== application) {
    throw new NativeDesktopStoryPrerequisiteError(
      `IDE_DESKTOP_APPLICATION_PATH cannot override the freshly built application at ${application}`,
    );
  }
  await assertExecutable(application, "fresh release/no-bundle Tauri application");
  resolved.IDE_STORY_NATIVE_GUI_APPLICATION_PATH = application;

  if (requiresNativeJavaImport) {
    await assertExecutable(NATIVE_JAVA_IMPORT_PYTHON_PATH, "native Java import Python");
    const pythonPath = await preflightPython();
    if (pythonPath !== NATIVE_JAVA_IMPORT_PYTHON_PATH) {
      throw new NativeDesktopStoryPrerequisiteError(
        `Native Java import Python preflight must return ${NATIVE_JAVA_IMPORT_PYTHON_PATH}`,
      );
    }
    resolved.IDE_STORY_NATIVE_GUI_PYTHON_PATH = pythonPath;
  }

  return Object.freeze(resolved);
}

function assertContained(root, candidate, label) {
  const relative = path.relative(root, candidate);
  if (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
  ) {
    return;
  }
  throw new NativeDesktopStoryExecutionError(`${label} escapes native GUI Story sandbox ${root}`);
}

export async function createNativeDesktopSandbox({
  artifactRoot = process.env.NATIVE_GUI_ARTIFACT_ROOT ?? defaultArtifactRoot,
  environment = process.env,
} = {}) {
  const absoluteArtifactRoot = path.resolve(artifactRoot);
  await mkdir(absoluteArtifactRoot, { recursive: true });
  const root = await mkdtemp(path.join(absoluteArtifactRoot, "run-"));
  const paths = {
    root,
    artifacts: path.join(root, "artifacts"),
    home: path.join(root, "home"),
    xdgConfig: path.join(root, "xdg/config"),
    xdgCache: path.join(root, "xdg/cache"),
    xdgData: path.join(root, "xdg/data"),
    xdgState: path.join(root, "xdg/state"),
    xdgRuntime: path.join(root, "xdg/runtime"),
    ideHome: path.join(root, "ide-home"),
    scenarioRoot: path.join(root, "scenarios"),
    workspace: path.join(root, "workspace"),
    temporary: path.join(root, "tmp"),
  };

  for (const [label, directory] of Object.entries(paths)) {
    assertContained(root, directory, label);
    if (label !== "root") await mkdir(directory, { recursive: true });
  }
  await chmod(paths.xdgRuntime, 0o700);

  const sandboxEnvironment = {
    ...environment,
    HOME: paths.home,
    XDG_CONFIG_HOME: paths.xdgConfig,
    XDG_CACHE_HOME: paths.xdgCache,
    XDG_DATA_HOME: paths.xdgData,
    XDG_STATE_HOME: paths.xdgState,
    XDG_RUNTIME_DIR: paths.xdgRuntime,
    IDE_HOME: paths.ideHome,
    IDE_STORY_NATIVE_GUI_SCENARIO_ROOT: paths.scenarioRoot,
    IDE_WORKSPACE_ROOT: paths.workspace,
    TMPDIR: paths.temporary,
    TEMP: paths.temporary,
    TMP: paths.temporary,
    GDK_BACKEND: "x11",
    IDE_STORY_NATIVE_GUI_TARGET: "desktop/tauri-webdriver",
    IDE_STORY_NATIVE_GUI_DESIRED_WEBVIEW_WIDTH: String(NATIVE_DESKTOP_DESIRED_WEBVIEW_WIDTH),
    IDE_STORY_NATIVE_GUI_DESIRED_WEBVIEW_HEIGHT: String(NATIVE_DESKTOP_DESIRED_WEBVIEW_HEIGHT),
    IDE_STORY_NATIVE_GUI_SANDBOX_PATH: root,
    IDE_STORY_NATIVE_GUI_ARTIFACT_PATH: paths.artifacts,
  };
  delete sandboxEnvironment.DISPLAY;
  delete sandboxEnvironment.WAYLAND_DISPLAY;
  delete sandboxEnvironment.IDE_STORY_NATIVE_GUI_DISPLAY_BACKEND;
  delete sandboxEnvironment.DBUS_SESSION_BUS_ADDRESS;
  delete sandboxEnvironment.AT_SPI_BUS_ADDRESS;
  delete sandboxEnvironment.IDE_REFACTORKIT_DAEMON;
  delete sandboxEnvironment.IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE;
  delete sandboxEnvironment.IDE_STORY_NATIVE_GUI_PYTHON_PATH;

  return Object.freeze({
    root,
    paths: Object.freeze(paths),
    environment: Object.freeze(sandboxEnvironment),
  });
}

export function createNativeDesktopRuntimeEnvironment(sandboxEnvironment, prerequisites) {
  const ownedExecutableDirectories = [
    prerequisites.IDE_STORY_NATIVE_GUI_TAURI_DRIVER_PATH,
    prerequisites.IDE_STORY_NATIVE_GUI_WEBKIT_WEBDRIVER_PATH,
    prerequisites.IDE_STORY_NATIVE_GUI_XVFB_RUN_PATH,
    prerequisites.IDE_STORY_NATIVE_GUI_KWIN_WAYLAND_PATH,
    prerequisites.IDE_STORY_NATIVE_GUI_QDBUS6_PATH,
    prerequisites.IDE_STORY_NATIVE_GUI_DBUS_RUN_SESSION_PATH,
    prerequisites.IDE_STORY_NATIVE_GUI_DBUS_UPDATE_ACTIVATION_ENVIRONMENT_PATH,
    prerequisites.IDE_STORY_NATIVE_GUI_APPLICATION_PATH,
  ].filter(Boolean).map((executablePath) => path.dirname(executablePath));
  const buildToolDirectories = [
    sandboxEnvironment.IDE_JAVA_CONTEXT_TEST_GRADLE,
    sandboxEnvironment.IDE_JAVA_CONTEXT_TEST_MAVEN,
    sandboxEnvironment.IDE_STORY_NATIVE_AGENT_EXECUTABLE,
  ].filter((executable) => typeof executable === "string" && path.isAbsolute(executable))
    .map((executable) => path.dirname(executable));
  const jdkHome = sandboxEnvironment.IDE_JAVA_CONTEXT_TEST_JDK;
  if (typeof jdkHome === "string" && path.isAbsolute(jdkHome))
    buildToolDirectories.push(path.join(jdkHome, "bin"));
  const runtimePath = [
    ...new Set([...ownedExecutableDirectories, ...buildToolDirectories, "/usr/bin", "/bin"]),
  ].join(path.delimiter);
  const runtimeEnvironment = {
    ...sandboxEnvironment,
    ...prerequisites,
    PATH: runtimePath,
    NO_COLOR: "1",
  };
  delete runtimeEnvironment.IDE_REFACTORKIT_DAEMON;
  delete runtimeEnvironment.IDE_ALLOW_REFACTORKIT_DAEMON_OVERRIDE;
  return Object.freeze(runtimeEnvironment);
}

export async function findNativeDesktopSandboxProcesses(
  sandboxPath,
  { procRoot = "/proc", excludeProcessIds = [process.pid] } = {},
) {
  if (!path.isAbsolute(sandboxPath)) {
    throw new NativeDesktopStoryExecutionError(
      `Native desktop Story cleanup requires an absolute sandbox path: ${sandboxPath}`,
    );
  }
  const marker = `IDE_STORY_NATIVE_GUI_SANDBOX_PATH=${sandboxPath}`;
  const excluded = new Set(excludeProcessIds);
  let entries;
  try {
    entries = await readdir(procRoot, { withFileTypes: true });
  } catch (error) {
    throw new NativeDesktopStoryExecutionError(
      `Native desktop Story could not scan process environments under ${procRoot}`,
      { cause: error },
    );
  }

  const matches = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name))
      .map(async (entry) => {
        const processId = Number(entry.name);
        if (excluded.has(processId)) return undefined;
        try {
          const environment = await readFile(path.join(procRoot, entry.name, "environ"), "utf8");
          return environment.split("\0").includes(marker) ? processId : undefined;
        } catch {
          return undefined;
        }
      }),
  );
  return matches.filter((processId) => processId !== undefined).sort((left, right) => left - right);
}

function signalSandboxProcess(processId, signal) {
  try {
    process.kill(processId, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

export async function cleanupNativeDesktopSandboxProcesses(
  sandboxPath,
  {
    findProcesses = findNativeDesktopSandboxProcesses,
    sendSignal = signalSandboxProcess,
    termTimeoutMs = NATIVE_DESKTOP_SANDBOX_STOP_TIMEOUT_MS,
    killTimeoutMs = NATIVE_DESKTOP_SANDBOX_STOP_TIMEOUT_MS,
    pollIntervalMs = 25,
  } = {},
) {
  const detected = new Set();
  const termSignaled = new Set();
  const killSignaled = new Set();

  const scan = async () => {
    const processIds = await findProcesses(sandboxPath);
    for (const processId of processIds) detected.add(processId);
    return processIds;
  };
  const signalNew = async (signal, signaled) => {
    const processIds = await scan();
    for (const processId of processIds) {
      if (signaled.has(processId)) continue;
      sendSignal(processId, signal);
      signaled.add(processId);
    }
    return processIds;
  };
  const waitForEmpty = async (timeoutMs, signal, signaled) => {
    const deadline = Date.now() + timeoutMs;
    let remaining = await signalNew(signal, signaled);
    while (remaining.length > 0 && Date.now() < deadline) {
      await wait(Math.min(pollIntervalMs, Math.max(1, deadline - Date.now())));
      remaining = await signalNew(signal, signaled);
    }
    return remaining;
  };

  let remaining = await waitForEmpty(termTimeoutMs, "SIGTERM", termSignaled);
  if (remaining.length > 0) {
    remaining = await waitForEmpty(killTimeoutMs, "SIGKILL", killSignaled);
  }
  const survivors = await scan();
  return Object.freeze({
    sandboxPath,
    termTimeoutMs,
    killTimeoutMs,
    detectedProcessIds: Object.freeze([...detected].sort((left, right) => left - right)),
    termSignaledProcessIds: Object.freeze([...termSignaled].sort((left, right) => left - right)),
    killSignaledProcessIds: Object.freeze([...killSignaled].sort((left, right) => left - right)),
    survivorProcessIds: Object.freeze(survivors),
  });
}

function signalProcessGroup(processId, signal) {
  if (!processId) return;
  try {
    if (process.platform === "win32") process.kill(processId, signal);
    else process.kill(-processId, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function runOwnedProcess(
  command,
  arguments_,
  {
    cwd = repositoryRoot,
    environment = process.env,
    signal,
    timeoutMs = NATIVE_DESKTOP_OUTER_TIMEOUT_MS,
    stopTimeoutMs = PROCESS_STOP_TIMEOUT_MS,
    stdio = "inherit",
  } = {},
) {
  if (signal?.aborted) {
    throw new NativeDesktopStoryAbortedError(
      `Native desktop Story command aborted before start: ${commandLabel(command, arguments_)}`,
    );
  }

  const child = spawn(command, arguments_, {
    cwd,
    detached: process.platform !== "win32",
    env: environment,
    stdio,
  });
  const exit = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, exitSignal) => resolve({ code, signal: exitSignal }));
  });
  let stopReason;
  let stopPromise;
  const stop = (reason) => {
    if (stopPromise) return stopPromise;
    stopReason = reason;
    stopPromise = (async () => {
      signalProcessGroup(child.pid, "SIGTERM");
      await Promise.race([exit.catch(() => undefined), wait(stopTimeoutMs)]);
      signalProcessGroup(child.pid, "SIGKILL");
    })();
    return stopPromise;
  };
  const abort = () => void stop("aborted");
  signal?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(() => void stop("timeout"), timeoutMs);
  timeout.unref();

  try {
    const result = await exit;
    await stopPromise;
    if (stopReason === "timeout") {
      throw new NativeDesktopStoryTimeoutError(
        `Native desktop Story command exceeded ${timeoutMs}ms: ${commandLabel(command, arguments_)}`,
      );
    }
    if (stopReason === "aborted") {
      throw new NativeDesktopStoryAbortedError(
        `Native desktop Story command aborted: ${commandLabel(command, arguments_)}`,
      );
    }
    if (result.code !== 0) {
      const outcome = result.signal ? `signal ${result.signal}` : `exit code ${result.code}`;
      throw new NativeDesktopStoryExecutionError(
        `Native desktop Story command failed with ${outcome}: ${commandLabel(command, arguments_)}`,
      );
    }
  } catch (error) {
    await stop(stopReason ?? "execution-error");
    if (error instanceof NativeDesktopStoryError) throw error;
    throw new NativeDesktopStoryExecutionError(
      `Native desktop Story command could not run: ${commandLabel(command, arguments_)}`,
      { cause: error },
    );
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
    signalProcessGroup(child.pid, "SIGKILL");
  }
}

export function nativeDesktopBuildCommand() {
  return {
    command: "pnpm",
    arguments: ["--filter", "@ide/desktop", "tauri", "build", "--no-bundle", "--ci"],
  };
}

async function sha256File(filePath) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

export async function reuseNativeAppImage(manifestPath) {
  const source = path.resolve(manifestPath);
  const manifest = JSON.parse(await readFile(source, "utf8"));
  const applicationPath = manifest?.executables?.IDE_STORY_NATIVE_GUI_APPLICATION_PATH;
  const evidence = manifest?.evidence;
  if (evidence?.artifactKind !== "appimage" || evidence.packagedApplication !== true ||
      typeof applicationPath !== "string" || !path.isAbsolute(applicationPath) ||
      !/^[0-9a-f]{64}$/.test(evidence.applicationSha256 ?? "")) {
    throw new NativeDesktopStoryPrerequisiteError("The manifest must identify a packaged AppImage and its SHA-256.");
  }
  await assertExecutable(applicationPath, "AppImage from the native story manifest");
  const sha256 = await sha256File(applicationPath);
  if (sha256 !== evidence.applicationSha256) {
    throw new NativeDesktopStoryPrerequisiteError("The AppImage no longer matches the native story manifest.");
  }
  return {
    path: applicationPath,
    sha256,
    command: { executable: "reuse AppImage", arguments: [source] },
    timeoutMs: 0,
  };
}

export async function buildNativeDesktopApplication({
  signal,
  environment = process.env,
  applicationPath = defaultApplicationPath,
  timeoutMs = NATIVE_DESKTOP_BUILD_TIMEOUT_MS,
  run = runOwnedProcess,
  buildCommand = nativeDesktopBuildCommand(),
} = {}) {
  await run(buildCommand.command, buildCommand.arguments, {
    cwd: repositoryRoot,
    signal,
    environment,
    timeoutMs,
    stdio: "inherit",
  });

  const absoluteApplicationPath = path.normalize(applicationPath);
  await assertExecutable(absoluteApplicationPath, "fresh release/no-bundle Tauri application");
  return Object.freeze({
    path: absoluteApplicationPath,
    sha256: await sha256File(absoluteApplicationPath),
    command: Object.freeze({
      executable: buildCommand.command,
      arguments: Object.freeze([...buildCommand.arguments]),
    }),
    timeoutMs,
  });
}

export function discoverNativeDesktopSelection(profile, { discover = discoverCucumberSelection } = {}) {
  if (!supportedProfiles.has(profile)) {
    throw new NativeDesktopStoryExecutionError(
      `Unsupported native desktop Story profile: ${profile}`,
    );
  }

  let scenarios;
  try {
    scenarios = discover({ repositoryRoot, profile, cucumberEntry }).map(
      (scenario) => Object.freeze({ ...scenario, tags: Object.freeze([...scenario.tags]) }),
    );
  } catch (error) {
    throw new NativeDesktopStoryExecutionError(
      `Native desktop Story profile discovery failed: ${profile}`,
      { cause: error },
    );
  }
  return Object.freeze({
    profile,
    hasScenarios: scenarios.length > 0,
    includesNativeJavaImport: scenarios.some(({ tags }) => tags.includes(NATIVE_JAVA_IMPORT_TAG)),
    scenarios: Object.freeze(scenarios),
  });
}

export function profileSelectsScenarios(profile) {
  return discoverNativeDesktopSelection(profile).hasScenarios;
}

export function nativeDesktopLaunchCommand(prerequisites, profile, displayBackend = "x11") {
  const cucumber = [
    process.execPath, "--import", "tsx", cucumberEntry, "--config", "cucumber.js", "--profile", profile,
  ];
  if (displayBackend === "wayland") {
    return {
      command: prerequisites.IDE_STORY_NATIVE_GUI_DBUS_RUN_SESSION_PATH,
      arguments: ["--", "/bin/bash", path.join(repositoryRoot, "scripts/run-native-wayland-session.sh"), ...cucumber],
    };
  }
  return {
    command: prerequisites.IDE_STORY_NATIVE_GUI_XVFB_RUN_PATH,
    arguments: [
      "--auto-servernum",
      `--server-args=-screen 0 ${NATIVE_DESKTOP_DESIRED_WEBVIEW_WIDTH}x${NATIVE_DESKTOP_DESIRED_WEBVIEW_HEIGHT}x24`,
      "--",
      prerequisites.IDE_STORY_NATIVE_GUI_DBUS_RUN_SESSION_PATH,
      "--",
      ...cucumber,
    ],
  };
}

export async function runNativeDesktopStory(
  profile,
  {
    signal,
    environment = process.env,
    selectsScenarios = discoverNativeDesktopSelection,
    buildApplication = buildNativeDesktopApplication,
    resolvePrerequisites = resolveNativeDesktopPrerequisites,
    createSandbox = createNativeDesktopSandbox,
    createRuntimeEnvironment = createNativeDesktopRuntimeEnvironment,
    cleanupSandboxProcesses = cleanupNativeDesktopSandboxProcesses,
    run = runOwnedProcess,
    applicationPath = defaultApplicationPath,
    artifactKind = "release-no-bundle",
    displayBackend = "x11",
    buildTimeoutMs = NATIVE_DESKTOP_BUILD_TIMEOUT_MS,
    executionTimeoutMs = profile === "javaReferenceBackendNativeGui" ? 300_000 : profile === "typeScriptSymbolNavigationNativeGui" ? 180_000 : profile === "cSymbolNavigationNativeGui" || profile === "javaGradleCompactSourceNativeGui" || profile === "java26ProjectContextNativeGui" || profile === "javaSelectedTestDebuggerNativeGui" || profile === "javaFailedTestDebuggerNativeGui" || profile === "javaFrameworkTestDebuggerNativeGui" || profile === "javaGradleCompositeExecutionNativeGui"
      ? 360_000
      : profile === "javaProjectModelSourceRootRefactoringNativeGui" ||
    profile === "javaGradleProjectModelPackageMoveNativeGui" ||
    profile === "javaGradleProjectModelClassRefactoringNativeGui" ||
    profile === "javaCursorNavigationNativeGui" ||
    profile === "javaGradlePreviewNativeGui" ||
    profile === "javaGradleJpmsV5NativeGui" ||
    profile === "javaMavenJpmsV5NativeGui" ||
    profile === "javaMavenModuleCreateNativeGui" ||
    profile === "javaGradleModuleCreateNativeGui" ||
    profile === "javaGradleBatchCleanupNativeGui" ||
    profile === "javaMoveMemberNativeGui" ||
    profile === "javaTestJvmNativeGui" ||
    profile === "java26GradleContextNativeGui" ||
    profile === "java27GradleContextNativeGui" ||
    profile === "java27MavenContextNativeGui" ||
    profile === "javaApplicationInputNativeGui" ||
    profile === "javaProjectWorkingDirectoryNativeGui" ||
    profile === "javaEntryPointsNativeGui" ||
    profile === "javaDeclaredProjectNativeGui" ||
    profile === "javaDeclaredProjectTestsNativeGui" ||
    profile === "javaEditorDiagnosticsNativeGui" ||
    profile === "javaEditorDiagnosticsAppImageNativeGui" ||
    profile === "java26EditorDiagnosticsNativeGui" ||
    profile === "java26TestSourceEditorDiagnosticsNativeGui" ||
    profile === "javaGradleEditorDiagnosticsNativeGui" ||
    profile === "javaMultiModuleEditorDiagnosticsNativeGui" ||
    profile === "javaTestSourceEditorDiagnosticsNativeGui" ||
    profile === "javaMetadataOnlyEditorDiagnosticsNativeGui" ||
    profile === "javaExternalSourceEditorDiagnosticsNativeGui" ||
    profile === "javaModularLibraryNavigationNativeGui" ||
    profile === "editorRecoveryHistoryNativeGui"
      ? 240_000
      : profile === "javaLibraryNavigationNativeGui" ||
          profile === "java26PreviewImportNativeGui" ||
          profile === "javaPreviewCompatibilityNativeGui" ||
          profile === "java27PreviewImportNativeGui" ||
          profile === "javaPlatformSourceNativeGui" ||
          profile === "javaGradleDiagnosticsNativeGui" ||
          profile === "javaProjectContextNativeGui" ||
          profile === "javaGradleMixedJvmNativeGui" ||
          profile === "javaGradleKotlinDefinitionNativeGui" ||
          profile === "javaMavenMixedJvmNativeGui" ||
          profile === "java26MavenContextNativeGui" ||
          profile === "java27ProjectContextNativeGui" ||
          profile === "java27PreviewSourceOwnershipNativeGui" ||
          profile === "java27V7OwnerOnlySourceOwnershipNativeGui" ||
          profile === "java27V7JdtlsDefinitionNativeGui" ||
          profile === "javaGradleProjectModelNativeGui" ||
          profile === "javaMavenFailsafeContextNativeGui" ||
          profile === "javaCodeActionsNativeGui" ||
          profile === "javaOnTypeFormattingNativeGui" ||
          profile === "javaJavadocNativeGui" ||
          profile === "javaLanguageResponsivenessNativeGui" ||
          profile === "javaLanguageResponsivenessAppImageNativeGui" ||
          profile === "javaCoverageNativeGui" ||
          profile === "javaTestDiscoveryNativeGui" ||
          profile === "javaOrganizeImportsNativeGui" ||
          profile === "javaParameterRenameNativeGui" ||
          profile === "javaCrossFileRenameNativeGui" ||
          profile === "javaSemanticTypeRenameNativeGui" ||
          profile === "javaMultiDocumentCodeActionNativeGui" ||
          profile === "javaTryCatchCodeActionNativeGui" ||
          profile === "javaFormatterProfileNativeGui" ||
          profile === "javaProjectCoverageNativeGui" ||
          profile === "javaProjectTestRerunNativeGui" ||
          profile === "javaDebuggerNativeGui" ||
          profile === "javaProjectDebuggerNativeGui" ||
          profile === "javaJdiDebuggerNativeGui" ||
          profile === "javaSourceFileCreationNativeGui" ||
          profile === "javaCompactSourceNativeGui" ||
          profile === "javaNamedModuleSourceCreationNativeGui" ||
          profile === "javaProjectScaffoldNativeGui" ||
          profile === "java26ScaffoldNativeGui" ||
          profile === "java26ScaffoldAppImageNativeGui" ||
          profile === "java26ScaffoldBuildNativeGui" ||
          profile === "javaBuildToolsNativeGui" ||
          profile === "javaProjectTestTemplatesGradleNativeGui" ||
          profile === "javaProjectGradleMultimoduleCoverageNativeGui" ||
          profile === "javaProjectJupiterTestsNativeGui" ||
          profile === "javaProjectTestNgTestsNativeGui" ||
          profile === "javaProjectMixedTestEnginesNativeGui" ||
          profile === "javaBatchCleanupNativeGui" ||
          profile === "javaSdkRefactoringNativeGui" ||
          profile === "javaSignatureHierarchyNativeGui" ||
          profile === "javaFunctionalReferencesNativeGui" ||
          profile === "javaConstructorSelectionNativeGui" ||
          profile === "javaGradleModuleRenameKotlinNativeGui" ||
          profile === "javaGradleModuleRenameGroovyNativeGui" ||
          profile === "javaFieldTypeNativeGui" ||
          profile === "javaProjectGradleCommandsNativeGui" ||
          profile === "javaProjectMavenCommandsNativeGui" ||
          profile === "javaConstructorDelegationNativeGui" ||
          profile === "javaConstructorDelegationVariantsNativeGui" ||
          profile === "javaConstructorReferencesNativeGui" ||
          profile === "javaConstructorSignatureNativeGui" ||
          profile === "javaConstructorSignatureVariantsNativeGui" ||
          profile === "javaJpqlReviewNativeGui" ||
          profile === "javaSdkFormatterProfileNativeGui" ||
          profile === "java27V7JdtlsDefinitionNativeGui" ||
          profile === "javaExtractMethodNativeGui" ||
          profile === "javaExtractVariableNativeGui" ||
          profile === "javaInlineRefactoringsNativeGui" ||
          profile === "javaInlineVariableNativeGui" ||
          profile === "javaInlineConstantNativeGui" ||
          profile === "javaExtractParameterNativeGui" ||
          profile === "javaExtractFieldNativeGui" ||
          profile === "javaExtractVariableInitializerNativeGui" ||
          profile === "javaCursorParameterReorderNativeGui" ||
          profile === "javaCursorParameterRenameNativeGui" ||
          profile === "javaPublicParameterReorderRefusalNativeGui" ||
          profile === "javaMakeStaticNativeGui" ||
          profile === "javaMakePublicNativeGui" ||
          profile === "javaRefactorKitLspNativeGui" ||
          profile === "javaExtractInterfaceNativeGui" ||
          profile === "javaExtractSuperclassNativeGui" ||
          profile === "javaPullUpMemberNativeGui" ||
          profile === "javaPushDownMemberNativeGui" ||
          profile === "javaEncapsulateFieldNativeGui" ||
          profile === "javaCursorParameterAdditionNativeGui" ||
          profile === "javaCursorParameterRemovalNativeGui" ||
          profile === "javaCursorParameterTypeChangeNativeGui" ||
          profile === "javaProjectModelClassRefactoringNativeGui" ||
          profile === "javaProjectModelPackageMoveCommandPaletteNativeGui" ||
          profile === "javaSearchEverywhereNativeGui" ||
          profile === "httpClientNativeGui" ||
          profile === "httpOAuthAuthorizationNativeGui" ||
          profile === "gitWorkspaceNativeGui" ||
          profile === "gitHistoryNativeGui" ||
          profile === "gitBranchDeletionNativeGui" ||
          profile === "javaProjectContextGitBranchNativeGui" ||
          profile === "javaGradleProjectContextGitBranchNativeGui" ||
          profile === "javaProjectContextGitRebaseNativeGui" ||
          profile === "javaGradleProjectContextGitRebaseNativeGui" ||
          profile === "httpRequestFilesNativeGui" ||
          profile === "javaDatabaseNativeGui" ||
          profile === "javaDatabasePlansNativeGui"
        ? 180_000
        : NATIVE_DESKTOP_OUTER_TIMEOUT_MS,
  } = {},
) {
  if (artifactKind !== "release-no-bundle" && artifactKind !== "appimage") {
    throw new NativeDesktopStoryExecutionError(
      `Unsupported native desktop artifact kind: ${artifactKind}`,
    );
  }
  if (displayBackend !== "x11" && displayBackend !== "wayland") {
    throw new NativeDesktopStoryPrerequisiteError(`Unsupported native display backend: ${displayBackend}`);
  }
  const packagedApplication = artifactKind === "appimage";
  const discovered = selectsScenarios(profile);
  const selection =
    typeof discovered === "boolean"
      ? {
          profile,
          hasScenarios: discovered,
          includesNativeJavaImport: discovered && ["refactorKitJavaImportNativeGui", "refactorKitLegacyJavaImportNativeGui", "refactorKitCommentJavaImportNativeGui"].includes(profile),
          scenarios: [],
        }
      : discovered;
  if (!selection.hasScenarios) {
    console.log(`Native desktop Story profile ${profile}: SKIP (no scenarios selected).`);
    return { skipped: true };
  }
  if (profile === "javaRefactorKitLspNativeGui") {
    if (environment.IDE_ALLOW_REFACTORKIT_LSP_OVERRIDE !== "1") {
      throw new NativeDesktopStoryPrerequisiteError(
        "The RefactorKit LSP GUI profile requires IDE_ALLOW_REFACTORKIT_LSP_OVERRIDE=1.",
      );
    }
    const lsp = environment.IDE_REFACTORKIT_LSP;
    if (!lsp) {
      throw new NativeDesktopStoryPrerequisiteError(
        "Set IDE_REFACTORKIT_LSP to a source-built RefactorKit LSP executable for this GUI profile.",
      );
    }
    await assertExecutable(lsp, "source-built RefactorKit LSP executable");
  }

  if (profile === "httpOAuthAuthorizationNativeGui") {
    const browser = environment.IDE_STORY_OAUTH_BROWSER_BINARY;
    if (!browser || !path.isAbsolute(browser)) {
      throw new NativeDesktopStoryPrerequisiteError(
        "Set IDE_STORY_OAUTH_BROWSER_BINARY to an absolute Chromium executable for the isolated OAuth browser fixture.",
      );
    }
    await assertExecutable(browser, "OAuth fixture Chromium executable");
  }

  if (profile === "localMongoBrowserAppImageNativeGui") {
    const mongod = environment.IDE_TEST_MONGOD;
    if (!mongod || !path.isAbsolute(mongod)) {
      throw new NativeDesktopStoryPrerequisiteError("Set IDE_TEST_MONGOD to the dedicated MongoDB server executable.");
    }
    await assertExecutable(mongod, "MongoDB fixture server");
  }

  if (displayBackend === "wayland" && profile === "javaLanguageResponsivenessAppImageNativeGui") {
    const keyboard = environment.IDE_STORY_NATIVE_WAYLAND_KEYBOARD_PATH;
    if (!keyboard || !path.isAbsolute(keyboard)) {
      throw new NativeDesktopStoryPrerequisiteError(
        "Run scripts/run-native-wayland-clipboard-story.sh with --profile javaLanguageResponsivenessAppImageNativeGui to use the isolated KWin input client.",
      );
    }
    await assertExecutable(keyboard, "isolated KWin input client");
  }

  const application = await buildApplication({
    signal,
    environment,
    applicationPath,
    timeoutMs: buildTimeoutMs,
  });
  const prerequisites = await resolvePrerequisites(environment, {
    applicationPath: application.path,
    requiresNativeJavaImport: selection.includesNativeJavaImport,
    ...(displayBackend === "wayland" ? {
      displayBackend,
      requiresWaylandClipboard: waylandAppImageProfiles.get(profile) === true,
    } : {}),
  });
  const sandbox = await createSandbox({ environment });
  const tracesJavaRefactoring = selection.scenarios.some(({ tags }) =>
    tags.includes("@native-java-move-member") ||
    tags.includes("@native-java-batch-cleanup") ||
    tags.includes("@native-java-gradle-batch-cleanup") ||
    tags.includes("@native-java-batch-group-selection") ||
    tags.includes("@native-java-ordered-cleanup") ||
    tags.includes("@native-java-ordered-cleanup-project-style") ||
    tags.includes("@native-java-batch-formatter-profile"));
  const runtimeEnvironment = {
    ...createRuntimeEnvironment(sandbox.environment, prerequisites),
    IDE_STORY_NATIVE_GUI_PACKAGED_APPLICATION: packagedApplication ? "1" : "0",
    IDE_STORY_NATIVE_GUI_ARTIFACT_KIND: artifactKind,
    // Isolated native choosers cannot activate AT-SPI through the host's user systemd instance.
    ...(profile === "workspaceCloneAppImageNativeGui" || displayBackend === "wayland" && [
      "workspaceFolderOpenAppImageNativeGui",
      "workspaceSwitcherAppImageNativeGui",
      "javaDatabaseWorkbenchAppImageNativeGui",
      "javaDatabasePlansAppImageNativeGui",
      "javaSqliteDatabasePlansAppImageNativeGui",
      "javaPostgresqlDatabasePlansAppImageNativeGui",
      "javaDatabaseSavepointsAppImageNativeGui",
      "javaDatabaseIndexesAppImageNativeGui",
    ].includes(profile)
      ? { ATSPI_DBUS_IMPLEMENTATION: "dbus-daemon", LC_ALL: "C.UTF-8" } : {}),
    ...([
      "javaDatabaseWorkbenchAppImageNativeGui",
      "javaDatabaseTransactionAppImageNativeGui",
      "javaDatabaseStopAppImageNativeGui",
      "javaDatabaseIndexesAppImageNativeGui",
    ].includes(profile)
      ? { IDE_STORY_JDBC_PATH_ONLY: "1" } : {}),
    ...(tracesJavaRefactoring || profile === "kotlinDependencyGenericReceiverAppImageNativeGui" ||
      profile === "kotlinImportBinaryStaticFunctionsAppImageNativeGui" ? { IDE_JAVA_CONTEXT_TRACE: "1" } : {}),
    ...(packagedApplication ? { APPIMAGE_EXTRACT_AND_RUN: "1" } : {}),
  };

  const manifest = {
    target: "desktop/tauri-webdriver",
    profile,
    selectedScenarios: selection.scenarios.map(({ id, uri, line, name, tags }) => ({
      id,
      uri,
      line,
      name,
      tags,
    })),
    evidence: {
      nativeGui: true,
      e2e: true,
      packagedApplication,
      artifactKind,
      applicationSha256: application.sha256,
      ...(displayBackend === "wayland" ? { displayBackend } : {}),
    },
    build: {
      command: application.command,
      timeoutMs: application.timeoutMs,
    },
    desiredWebViewViewport: {
      width: NATIVE_DESKTOP_DESIRED_WEBVIEW_WIDTH,
      height: NATIVE_DESKTOP_DESIRED_WEBVIEW_HEIGHT,
    },
    sandbox: sandbox.paths,
    executables: prerequisites,
  };
  await writeFile(
    path.join(sandbox.paths.artifacts, "runtime-paths.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );

  const stdout = await open(path.join(sandbox.paths.artifacts, "stdout.log"), "w");
  const stderr = await open(path.join(sandbox.paths.artifacts, "stderr.log"), "w");
  const launch = nativeDesktopLaunchCommand(prerequisites, profile, displayBackend);

  console.log(`Native desktop Story sandbox: ${sandbox.root}`);
  console.log(`Native desktop Story diagnostics: ${sandbox.paths.artifacts}`);
  let executionError;
  try {
    await run(launch.command, launch.arguments, {
      signal,
      environment: runtimeEnvironment,
      timeoutMs: executionTimeoutMs,
      stdio: ["ignore", stdout.fd, stderr.fd],
    });
  } catch (error) {
    executionError = error;
  } finally {
    await Promise.all([stdout.close(), stderr.close()]);
  }

  let cleanup;
  try {
    cleanup = await cleanupSandboxProcesses(sandbox.root);
  } catch (error) {
    if (executionError) {
      throw new AggregateError(
        [executionError, error],
        "Native desktop Story execution and sandbox process cleanup both failed",
      );
    }
    throw error;
  }
  await writeFile(
    path.join(sandbox.paths.artifacts, "post-run-process-cleanup.json"),
    `${JSON.stringify(cleanup, null, 2)}\n`,
    "utf8",
  );
  if (cleanup.survivorProcessIds.length > 0) {
    const cleanupError = new NativeDesktopStoryExecutionError(
      `Native desktop Story sandbox processes survived bounded cleanup: ${cleanup.survivorProcessIds.join(", ")}`,
    );
    if (executionError) {
      throw new AggregateError(
        [executionError, cleanupError],
        "Native desktop Story execution failed and sandbox processes survived cleanup",
      );
    }
    throw cleanupError;
  }
  if (executionError) throw executionError;
  return { skipped: false, sandbox, application, cleanup };
}

function selectedProfile(arguments_) {
  const profileIndex = arguments_.indexOf("--profile");
  if (profileIndex === -1 || !arguments_[profileIndex + 1]) {
    throw new NativeDesktopStoryExecutionError(
      "Native desktop Story runner requires --profile followed by an explicit profile name",
    );
  }
  const profile = arguments_[profileIndex + 1];
  if (!supportedProfiles.has(profile)) {
    throw new NativeDesktopStoryExecutionError(
      `Unsupported native desktop Story profile: ${profile}`,
    );
  }
  return profile;
}

export async function withNativeDesktopCancellation(run) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);

  try {
    return await run(controller.signal);
  } finally {
    process.removeListener("SIGINT", abort);
    process.removeListener("SIGTERM", abort);
  }
}

async function main() {
  try {
    await withNativeDesktopCancellation((signal) =>
      runNativeDesktopStory(selectedProfile(process.argv.slice(2)), { signal }),
    );
  } catch (error) {
    const code = error instanceof NativeDesktopStoryError ? ` [${error.code}]` : "";
    console.error(`Native desktop Story runner failed${code}:`);
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
