import type { EditorTab, JavaEffectiveProjectContext, RefactorKitMethodCapability } from "@ide/contracts";
import { javaPositionQueryFeatures, supportsBoundedSnapshotQueries, supportsImmutableJavaEditorOverlays } from "./javaPositionQueryCapabilities";

const navigationFeatures = {
  typeDefinition: [
    "javaSavedSnapshotTypeDefinition", "typeDefinitionAtPosition", "javaImmutableEditorOverlayTypeDefinition",
  ],
  typeHierarchy: [
    "javaSavedSnapshotTypeHierarchy", "typeHierarchyAtPosition", "javaImmutableEditorOverlayTypeHierarchy",
  ],
  callHierarchy: [
    "javaSavedSnapshotCallHierarchy", "callHierarchyAtPosition", "javaImmutableEditorOverlayCallHierarchy",
  ],
  implementations: [
    "javaSavedSnapshotImplementations", "implementationsAtPosition", "javaImmutableEditorOverlayImplementations",
  ],
} as const;

type NavigationInputs = {
  methods?: readonly RefactorKitMethodCapability[];
  tabs: readonly Pick<EditorTab, "filePath" | "isDirty">[];
  projectPath: string;
  sdkHome: string;
  context?: Pick<JavaEffectiveProjectContext, "status" | "semanticAnalysis"> | null;
  needsSync: boolean;
};

export function resolveJavaNavigationCapabilities({
  methods, tabs, projectPath, sdkHome, context, needsSync,
}: NavigationInputs) {
  const features = javaPositionQueryFeatures(methods);
  const canQuery = context?.semanticAnalysis?.availability !== "unqualified" && !needsSync &&
    supportsBoundedSnapshotQueries(features);
  const projectPrefix = projectPath && projectPath !== "." ? `${projectPath}/` : "";
  const dirtyPaths = tabs.filter(tab => tab.isDirty && tab.filePath.startsWith(projectPrefix));
  const hasDirtyJava = dirtyPaths.some(tab => tab.filePath.endsWith(".java"));
  const hasDirtyKotlin = dirtyPaths.some(tab => tab.filePath.endsWith(".kt"));
  const hasProjectAuthority = sdkHome.trim() !== "" && context?.status === "available";
  const canQueryDraft = hasProjectAuthority && supportsImmutableJavaEditorOverlays(methods);

  function admitted(kind: keyof typeof navigationFeatures) {
    const [saved, position, overlay] = navigationFeatures[kind];
    return canQuery && features?.[saved] === true && features[position] === true &&
      (!hasDirtyJava || (canQueryDraft && features[overlay] === true));
  }

  const supportsKotlinDraftUsages = hasDirtyKotlin
    ? features?.javaMixedDraftJvmStaticCompanionFunctionReferences || features?.javaMixedDraftDownstreamKotlinMethodReferences
    : features?.javaDraftJvmStaticCompanionFunctionReferences || features?.javaDraftDownstreamKotlinMethodReferences;
  const supportsDraftUsages = canQueryDraft &&
    (features?.javaDraftLocalJavaOverlayReferences === true || supportsKotlinDraftUsages === true);
  const supportsSavedUsages = features?.mixedJvmSavedJvmStaticCompanionFunctionReferences === true ||
    features?.javaSavedLocalJavaMethodReferences === true;
  return {
    references: canQuery && hasProjectAuthority &&
      features?.javaSavedSnapshotReferences === true && features.referencesAtPosition === true &&
      (hasDirtyJava || hasDirtyKotlin ? supportsDraftUsages : supportsSavedUsages),
    typeDefinition: admitted("typeDefinition"),
    typeHierarchy: admitted("typeHierarchy"),
    callHierarchy: admitted("callHierarchy"),
    implementations: admitted("implementations"),
  };
}
