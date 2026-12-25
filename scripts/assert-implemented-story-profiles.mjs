#!/usr/bin/env node

import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import path from "node:path";

import * as cucumberProfiles from "../cucumber.js";
import { evaluateDeclaredStoryRouting, scenarioKey } from "./story-profile-policy.mjs";
import { discoverCucumberSelection } from "./cucumber-selection.mjs";

const repositoryRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const cucumberEntry = path.join(repositoryRoot, "node_modules/@cucumber/cucumber/bin/cucumber.js");
const desktopStatusOnly = process.argv.slice(2).includes("--desktop-status");

function discover(profile) {
  return discoverCucumberSelection({ repositoryRoot, profile, cucumberEntry }).map(
    ({ uri, line, name, tags }) => ({ uri, line, name, tags: new Set(tags) }),
  );
}

function assertWorldParameters(profileName, expected, failures) {
  const actual = cucumberProfiles[profileName]?.worldParameters;
  if (!isDeepStrictEqual(actual, expected)) {
    failures.push(
      `${profileName} world parameters must be ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
    );
  }
}

function compareProfileSelection(profileName, actual, expected, failures) {
  const actualKeys = new Set(actual.map(scenarioKey));
  const expectedKeys = new Set(expected.map(scenarioKey));

  for (const key of expectedKeys) {
    if (!actualKeys.has(key)) failures.push(`${profileName} does not select ${key}`);
  }
  for (const key of actualKeys) {
    if (!expectedKeys.has(key)) failures.push(`${profileName} unexpectedly selects ${key}`);
  }
}

function printScenarios(heading, scenarios) {
  console.error(heading);
  for (const scenario of scenarios) console.error(`- ${scenarioKey(scenario)}`);
}

try {
  const declared = discover("declaredDiscovery");
  const validated = discover("implementedDiscovery");
  const web = discover("implementedWeb");
  const validatedDesktop = discover("implementedDesktop");
  const desktopTauriHarness = discover("implementedDesktopTauriHarness");
  const desktopTauriWebdriver = discover("implementedDesktopTauriWebdriver");
  const idePackagingTauriHarness = discover("idePackagingTauriHarness");
  const javaImportNativeGui = discover("refactorKitJavaImportNativeGui");
  const javaImportLegacyNativeGui = discover("refactorKitLegacyJavaImportNativeGui");
  const javaImportCommentNativeGui = discover("refactorKitCommentJavaImportNativeGui");
  const javaSourceFileCreationNativeGui = discover("javaSourceFileCreationNativeGui");
  const desktopFileOpenAppImageNativeGui = discover("desktopFileOpenAppImageNativeGui");
  const workspaceSwitcherAppImageNativeGui = discover("workspaceSwitcherAppImageNativeGui");
  const httpClientWorkbenchAppImageNativeGui = discover("httpClientWorkbenchAppImageNativeGui");
  const desktopLayoutNativeGui = discover("desktopLayoutNativeGui");
  const piWorkspaceAgentNativeGui = discover("piWorkspaceAgentNativeGui");
  const piRealAgentAppImageNativeGui = discover("piRealAgentAppImageNativeGui");
  const piSyntheticLieAppImageNativeGui = discover("piSyntheticLieAppImageNativeGui");
  const piInferenceLieAppImageNativeGui = discover("piInferenceLieAppImageNativeGui");
  const workspaceLocalModelTerminalAppImageNativeGui = discover("workspaceLocalModelTerminalAppImageNativeGui");
  const workspaceLocalModelPresetsAppImageNativeGui = discover("workspaceLocalModelPresetsAppImageNativeGui");
  const desktopAppearanceAppImageNativeGui = discover("desktopAppearanceAppImageNativeGui");
  const desktopPanelLayoutPreferencesAppImageNativeGui = discover("desktopPanelLayoutPreferencesAppImageNativeGui");
  const desktopWorkbenchKeymapAppImageNativeGui = discover("desktopWorkbenchKeymapAppImageNativeGui");
  const javaSavedFileRefactoringAppImageNativeGui = discover("javaSavedFileRefactoringAppImageNativeGui");
  const javaCleanupGroupSelectionAppImageNativeGui = discover("javaCleanupGroupSelectionAppImageNativeGui");
  const javaOrderedCleanupAppImageNativeGui = discover("javaOrderedCleanupAppImageNativeGui");
  const javaOrderedCleanupProjectStyleAppImageNativeGui = discover("javaOrderedCleanupProjectStyleAppImageNativeGui");
  const javaStaticMemberCompletionAppImageNativeGui = discover("javaStaticMemberCompletionAppImageNativeGui");
  const javaGradleStaticMemberCompletionAppImageNativeGui = discover("javaGradleStaticMemberCompletionAppImageNativeGui");
  const javaEditorAssistanceSwitchingAppImageNativeGui = discover("javaEditorAssistanceSwitchingAppImageNativeGui");
  const xcom2MachineSettingsMissingSteamNativeGui = discover(
    "xcom2MachineSettingsMissingSteamNativeGui",
  );
  const xcom2ModuleActivationNativeGui = discover("xcom2ModuleActivationNativeGui");
  const xcom2ModuleConfigurationActivationNativeGui = discover(
    "xcom2ModuleConfigurationActivationNativeGui",
  );
  const xcom2ModuleConfigurationDiagnosticsNativeGui = discover(
    "xcom2ModuleConfigurationDiagnosticsNativeGui",
  );
  const routing = evaluateDeclaredStoryRouting(declared);
  const expectedValidated = declared.filter(({ tags }) => tags.has("@implemented-and-validated"));
  const failures = [...routing.failures];
  const unselected = { target: { name: "unselected", driver: "unselected" } };
  const webPlaywright = { target: { name: "web", driver: "playwright" } };
  const desktopTauri = { target: { name: "desktop", driver: "tauri" } };
  const desktopTauriHarnessEvidence = {
    ...desktopTauri,
    evidence: {
      kind: "tauri-harness",
      nativeGui: false,
      e2e: false,
      packagedApplication: false,
    },
  };
  const desktopTauriWebdriverEvidence = {
    target: { name: "desktop", driver: "tauri-webdriver" },
    evidence: {
      kind: "tauri-webdriver",
      nativeGui: true,
      e2e: true,
      packagedApplication: false,
      artifactKind: "release-no-bundle",
    },
  };

  const desktopTauriAppImageWebdriverEvidence = {
    target: { name: "desktop", driver: "tauri-webdriver" },
    evidence: {
      kind: "tauri-webdriver",
      nativeGui: true,
      e2e: true,
      packagedApplication: true,
      artifactKind: "appimage",
    },
  };

  const idePackagingTauriHarnessEvidence = {
    target: { name: "desktop", driver: "tauri" },
    evidence: {
      kind: "tauri-harness",
      nativeGui: true,
      e2e: true,
      packagedApplication: true,
    },
  };

  assertWorldParameters("default", unselected, failures);
  assertWorldParameters("declaredDiscovery", unselected, failures);
  assertWorldParameters("implementedDiscovery", unselected, failures);
  assertWorldParameters("implementedWeb", webPlaywright, failures);
  assertWorldParameters("implementedDesktop", desktopTauri, failures);
  assertWorldParameters("implementedDesktopTauriHarness", desktopTauriHarnessEvidence, failures);
  assertWorldParameters(
    "implementedDesktopTauriWebdriver",
    desktopTauriWebdriverEvidence,
    failures,
  );
  assertWorldParameters("idePackagingTauriHarness", idePackagingTauriHarnessEvidence, failures);
  assertWorldParameters("desktopTauriWebdriver", desktopTauriWebdriverEvidence, failures);
  assertWorldParameters("desktopFileOpenNativeGui", desktopTauriWebdriverEvidence, failures);
  assertWorldParameters("desktopFileOpenAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("workspaceSwitcherAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("httpClientWorkbenchAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("javaSourceFileCreationNativeGui", desktopTauriWebdriverEvidence, failures);
  assertWorldParameters("refactorKitJavaImportNativeGui", desktopTauriWebdriverEvidence, failures);
  assertWorldParameters("refactorKitLegacyJavaImportNativeGui", desktopTauriWebdriverEvidence, failures);
  assertWorldParameters("refactorKitCommentJavaImportNativeGui", desktopTauriWebdriverEvidence, failures);
  assertWorldParameters("desktopLayoutNativeGui", desktopTauriWebdriverEvidence, failures);
  assertWorldParameters("piWorkspaceAgentNativeGui", desktopTauriWebdriverEvidence, failures);
  assertWorldParameters("piRealAgentAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("piSyntheticLieAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("piInferenceLieAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("workspaceLocalModelTerminalAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("workspaceLocalModelPresetsAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("desktopAppearanceAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("desktopPanelLayoutPreferencesAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("desktopWorkbenchKeymapAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("javaSavedFileRefactoringAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("javaCleanupGroupSelectionAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("javaOrderedCleanupAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("javaOrderedCleanupProjectStyleAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("javaStaticMemberCompletionAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("javaGradleStaticMemberCompletionAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters("javaEditorAssistanceSwitchingAppImageNativeGui", desktopTauriAppImageWebdriverEvidence, failures);
  assertWorldParameters(
    "xcom2MachineSettingsMissingSteamNativeGui",
    desktopTauriWebdriverEvidence,
    failures,
  );
  assertWorldParameters("xcom2ModuleActivationNativeGui", desktopTauriWebdriverEvidence, failures);
  assertWorldParameters(
    "xcom2ModuleConfigurationActivationNativeGui",
    desktopTauriWebdriverEvidence,
    failures,
  );
  assertWorldParameters(
    "xcom2ModuleConfigurationDiagnosticsNativeGui",
    desktopTauriWebdriverEvidence,
    failures,
  );
  assertWorldParameters("desktop", desktopTauri, failures);

  compareProfileSelection("implementedDiscovery", validated, expectedValidated, failures);
  compareProfileSelection("implementedWeb", web, routing.expectedWeb, failures);
  compareProfileSelection(
    "implementedDesktop",
    validatedDesktop,
    [
      ...routing.expectedDesktopTauriWebdriver,
      ...routing.expectedIdePackagingTauriHarness,
      ...routing.unsupportedValidatedDesktop,
    ],
    failures,
  );
  compareProfileSelection(
    "implementedDesktopTauriHarness",
    desktopTauriHarness,
    routing.expectedDesktopTauriHarness,
    failures,
  );
  compareProfileSelection(
    "implementedDesktopTauriWebdriver",
    desktopTauriWebdriver,
    routing.expectedDesktopTauriWebdriver,
    failures,
  );
  compareProfileSelection(
    "idePackagingTauriHarness",
    idePackagingTauriHarness,
    routing.expectedIdePackagingTauriHarness,
    failures,
  );
  compareProfileSelection(
    "refactorKitJavaImportNativeGui",
    javaImportNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-REFACTORKIT-JAVA-IMPORT-002") && !tags.has("@native-import-real-legacy") && !tags.has("@native-import-real-comments")),
    failures,
  );
  compareProfileSelection(
    "refactorKitLegacyJavaImportNativeGui",
    javaImportLegacyNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-REFACTORKIT-JAVA-IMPORT-002") && tags.has("@native-import-real-legacy")),
    failures,
  );
  compareProfileSelection(
    "refactorKitCommentJavaImportNativeGui",
    javaImportCommentNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-REFACTORKIT-JAVA-IMPORT-002") && tags.has("@native-import-real-comments")),
    failures,
  );
  compareProfileSelection(
    "javaSourceFileCreationNativeGui",
    javaSourceFileCreationNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-IDE-JAVA-FILE-CREATION-NATIVE-001")),
    failures,
  );
  compareProfileSelection(
    "desktopLayoutNativeGui",
    desktopLayoutNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-LAYOUT-DESKTOP-001")),
    failures,
  );
  compareProfileSelection(
    "piWorkspaceAgentNativeGui",
    piWorkspaceAgentNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-PI-WORKSPACE-AGENT-001") && tags.has("@desktop") &&
      tags.has("@native-gui") && !tags.has("@web") && !tags.has("@native-real-pi")),
    failures,
  );
  compareProfileSelection(
    "piRealAgentAppImageNativeGui",
    piRealAgentAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-PI-WORKSPACE-AGENT-001") && tags.has("@native-real-pi") &&
      !tags.has("@native-synthetic-lie") && !tags.has("@native-inference-lie")),
    failures,
  );
  compareProfileSelection(
    "piSyntheticLieAppImageNativeGui",
    piSyntheticLieAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-PI-WORKSPACE-AGENT-001") && tags.has("@native-synthetic-lie")),
    failures,
  );
  compareProfileSelection(
    "piInferenceLieAppImageNativeGui",
    piInferenceLieAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-PI-WORKSPACE-AGENT-001") && tags.has("@native-inference-lie")),
    failures,
  );
  compareProfileSelection(
    "workspaceLocalModelTerminalAppImageNativeGui",
    workspaceLocalModelTerminalAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-IDE-WORKSPACE-TERMINAL-001") && tags.has("@native-local-model-terminal")),
    failures,
  );
  compareProfileSelection(
    "workspaceLocalModelPresetsAppImageNativeGui",
    workspaceLocalModelPresetsAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-IDE-WORKSPACE-TERMINAL-001") && tags.has("@native-local-model-presets")),
    failures,
  );
  compareProfileSelection(
    "desktopFileOpenAppImageNativeGui",
    desktopFileOpenAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-DESKTOP-FILE-OPEN-001") && tags.has("@implemented-and-validated")),
    failures,
  );
  compareProfileSelection(
    "workspaceSwitcherAppImageNativeGui",
    workspaceSwitcherAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-DESKTOP-FILE-OPEN-001") && tags.has("@native-workspace-switcher")),
    failures,
  );
  compareProfileSelection(
    "httpClientWorkbenchAppImageNativeGui",
    httpClientWorkbenchAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-IDE-HTTP-CLIENT-001") && tags.has("@http-workbench-continuity")),
    failures,
  );
  compareProfileSelection(
    "desktopAppearanceAppImageNativeGui",
    desktopAppearanceAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-IDE-APPEARANCE-001")),
    failures,
  );
  compareProfileSelection(
    "desktopPanelLayoutPreferencesAppImageNativeGui",
    desktopPanelLayoutPreferencesAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-IDE-LAYOUT-PREFERENCES-001")),
    failures,
  );
  compareProfileSelection(
    "desktopWorkbenchKeymapAppImageNativeGui",
    desktopWorkbenchKeymapAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-IDE-WORKBENCH-KEYMAP-001")),
    failures,
  );
  compareProfileSelection(
    "javaStaticMemberCompletionAppImageNativeGui",
    javaStaticMemberCompletionAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-IDE-JAVA-STATIC-COMPLETION-001") && tags.has("@maven")),
    failures,
  );
  compareProfileSelection(
    "javaGradleStaticMemberCompletionAppImageNativeGui",
    javaGradleStaticMemberCompletionAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-IDE-JAVA-STATIC-COMPLETION-001") && tags.has("@gradle")),
    failures,
  );
  compareProfileSelection(
    "javaEditorAssistanceSwitchingAppImageNativeGui",
    javaEditorAssistanceSwitchingAppImageNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-IDE-JAVA-STATIC-COMPLETION-001") && tags.has("@native-java-assistance-switching")),
    failures,
  );
  compareProfileSelection(
    "javaOrderedCleanupProjectStyleAppImageNativeGui",
    javaOrderedCleanupProjectStyleAppImageNativeGui,
    declared.filter(({ tags }) =>
      tags.has("@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001") && tags.has("@native-java-ordered-cleanup-project-style")),
    failures,
  );
  compareProfileSelection(
    "javaOrderedCleanupAppImageNativeGui",
    javaOrderedCleanupAppImageNativeGui,
    declared.filter(({ tags }) =>
      tags.has("@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001") && tags.has("@native-java-ordered-cleanup")),
    failures,
  );
  compareProfileSelection(
    "javaCleanupGroupSelectionAppImageNativeGui",
    javaCleanupGroupSelectionAppImageNativeGui,
    declared.filter(({ tags }) =>
      tags.has("@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001") && tags.has("@native-java-batch-group-selection")),
    failures,
  );
  compareProfileSelection(
    "javaSavedFileRefactoringAppImageNativeGui",
    javaSavedFileRefactoringAppImageNativeGui,
    declared.filter(({ tags }) =>
      tags.has("@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001") && tags.has("@native-java-sdk-formatter-profile")),
    failures,
  );
  compareProfileSelection(
    "xcom2MachineSettingsMissingSteamNativeGui",
    xcom2MachineSettingsMissingSteamNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-XCOM2-MACHINE-SETTINGS-MISSING-STEAM-001")),
    failures,
  );
  compareProfileSelection(
    "xcom2ModuleActivationNativeGui",
    xcom2ModuleActivationNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-XCOM2-MODULE-ACTIVATION-001")),
    failures,
  );
  compareProfileSelection(
    "xcom2ModuleConfigurationActivationNativeGui",
    xcom2ModuleConfigurationActivationNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-XCOM2-MODULE-CONFIGURATION-ACTIVATION-001")),
    failures,
  );
  compareProfileSelection(
    "xcom2ModuleConfigurationDiagnosticsNativeGui",
    xcom2ModuleConfigurationDiagnosticsNativeGui,
    declared.filter(({ tags }) => tags.has("@REQ-XCOM2-MODULE-CONFIGURATION-DIAGNOSTICS-001")),
    failures,
  );

  console.log(
    `Declared Story routes: ${web.length} web/playwright E2E, ${desktopTauriHarness.length} desktop/tauri-harness (not native GUI/E2E), ${desktopTauriWebdriver.length} desktop/tauri-webdriver native GUI E2E, ${idePackagingTauriHarness.length} desktop/tauri-harness AppImage-packaging E2E, ${routing.unsupportedValidatedDesktop.length} unsupported validated desktop, ${failures.length} routing failure(s).`,
  );

  if (failures.length > 0) {
    console.error("Declared Story profile assertions: FAIL");
    for (const failure of failures) console.error(`- ${failure}`);
    if (routing.unsupportedValidatedDesktop.length > 0) {
      printScenarios(
        "Unsupported @implemented-and-validated desktop scenarios:",
        routing.unsupportedValidatedDesktop,
      );
    }
    process.exit(1);
  }

  if (desktopStatusOnly) {
    console.log(
      `Implemented-and-validated desktop Story status: ${desktopTauriWebdriver.length} scenario(s) routed to explicit desktop/tauri-webdriver release-no-bundle native GUI E2E evidence.`,
    );
  } else {
    console.log("Declared Story profile assertions: PASS");
  }
} catch (error) {
  console.error("Declared Story profile assertions: FAIL");
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
