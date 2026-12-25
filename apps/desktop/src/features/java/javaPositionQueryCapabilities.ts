import type { RefactorKitMethodCapability } from "@ide/contracts";

type Methods = readonly RefactorKitMethodCapability[] | undefined;
type Features = RefactorKitMethodCapability["features"];

export function javaPositionQueryFeatures(methods: Methods) {
  return methods?.find(method =>
    method.name === "intelligence.query" && method.requiresProject && !method.writesWorkspace,
  )?.features;
}

export function supportsBoundedSnapshotQueries(features: Features): boolean {
  return ["snapshotBound", "typedRefusal", "bounded"].every(feature => features?.[feature] === true);
}

export function supportsImmutableJavaEditorOverlays(methods: Methods): boolean {
  return methods?.some(method =>
    method.name === "project.context" && method.features?.immutableJavaEditorOverlays === true,
  ) ?? false;
}

export function resolveJavaEditorAssistanceCapabilities(methods: Methods) {
  const queries = (methods ?? []).filter(method => method.name === "intelligence.query");
  const opens = (methods ?? []).filter(method => method.name === "project.open");
  const [query] = queries;
  const features = query?.features;
  const available = queries.length === 1 && opens.length === 1 && opens[0].writesWorkspace === false &&
    query.requiresProject === true && query.writesWorkspace === false &&
    ["experimental", "beta-contract", "stable"].includes(query.stability) &&
    supportsBoundedSnapshotQueries(features) && supportsImmutableJavaEditorOverlays(methods);

  return {
    signature: available && features?.javaImmutableEditorOverlaySignatureHelp === true,
    staticCompletion: available && features?.javaImmutableEditorOverlayPublicStaticSourceMemberCompletion === true,
  };
}
