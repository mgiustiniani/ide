const common = {
  paths: ["features/**/*.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
};

const targets = {
  unselected: { target: { name: "unselected", driver: "unselected" } },
  web: { target: { name: "web", driver: "playwright" } },
  desktop: { target: { name: "desktop", driver: "tauri" } },
  desktopTauriHarness: {
    target: { name: "desktop", driver: "tauri" },
    evidence: {
      kind: "tauri-harness",
      nativeGui: false,
      e2e: false,
      packagedApplication: false,
    },
  },
  desktopTauriWebdriver: {
    target: { name: "desktop", driver: "tauri-webdriver" },
    evidence: {
      kind: "tauri-webdriver",
      nativeGui: true,
      e2e: true,
      packagedApplication: false,
      artifactKind: "release-no-bundle",
    },
  },
  desktopTauriAppImageWebdriver: {
    target: { name: "desktop", driver: "tauri-webdriver" },
    evidence: {
      kind: "tauri-webdriver",
      nativeGui: true,
      e2e: true,
      packagedApplication: true,
      artifactKind: "appimage",
    },
  },
  // Focused IDE-packaging profile: the ide-packaging.ts driver genuinely
  // launches the real release AppImage, detects the native x11 window, closes
  // it, and scans for zero survivors, so this desktop/tauri harness route is
  // native-capable, E2E, and validates the packaged application. Mirrors the
  // nativeGui/e2e/packagedApplication flag pattern of the desktop/tauri-
  // webdriver native profiles while keeping the AppImage-harness driver.
  idePackagingTauriHarness: {
    target: { name: "desktop", driver: "tauri" },
    evidence: {
      kind: "tauri-harness",
      nativeGui: true,
      e2e: true,
      packagedApplication: true,
    },
  },
};

const defaultProfile = {
  ...common,
  worldParameters: targets.unselected,
};

const declaredDiscovery = {
  ...common,
  dryRun: true,
  worldParameters: targets.unselected,
};

const implementedDiscovery = {
  ...common,
  dryRun: true,
  tags: "@implemented-and-validated",
  worldParameters: targets.unselected,
};

const implementedWeb = {
  ...common,
  tags: "@implemented-and-validated and @web and not @desktop",
  worldParameters: targets.web,
};

const implementedDesktop = {
  ...common,
  tags: "@implemented-and-validated and @desktop and not @web",
  worldParameters: targets.desktop,
};

const implementedDesktopTauriHarness = {
  ...common,
  tags: "@implemented-not-e2e-validated and @desktop and not @web",
  worldParameters: targets.desktopTauriHarness,
};

const implementedDesktopTauriWebdriver = {
  ...common,
  tags: "@implemented-and-validated and @desktop and @native-gui and not @web and not @packaging",
  worldParameters: targets.desktopTauriWebdriver,
};

const desktopTauriWebdriver = {
  ...common,
  tags: "@implemented-and-validated and @desktop and @native-gui and not @web and not @packaging",
  worldParameters: targets.desktopTauriWebdriver,
};

const desktopFileOpenNativeGui = {
  ...common,
  tags: "@REQ-DESKTOP-FILE-OPEN-001 and @implemented-and-validated and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const desktopFileOpenAppImageNativeGui = {
  ...desktopFileOpenNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const workspaceSwitcherAppImageNativeGui = {
  ...desktopFileOpenAppImageNativeGui,
  tags: "@REQ-DESKTOP-FILE-OPEN-001 and @native-workspace-switcher and @desktop and @native-gui",
};

const workspaceFolderOpenAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-WORKSPACE-FOLDER-OPEN-001 and @desktop and @native-gui",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const workspaceCloneAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-WORKSPACE-CLONE-001 and @desktop and @native-gui",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const xcom2UnrealScriptEditorNativeGui = {
  ...common,
  tags: "@REQ-XCOM2-UNREALSCRIPT-EDITOR-001 and @desktop and @native-gui",
  worldParameters: targets.desktopTauriWebdriver,
};

const xcom2UnrealScriptEditorAppImageNativeGui = {
  ...xcom2UnrealScriptEditorNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const editorPathIdentityAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-EDITOR-PATH-IDENTITY-001 and @desktop and @native-gui",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaSourceFileCreationNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-FILE-CREATION-NATIVE-001 and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaLargePackageAppImageNativeGui = {
  ...javaSourceFileCreationNativeGui,
  tags: `${javaSourceFileCreationNativeGui.tags} and @native-java-large-package`,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const desktopStartupResponsivenessNativeGui = {
  ...common,
  tags: "@REQ-IDE-STARTUP-RESPONSIVENESS-NATIVE-001 and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const editorCloseGuardsNativeGui = {
  ...common,
  tags: "@REQ-IDE-EDITOR-CLOSE-GUARDS-001 and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaExecutionNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-jdk and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaFlightRecorderNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-jfr and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaFlightRecorderAppImageNativeGui = {
  ...javaFlightRecorderNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaBuildToolsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-build-tools and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaFailsafeReactorNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-failsafe-reactor and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaFailsafeReactorAppImageNativeGui = {
  ...javaFailsafeReactorNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const workspaceTerminalNativeGui = {
  ...common,
  tags: "@REQ-IDE-WORKSPACE-TERMINAL-001 and @desktop and @native-gui and not @native-codex-terminal and not @native-terminal-launch-recovery and not @native-agent-workbench and not @native-agent-conversation-history and not @native-agent-conversation-follow-up and not @native-agent-conversation-start and not @native-multiple-harnesses and not @native-local-model-terminal and not @native-local-model-presets and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const workspaceTerminalAppImageNativeGui = {
  ...workspaceTerminalNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const workspaceTerminalRecoveryAppImageNativeGui = {
  ...workspaceTerminalAppImageNativeGui,
  tags: "@REQ-IDE-WORKSPACE-TERMINAL-001 and @native-terminal-launch-recovery and @desktop and @native-gui and not @web",
};
const workspaceAgentWorkbenchAppImageNativeGui = {
  ...workspaceTerminalAppImageNativeGui,
  tags: "@REQ-IDE-WORKSPACE-TERMINAL-001 and @native-agent-workbench and @desktop and @native-gui and not @web",
};
const workspaceAgentConversationHistoryAppImageNativeGui = {
  ...workspaceAgentWorkbenchAppImageNativeGui,
  tags: "@REQ-IDE-WORKSPACE-TERMINAL-001 and @native-agent-conversation-history and @desktop and @native-gui and not @web",
};
const workspaceAgentConversationFollowUpAppImageNativeGui = {
  ...workspaceAgentWorkbenchAppImageNativeGui,
  tags: "@REQ-IDE-WORKSPACE-TERMINAL-001 and @native-agent-conversation-follow-up and @desktop and @native-gui and not @web",
};
const workspaceAgentConversationStartAppImageNativeGui = {
  ...workspaceAgentWorkbenchAppImageNativeGui,
  tags: "@REQ-IDE-WORKSPACE-TERMINAL-001 and @native-agent-conversation-start and @desktop and @native-gui and not @web",
};
const workspaceMultipleHarnessesAppImageNativeGui = {
  ...workspaceAgentWorkbenchAppImageNativeGui,
  tags: "@REQ-IDE-WORKSPACE-TERMINAL-001 and @native-multiple-harnesses and @desktop and @native-gui and not @web",
};
const workspaceLocalModelTerminalAppImageNativeGui = {
  ...workspaceTerminalAppImageNativeGui,
  tags: "@REQ-IDE-WORKSPACE-TERMINAL-001 and @native-local-model-terminal",
};
const workspaceLocalModelPresetsAppImageNativeGui = {
  ...workspaceLocalModelTerminalAppImageNativeGui,
  tags: "@REQ-IDE-WORKSPACE-TERMINAL-001 and @native-local-model-presets",
};
const desktopAppearanceAppImageNativeGui = {
  ...workspaceTerminalAppImageNativeGui,
  tags: "@REQ-IDE-APPEARANCE-001 and @desktop and @native-gui",
};
const desktopPanelLayoutPreferencesAppImageNativeGui = {
  ...workspaceTerminalAppImageNativeGui,
  tags: "@REQ-IDE-LAYOUT-PREFERENCES-001 and @desktop and @native-gui",
};
const desktopWorkbenchKeymapAppImageNativeGui = {
  ...workspaceTerminalAppImageNativeGui,
  tags: "@REQ-IDE-WORKBENCH-KEYMAP-001 and @desktop and @native-gui",
};
const workspaceCodexTerminalAppImageNativeGui = {
  ...workspaceTerminalNativeGui,
  tags: "@REQ-IDE-WORKSPACE-TERMINAL-001 and @native-codex-terminal and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaDebuggerNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-debugger and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaDebuggerAppImageNativeGui = {
  ...javaDebuggerNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};
const javaJdiDebuggerNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-jdi-debugger and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaJdiDebuggerAppImageNativeGui = {
  ...javaJdiDebuggerNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};
const javaJdiRunToCursorNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-run-to-cursor and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaClassChangeReviewNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-class-change-review and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaDropFrameNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-drop-frame and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaRestartExecutionNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-restart-session and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaExecutionCommandsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-execution-commands and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaTestJvmNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-test-jvm-options and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaCoverageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-coverage and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaCoverageAppImageNativeGui = {
  ...javaCoverageNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaConditionalDebuggerNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-conditional-debugger and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaConditionalDebuggerAppImageNativeGui = {
  ...javaConditionalDebuggerNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaExceptionBreakpointsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-exception-breakpoints and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaAttachDebuggerNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-jdi-attach and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaFileOperationsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-FILE-OPERATIONS-NATIVE-001 and @native-java-file-operations and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaTestDiscoveryNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-test-discovery and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaTestNgDiscoveryNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-testng-discovery and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaJupiterTestExecutionNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-junit5-test-execution and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaTestNgTestExecutionNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-testng-test-execution and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaApplicationInputNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-application-input and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaWorkingDirectoryNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-working-directory and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const java8MavenRunNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java8-maven-run and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java8MavenRunAppImageNativeGui = {
  ...java8MavenRunNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};

const javaCompilerAndSourceCreationAppImageNativeGui = {
  ...common,
  tags: "(@REQ-IDE-JAVA-FILE-CREATION-NATIVE-001 or (@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and (@native-java-jdk or @native-java-build-tools or @native-java-application-input)) or (@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and (@native-java-project-execution or @native-java-gradle-project-execution))) and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};

const javaPlainJdkTestNgNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-EXECUTION-NATIVE-001 and @native-java-plain-jdk-testng and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaPlainJdkTestNgAppImageNativeGui = {
  ...javaPlainJdkTestNgNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};

const editorRecoveryNativeGui = {
  ...common,
  tags: "@REQ-IDE-EDITOR-RECOVERY-001 and @native-recovery-restart and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const editorExternalChangesNativeGui = {
  ...common,
  tags: "@REQ-IDE-EDITOR-EXTERNAL-CHANGES-001 and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const editorDiskComparisonNativeGui = {
  ...common,
  tags: "@REQ-IDE-EDITOR-DISK-COMPARISON-001 and not @native-editor-disk-format-race and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const editorBufferReviewAppImageNativeGui = {
  ...common,
  tags: `(${editorDiskComparisonNativeGui.tags}) or (${editorRecoveryNativeGui.tags})`,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const editorAppImageReplacementNativeGui = {
  ...common,
  tags: "@REQ-IDE-EDITOR-RECOVERY-001 and @native-appimage-replacement and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const editorDiskComparisonFormatRaceNativeGui = {
  ...common,
  tags: "@REQ-IDE-EDITOR-DISK-COMPARISON-001 and @native-editor-disk-format-race and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const editorDiskComparisonFormatRaceAppImageNativeGui = {
  ...editorDiskComparisonFormatRaceNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const editorRecoveryHistoryNativeGui = {
  ...common,
  tags: "@REQ-IDE-EDITOR-RECOVERY-001 and @native-recovery-history and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const editorStorageFullNativeGui = {
  ...common,
  tags: "@native-editor-storage-full and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const editorRecoveryCapacityCorruptionNativeGui = {
  ...common,
  tags: "@REQ-IDE-EDITOR-RECOVERY-001 and @native-recovery-capacity-corruption and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const editorRecoveryFailuresNativeGui = {
  ...common,
  tags: "@REQ-IDE-EDITOR-RECOVERY-001 and @native-recovery-failures and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const refactorKitJavaImportNativeGui = {
  ...common,
  tags: "@REQ-REFACTORKIT-JAVA-IMPORT-002 and @desktop and @native-gui and not @web and not @native-import-real-legacy and not @native-import-real-comments",
  worldParameters: targets.desktopTauriWebdriver,
};

const refactorKitLegacyJavaImportNativeGui = {
  ...common,
  tags: "@REQ-REFACTORKIT-JAVA-IMPORT-002 and @native-import-real-legacy and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const refactorKitCommentJavaImportNativeGui = {
  ...common,
  tags: "@REQ-REFACTORKIT-JAVA-IMPORT-002 and @native-import-real-comments and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaCursorNavigationNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-CURSOR-NAVIGATION-NATIVE-001 and not @native-java-closed-overlay-navigation and not @native-java-overlay-definition-cancellation and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaCursorNavigationAppImageNativeGui = {
  ...javaCursorNavigationNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaSavedSymbolsAppImageNativeGui = {
  ...javaCursorNavigationAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-SAVED-SYMBOLS-001 and @desktop and @native-gui and not (@native-java-gradle-saved-symbols or @web)",
};
const javaGradleSavedSymbolsAppImageNativeGui = {
  ...javaCursorNavigationAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-SAVED-SYMBOLS-001 and @native-java-gradle-saved-symbols and @desktop and @native-gui and not @web",
};
const javaClosedOverlayNavigationAppImageNativeGui = {
  ...javaCursorNavigationAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-CURSOR-NAVIGATION-NATIVE-001 and @native-java-closed-overlay-navigation and @desktop and @native-gui and not @web",
};
const javaOverlayDefinitionCancellationAppImageNativeGui = {
  ...javaCursorNavigationAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-CURSOR-NAVIGATION-NATIVE-001 and @native-java-overlay-definition-cancellation and @desktop and @native-gui and not @web",
};
const javaLanguageResponsivenessNativeGui = {
  ...common,
  tags: "@native-java-language-responsiveness and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaLanguageResponsivenessAppImageNativeGui = {
  ...javaLanguageResponsivenessNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaCodeActionsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-CODE-ACTIONS-NATIVE-001 and @desktop and @native-gui and not @web and not @native-java-organize-imports and not @native-java-semantic-local-rename and not @native-java-semantic-parameter-rename and not @native-java-semantic-cross-file-rename and not @native-java-semantic-nested-type-rename and not @native-java-semantic-record-component-rename and not @native-java-semantic-multi-document-code-action and not @native-java-surround-try-catch and not @native-java-language-responsiveness and not @native-java-javadoc",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaJavadocNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-CODE-ACTIONS-NATIVE-001 and @native-java-javadoc and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaOnTypeFormattingNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-CODE-ACTIONS-NATIVE-001 and @native-java-typing-formatting and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaOrganizeImportsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-CODE-ACTIONS-NATIVE-001 and @native-java-organize-imports and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaFormatterProfileNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-CODE-ACTIONS-NATIVE-001 and @native-java-formatter-profile and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaLocalRenameNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-CODE-ACTIONS-NATIVE-001 and @native-java-semantic-local-rename and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaParameterRenameNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-CODE-ACTIONS-NATIVE-001 and @native-java-semantic-parameter-rename and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaCrossFileRenameNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-CODE-ACTIONS-NATIVE-001 and @native-java-semantic-cross-file-rename and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaSemanticTypeRenameNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-CODE-ACTIONS-NATIVE-001 and (@native-java-semantic-nested-type-rename or @native-java-semantic-record-component-rename) and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaMultiDocumentCodeActionNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-CODE-ACTIONS-NATIVE-001 and @native-java-semantic-multi-document-code-action and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaTryCatchCodeActionNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-CODE-ACTIONS-NATIVE-001 and @native-java-surround-try-catch and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaLibraryNavigationNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-LIBRARY-NAVIGATION-NATIVE-001 and @desktop and @native-gui and not @web and not @native-java-platform-source and not @native-java-platform-unavailable and not @native-java-modulepath-library",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaModularLibraryNavigationNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-LIBRARY-NAVIGATION-NATIVE-001 and @native-java-modulepath-library and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaPlatformSourceNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-LIBRARY-NAVIGATION-NATIVE-001 and (@native-java-platform-source or @native-java-platform-unavailable) and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaCompactSourceNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-compact-source and not @native-java-compact-source-gradle and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaGradleCompactSourceNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-compact-source-gradle and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaNamedModuleSourceCreationNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-modular-source-creation and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaReferenceBackendNativeGui = {
 ...common,
 tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-reference-backend and @desktop and @native-gui and not @web",
 worldParameters: targets.desktopTauriWebdriver,
};
const javaReferenceBackendAppImageNativeGui = {
  ...javaReferenceBackendNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaProjectContextNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-project-context-inspection and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaDependencyCyclesAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-dependency-cycles and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaDependencyCycleCancellationAppImageNativeGui = {
  ...javaDependencyCyclesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-dependency-cycle-cancel and @desktop and @native-gui and not @web",
};
const javaModuleRelationshipsAppImageNativeGui = {
  ...javaDependencyCyclesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-module-relationships and @desktop and @native-gui and not @web",
};
const javaGradleProjectModelNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-gradle-project-model and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaGradleJpmsV5NativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-gradle-jpms-v5 and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaMavenJpmsV5NativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-maven-jpms-v5 and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaGradlePreviewNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-gradle-preview and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaMavenModuleRenameNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-maven-module-rename and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaMavenModuleCreateNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-maven-module-create and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaGradleModuleCreateNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-gradle-module-create and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaModuleCreationAppImageNativeGui = {
  ...common,
  tags: [javaMavenModuleCreateNativeGui, javaGradleModuleCreateNativeGui]
    .map(({ tags }) => `(${tags})`).join(" or "),
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaProjectTestTemplatesNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-test-templates and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectTestTemplatesGradleNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-test-templates-gradle and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectScaffoldNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-project-scaffold and not @native-java-spring-boot-starter and not @native-java-spring-boot-gradle-starter and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const kotlinJvmScaffoldNativeGui = {
  ...javaProjectScaffoldNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-jvm-scaffold and @desktop and @native-gui and not @web",
};
const kotlinJvmScaffoldRunNativeGui = {
  ...kotlinJvmScaffoldNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-jvm-scaffold-run and @desktop and @native-gui and not @web",
};
const kotlinJvmScaffoldRunAppImageNativeGui = {
  ...kotlinJvmScaffoldRunNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaSpringBootStarterAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-spring-boot-starter and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaSpringBootGradleStarterAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-spring-boot-gradle-starter and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const java26ScaffoldNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java26-scaffold and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java26ScaffoldAppImageNativeGui = {
  ...java26ScaffoldNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const java26ScaffoldBuildNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java26-scaffold-build and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java26ScaffoldWrapperBuildAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java26-scaffold-wrapper-build and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const java27ScaffoldWrapperBuildAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java27-scaffold-wrapper-build and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaUnsupportedReleaseContextNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-unsupported-release-context and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java26ProjectContextNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java26-supported-context and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java26ProjectContextAppImageNativeGui = {
  ...java26ProjectContextNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const java26MavenContextNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java26-maven-context and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java26GradleContextNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java26-gradle-context and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java27ProjectContextNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java27-supported-context and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java27ProjectContextAppImageNativeGui = {
  ...java27ProjectContextNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const java27GradleContextNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java27-gradle-context and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java27MavenContextNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java27-maven-context and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java27PreviewSourceOwnershipNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java27-preview-source-ownership and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java27V7OwnerOnlySourceOwnershipNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java27-v7-owner-only-source-ownership and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java27V7JdtlsDefinitionNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java27-v7-jdtls-definition and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectTextSearchNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-text-search and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const typeScriptSymbolNavigationNativeGui = {
  ...common,
  tags: "(@REQ-REFACTORKIT-TS-001 or @REQ-REFACTORKIT-TS-002 or @REQ-REFACTORKIT-TS-003) and @native-ts-symbols and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const typeScriptSymbolNavigationAppImageNativeGui = {
  ...typeScriptSymbolNavigationNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const cSymbolNavigationNativeGui = {
  ...common,
  tags: "@REQ-IDE-C-SYMBOL-NAVIGATION-001 and @native-c-symbols and @desktop and @native-gui and not (@native-c-independent-method-catalog or @native-c-cursor or @native-c-cursor-refusal or @native-c-cursor-parallel or @native-mixed-c-typescript or @web)",
  worldParameters: targets.desktopTauriWebdriver,
};
const cSymbolNavigationAppImageNativeGui = {
  ...cSymbolNavigationNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const cIndependentMethodCatalogAppImageNativeGui = {
  ...cSymbolNavigationAppImageNativeGui,
  tags: "@REQ-IDE-C-SYMBOL-NAVIGATION-001 and @native-c-independent-method-catalog and @desktop and @native-gui and not @web",
};
const cCursorNavigationAppImageNativeGui = {
  ...cSymbolNavigationAppImageNativeGui,
  tags: "@REQ-IDE-C-SYMBOL-NAVIGATION-001 and @native-c-cursor and @desktop and @native-gui and not @web",
};
const cCursorFeedbackAppImageNativeGui = {
  ...cSymbolNavigationAppImageNativeGui,
  tags: "@REQ-IDE-C-SYMBOL-NAVIGATION-001 and @native-c-cursor-refusal and @desktop and @native-gui and not @web",
};
const cParallelReferenceFamilyAppImageNativeGui = {
  ...cSymbolNavigationAppImageNativeGui,
  tags: "@REQ-IDE-C-SYMBOL-NAVIGATION-001 and @native-c-cursor-parallel and @desktop and @native-gui and not @web",
};
const mixedCTypeScriptNavigationAppImageNativeGui = {
  ...cSymbolNavigationAppImageNativeGui,
  tags: "@REQ-IDE-C-SYMBOL-NAVIGATION-001 and @native-mixed-c-typescript and @desktop and @native-gui and not @web",
};
const cLegacyRenameAppImageNativeGui = {
  ...cSymbolNavigationAppImageNativeGui,
  tags: "@REQ-IDE-C-MANAGED-RENAME-001 and @native-c-rename-legacy and @desktop and @native-gui and not @web",
};
const cManagedRenameAppImageNativeGui = {
  ...cSymbolNavigationAppImageNativeGui,
  tags: "@REQ-IDE-C-MANAGED-RENAME-001 and @native-c-rename-authorized and @desktop and @native-gui and not @web",
};

const javaEntryPointsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-entry-points and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaDeclaredProjectNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-declared-project and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaEditorDiagnosticsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-editor-diagnostics and not @native-java-editor-gradle-diagnostics and not @native-java-editor-multi-module-diagnostics and not @native-java-editor-test-source-diagnostics and not @native-java-editor-metadata-only-diagnostics and not @native-java-editor-external-source-diagnostics and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaEditorDiagnosticsAppImageNativeGui = {
  ...javaEditorDiagnosticsNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const java26EditorDiagnosticsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-editor-sdk26-diagnostics and not @native-java-editor-sdk26-test-diagnostics and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java26TestSourceEditorDiagnosticsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-editor-sdk26-test-diagnostics and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java26EditorDiagnosticsAppImageNativeGui = {
  ...common,
  tags: `(${java26EditorDiagnosticsNativeGui.tags}) or (${java26TestSourceEditorDiagnosticsNativeGui.tags})`,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaExternalSourceEditorDiagnosticsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-editor-external-source-diagnostics and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaMetadataOnlyEditorDiagnosticsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-editor-metadata-only-diagnostics and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaTestSourceEditorDiagnosticsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-editor-test-source-diagnostics and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaMultiModuleEditorDiagnosticsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-editor-multi-module-diagnostics and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaGradleEditorDiagnosticsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-editor-gradle-diagnostics and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaDeclaredProjectTestsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-declared-project-tests and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaProjectExecutionNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-project-execution and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaGradleDiagnosticsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-gradle-diagnostics and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaGradleDiagnosticsAppImageNativeGui = {
  ...javaGradleDiagnosticsNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaMavenPreparationAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-maven-preparation and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaProjectWorkingDirectoryNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-project-working-directory and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectWorkingDirectoryAppImageNativeGui = {
  ...javaProjectWorkingDirectoryNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaProjectWrapperNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-project-wrapper and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectCustomOutputNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-project-custom-output and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectDebuggerNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-project-debugger and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectDebuggerAppImageNativeGui = {
  ...javaProjectDebuggerNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};
const javaGradleProjectExecutionNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-gradle-project-execution and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectExecutionAndDebuggerAppImageNativeGui = {
  ...common,
  tags: [
    javaProjectExecutionNativeGui,
    javaGradleProjectExecutionNativeGui,
    javaProjectDebuggerNativeGui,
  ].map(({ tags }) => `(${tags})`).join(" or "),
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaGradleMixedJvmNativeGui = {
  ...javaGradleProjectExecutionNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-gradle-mixed-jvm and @desktop and @native-gui and not @web",
};
const javaGradleKotlinDefinitionNativeGui = {
  ...javaGradleMixedJvmNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-gradle-kotlin-definition and @desktop and @native-gui and not @web",
};
const javaGradleKotlinDefinitionAppImageNativeGui = {
  ...javaGradleKotlinDefinitionNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};
const kotlinGradleReadsAppImageNativeGui = {
  ...javaGradleKotlinDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-gradle-reads and @desktop and @native-gui and not @web",
};
const kotlinMavenReadsAppImageNativeGui = {
  ...kotlinGradleReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-maven-reads and @desktop and @native-gui and not @web",
};
const kotlinDependencySourceAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-dependency-source and @desktop and @native-gui and not @web",
};
const kotlinAttachedExpressionTypeDefinitionAppImageNativeGui = {
  ...kotlinDependencySourceAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-attached-expression-type-definition and @desktop and @native-gui and not @web",
};
const kotlinPlatformExpressionTypeDefinitionAppImageNativeGui = {
  ...kotlinAttachedExpressionTypeDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-platform-expression-type-definition and @desktop and @native-gui and not @web",
};
const refactorKitRuntimeSelectionAppImageNativeGui = {
  ...kotlinPlatformExpressionTypeDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-refactorkit-runtime-selection and @desktop and @native-gui and not @web",
};
const kotlinDependencySourceCancellationAppImageNativeGui = {
  ...kotlinDependencySourceAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-dependency-source-cancellation and @desktop and @native-gui and not @web",
};
const kotlinDependencyPropertyAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-dependency-property and @desktop and @native-gui and not @web",
};
const kotlinDependencySuspendAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-dependency-suspend and @desktop and @native-gui and not @web",
};
const kotlinDependencyGenericReceiverAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-dependency-generic-receiver and @desktop and @native-gui and not @web",
};
const kotlinTypedHoverAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-typed-hover and @desktop and @native-gui and not @web",
};
const kotlinValueHoverAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-value-hover and @desktop and @native-gui and not @web",
};
const kotlinReceiverCompletionAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-receiver-completion and @desktop and @native-gui and not @web",
};
const kotlinArgumentNameCompletionAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-argument-name-completion and @desktop and @native-gui and not @web",
};
const kotlinConstructorInferenceCompletionAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-constructor-inference-completion and @desktop and @native-gui and not @web",
};
const kotlinDependencyArgumentCompletionAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-dependency-argument-completion and @desktop and @native-gui and not @web",
};
const kotlinLexicalCompletionAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-lexical-completion and @desktop and @native-gui and not @web",
};
const kotlinArithmeticCompletionAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-arithmetic-completion and @desktop and @native-gui and not @web",
};
const kotlinTypedArithmeticCompletionAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-typed-arithmetic-completion and @desktop and @native-gui and not @web",
};
const kotlinAliasCompletionAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-alias-completion and @desktop and @native-gui and not @web",
};
const kotlinObjectAliasNavigationAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-object-alias-navigation and @desktop and @native-gui and not @web",
};
const kotlinSavedObjectAliasNavigationAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-saved-object-alias-navigation and @desktop and @native-gui and not @web",
};
const kotlinWorkspaceGenericSignatureAppImageNativeGui = {
  ...kotlinMavenReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-workspace-generic-signature and @desktop and @native-gui and not @web",
};
const kotlinBinarySignatureAppImageNativeGui = {
  ...kotlinGradleReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-binary-signature and @desktop and @native-gui and not @web",
};
const kotlinLexicalRenameAppImageNativeGui = {
  ...kotlinGradleReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-lexical-rename and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmRenameAppImageNativeGui = {
  ...kotlinLexicalRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-rename and not @native-kotlin-public-jvm-rename-reciprocal and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmMemberFunctionRenameAppImageNativeGui = {
  ...kotlinPublicJvmRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-member-function-rename and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmExtensionFunctionRenameAppImageNativeGui = {
  ...kotlinPublicJvmRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-extension-function-rename and @desktop and @native-gui and not @web",
};
const kotlinTypeAliasDefinitionAppImageNativeGui = {
  ...kotlinPublicJvmExtensionFunctionRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-type-alias-definition and @desktop and @native-gui and not @web",
};
const kotlinGeneratedDataMemberDefinitionAppImageNativeGui = {
  ...kotlinTypeAliasDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-generated-data-member-definition and @desktop and @native-gui and not @web",
};
const kotlinTestToMainGeneratedDataMemberDefinitionAppImageNativeGui = {
  ...kotlinGeneratedDataMemberDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-to-main-generated-data-member-definition and @desktop and @native-gui and not @web",
};
const kotlinDataClassCopyArgumentReferencesAppImageNativeGui = {
  ...kotlinGeneratedDataMemberDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-data-class-copy-argument-references and @desktop and @native-gui and not @web",
};
const kotlinTypeAliasUsagesAppImageNativeGui = {
  ...kotlinTypeAliasDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-type-alias-usages and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmSuspendExtensionRenameAppImageNativeGui = {
  ...kotlinPublicJvmExtensionFunctionRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-suspend-extension-rename and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmSuspendFunctionRenameAppImageNativeGui = {
  ...kotlinPublicJvmMemberFunctionRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-suspend-function-rename and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmFixedNameFunctionRenameAppImageNativeGui = {
  ...kotlinPublicJvmRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-fixed-name-function-rename and @desktop and @native-gui and not @web",
};
const kotlinReciprocalPublicJvmRenameAppImageNativeGui = {
  ...kotlinPublicJvmRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-rename-reciprocal and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmPropertyRenameAppImageNativeGui = {
  ...kotlinLexicalRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-property-rename and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmDependencyPropertyRenameAppImageNativeGui = {
  ...kotlinPublicJvmPropertyRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-dependency-property-rename and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmTypeRenameAppImageNativeGui = {
  ...kotlinPublicJvmRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-type-rename and not @native-kotlin-public-jvm-type-rename-constructor-argument and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmConstructorArgumentRenameAppImageNativeGui = {
  ...kotlinPublicJvmTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-type-rename-constructor-argument and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmImportedTypeRenameAppImageNativeGui = {
  ...kotlinPublicJvmTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-imported-type-rename and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmAliasedTypeRenameAppImageNativeGui = {
  ...kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-aliased-type-rename and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmDependencyFunctionRenameAppImageNativeGui = {
  ...kotlinPublicJvmRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-dependency-function-rename and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmDependencyTypeRenameAppImageNativeGui = {
  ...kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-dependency-type-rename and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmDependencyTypeUsagesAppImageNativeGui = {
  ...kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-dependency-type-usages and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmDependencyPropertyNavigationAppImageNativeGui = {
  ...kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-jvm-dependency-property-navigation and @desktop and @native-gui and not @web",
};
const kotlinStandaloneScriptAppImageNativeGui = {
  ...kotlinPublicJvmDependencyPropertyNavigationAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-standalone-script and @desktop and @native-gui and not @web",
};
const gradleKotlinBuildScriptNavigationAppImageNativeGui = {
  ...kotlinStandaloneScriptAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-gradle-kotlin-build-script-navigation and @desktop and @native-gui and not @web",
};
const gradleKotlinScriptSyntaxAppImageNativeGui = {
  ...kotlinStandaloneScriptAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-gradle-kotlin-script-syntax and @desktop and @native-gui and not @web",
};
const kotlinScriptFormatAppImageNativeGui = {
  ...kotlinStandaloneScriptAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-script-format and @desktop and @native-gui and not @web",
};
const kotlinStandaloneScriptDraftAppImageNativeGui = {
  ...kotlinStandaloneScriptAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-standalone-script-draft and @desktop and @native-gui and not @web",
};
const kotlinStandaloneScriptOutlineHoverAppImageNativeGui = {
  ...kotlinStandaloneScriptAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-standalone-script-outline-hover and @desktop and @native-gui and not @web",
};
const kotlinStandaloneScriptAssistanceAppImageNativeGui = {
  ...kotlinStandaloneScriptAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-standalone-script-assistance and @desktop and @native-gui and not @web",
};
const kotlinStandaloneScriptUsagesAppImageNativeGui = {
  ...kotlinStandaloneScriptAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-standalone-script-usages and @desktop and @native-gui and not @web",
};
const kotlinStandaloneScriptCallHierarchyAppImageNativeGui = {
  ...kotlinStandaloneScriptAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-standalone-script-call-hierarchy and @desktop and @native-gui and not @web",
};
const kotlinStandaloneScriptTypeNavigationAppImageNativeGui = {
  ...kotlinStandaloneScriptAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-standalone-script-type-navigation and @desktop and @native-gui and not @web",
};
const kotlinStandaloneScriptTypeDeclarationsAppImageNativeGui = {
  ...kotlinStandaloneScriptAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-standalone-script-type-declarations and @desktop and @native-gui and not @web",
};
const kotlinStandaloneScriptsAppImageNativeGui = {
  ...kotlinStandaloneScriptAppImageNativeGui,
  failFast: false,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @desktop and @native-gui and not @web and (" +
    "@native-kotlin-standalone-script or @native-kotlin-standalone-script-draft or " +
    "@native-kotlin-standalone-script-outline-hover or @native-kotlin-standalone-script-assistance or " +
    "@native-kotlin-standalone-script-usages or @native-kotlin-standalone-script-call-hierarchy or " +
    "@native-kotlin-standalone-script-type-navigation or @native-kotlin-standalone-script-type-declarations)",
};
const kotlinExtensionNavigationAppImageNativeGui = {
  ...kotlinStandaloneScriptAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-extension-navigation and @desktop and @native-gui and not @web",
};
const kotlinSuspendNavigationAppImageNativeGui = {
  ...kotlinStandaloneScriptAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-suspend-navigation and @desktop and @native-gui and not @web",
};
const javaKotlinDependencyPropertyDefinitionAppImageNativeGui = {
  ...kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-kotlin-dependency-property-definition and @desktop and @native-gui and not @web",
};
const javaKotlinJvmStaticDefinitionAppImageNativeGui = {
  ...kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-kotlin-jvm-static-definition and @desktop and @native-gui and not @web",
};
const javaKotlinJvmNameDefinitionAppImageNativeGui = {
  ...javaKotlinJvmStaticDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-kotlin-jvm-name-definition and @desktop and @native-gui and not @web",
};
const javaKotlinJvmNameDraftDefinitionAppImageNativeGui = {
  ...javaKotlinJvmNameDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-kotlin-jvm-name-draft-definition and @desktop and @native-gui and not @web",
};
const javaKotlinJvmStaticDraftDefinitionAppImageNativeGui = {
  ...javaKotlinJvmStaticDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-kotlin-jvm-static-draft-definition and @desktop and @native-gui and not @web",
};
const javaKotlinJvmStaticMixedDraftDefinitionAppImageNativeGui = {
  ...javaKotlinJvmStaticDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-kotlin-jvm-static-mixed-draft-definition and @desktop and @native-gui and not @web",
};
const javaKotlinJvmNameUsagesAppImageNativeGui = {
  ...javaKotlinJvmNameDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-kotlin-jvm-name-usages and @desktop and @native-gui and not @web",
};
const javaKotlinJvmNameDraftUsagesAppImageNativeGui = {
  ...javaKotlinJvmNameUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-kotlin-jvm-name-draft-usages and @desktop and @native-gui and not @web",
};
const javaKotlinJvmStaticUsagesAppImageNativeGui = {
  ...javaKotlinJvmStaticDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-kotlin-jvm-static-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftSavedJavaJvmStaticUsagesAppImageNativeGui = {
  ...javaKotlinJvmStaticUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-saved-java-jvm-static-usages and @desktop and @native-gui and not @web",
};
const javaDraftKotlinJvmStaticUsagesAppImageNativeGui = {
  ...javaKotlinJvmStaticDraftDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-draft-kotlin-jvm-static-usages and @desktop and @native-gui and not @web",
};
const kotlinSavedJavaDraftJvmStaticUsagesAppImageNativeGui = {
  ...javaDraftKotlinJvmStaticUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-saved-java-draft-jvm-static-usages and @desktop and @native-gui and not @web",
};
const kotlinJavaMixedDraftJvmStaticUsagesAppImageNativeGui = {
  ...kotlinSavedJavaDraftJvmStaticUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-java-mixed-draft-jvm-static-usages and @desktop and @native-gui and not @web",
};
const javaMixedDraftKotlinJvmStaticUsagesAppImageNativeGui = {
  ...kotlinSavedJavaDraftJvmStaticUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-mixed-draft-kotlin-jvm-static-usages and @desktop and @native-gui and not @web",
};
const javaKotlinMethodUsagesAppImageNativeGui = {
  ...javaMixedDraftKotlinJvmStaticUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-kotlin-method-usages and @desktop and @native-gui and not @web",
};
const kotlinJavaMethodUsagesAppImageNativeGui = {
  ...javaKotlinMethodUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-java-method-usages and @desktop and @native-gui and not @web",
};
const kotlinJavaMethodDefinitionAppImageNativeGui = {
  ...kotlinJavaMethodUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-java-method-definition and @desktop and @native-gui and not @web",
};
const kotlinUpstreamKotlinTypeDefinitionAppImageNativeGui = {
  ...kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-upstream-kotlin-type-definition and @desktop and @native-gui and not @web",
};
const kotlinCrossModuleDraftDiagnosticsAppImageNativeGui = {
  ...kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-cross-module-draft-diagnostics and @desktop and @native-gui and not @web",
};
const kotlinCrossModuleDraftCompletionAppImageNativeGui = {
  ...kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-cross-module-draft-completion and @desktop and @native-gui and not @web",
};
const kotlinCrossModuleDraftCallAssistanceAppImageNativeGui = {
  ...kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-cross-module-draft-call-assistance and @desktop and @native-gui and not @web",
};
const kotlinCrossModuleDraftImportAppImageNativeGui = {
  ...kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-cross-module-draft-import and @desktop and @native-gui and not @web",
};
const kotlinCrossModuleDraftDefinitionAppImageNativeGui = {
  ...kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-cross-module-draft-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftSavedUpstreamDefinitionAppImageNativeGui = {
  ...kotlinCrossModuleDraftDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-to-saved-upstream-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftUpstreamTypeDefinitionAppImageNativeGui = {
  ...kotlinCrossModuleDraftDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-upstream-type-definition and @desktop and @native-gui and not @web",
};
const kotlinTransitiveTypeUsagesAppImageNativeGui = {
  ...kotlinCrossModuleDraftDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-transitive-type-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftUsagesAppImageNativeGui = {
  ...kotlinCrossModuleDraftDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-usages and @desktop and @native-gui and not @web",
};
const kotlinTestDraftUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-draft-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftMemberUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-member-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftCompanionUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-companion-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftJvmStaticCompanionUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-jvm-static-companion-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftTypeUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-type-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftPropertyUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-property-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftMemberPropertyUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-member-property-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftConstructorPropertyUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-constructor-property-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftMutablePropertyUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-mutable-property-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftMutableConstructorPropertyUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-mutable-constructor-property-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftReadWritePropertyUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-read-write-property-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftReadWriteConstructorPropertyUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-read-write-constructor-property-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftReadWriteTopLevelPropertyUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-read-write-top-level-property-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftImplementationsAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-implementations and @desktop and @native-gui and not @web",
};
const kotlinDraftTypeHierarchyAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-type-hierarchy and @desktop and @native-gui and not @web",
};
const kotlinDraftCallHierarchyAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-call-hierarchy and @desktop and @native-gui and not @web",
};
const kotlinDraftDownstreamTypeUsagesAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-downstream-type-usages and @desktop and @native-gui and not @web",
};
const kotlinDraftSavedUpstreamJavaDefinitionAppImageNativeGui = {
  ...kotlinDraftSavedUpstreamDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-to-saved-upstream-java-definition and @desktop and @native-gui and not @web",
};
const jvmDownstreamJavaMethodUsagesAppImageNativeGui = {
  ...kotlinDraftSavedUpstreamJavaDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-jvm-downstream-java-method-usages and @desktop and @native-gui and not @web",
};
const kotlinJavaDependencyDiagnosticsAppImageNativeGui = {
  ...kotlinDraftSavedUpstreamJavaDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-java-dependency-diagnostics and @desktop and @native-gui and not @web",
};
const kotlinWorkspaceDependencyDiagnosticsAppImageNativeGui = {
  ...kotlinJavaDependencyDiagnosticsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-kotlin-dependency-diagnostics and @desktop and @native-gui and not @web",
};
const kotlinUpstreamDraftDiagnosticsAppImageNativeGui = {
  ...kotlinWorkspaceDependencyDiagnosticsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-upstream-draft-diagnostics and @desktop and @native-gui and not @web",
};
const kotlinUpstreamJavaDraftDiagnosticsAppImageNativeGui = {
  ...kotlinUpstreamDraftDiagnosticsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-upstream-java-draft-diagnostics and @desktop and @native-gui and not @web",
};
const kotlinWorkspaceDependencyImportAppImageNativeGui = {
  ...kotlinUpstreamDraftDiagnosticsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-workspace-dependency-import and @desktop and @native-gui and not @web",
};
const kotlinImportReferenceSitesAppImageNativeGui = {
  ...kotlinWorkspaceDependencyImportAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-import-reference-sites and @desktop and @native-gui and not @web",
};
const kotlinImportTopLevelFunctionsAppImageNativeGui = {
  ...kotlinImportReferenceSitesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-import-top-level-functions and @desktop and @native-gui and not @web",
};
const kotlinImportExtensionFunctionsAppImageNativeGui = {
  ...kotlinImportTopLevelFunctionsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-import-extension-functions and @desktop and @native-gui and not @web",
};
const kotlinImportCallShapesAppImageNativeGui = {
  ...kotlinImportExtensionFunctionsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-import-call-shapes and @desktop and @native-gui and not @web",
};
const kotlinImportObjectFunctionsAppImageNativeGui = {
  ...kotlinImportExtensionFunctionsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-import-object-functions and @desktop and @native-gui and not @web",
};
const kotlinImportCompanionFunctionsAppImageNativeGui = {
  ...kotlinImportExtensionFunctionsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-import-companion-functions and @desktop and @native-gui and not @web",
};
const kotlinWorkspaceDependencyJavaImportAppImageNativeGui = {
  ...kotlinWorkspaceDependencyImportAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-workspace-dependency-java-import and @desktop and @native-gui and not @web",
};
const kotlinImportJavaStaticFunctionsAppImageNativeGui = {
  ...kotlinWorkspaceDependencyJavaImportAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-import-java-static-functions and @desktop and @native-gui and not @web",
};
const kotlinWorkspaceDependencyCompletionAppImageNativeGui = {
  ...kotlinUpstreamDraftDiagnosticsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-workspace-dependency-completion and @desktop and @native-gui and not @web",
};
const kotlinUpstreamCallAssistanceAppImageNativeGui = {
  ...kotlinUpstreamDraftDiagnosticsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-upstream-call-assistance and @desktop and @native-gui and not @web",
};
const kotlinUpstreamJavaCallAssistanceAppImageNativeGui = {
  ...kotlinUpstreamCallAssistanceAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-upstream-java-call-assistance and @desktop and @native-gui and not @web",
};
const kotlinSameSourceSetDraftDefinitionAppImageNativeGui = {
  ...kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-same-source-set-draft-definition and not @native-kotlin-test-draft-definition and @desktop and @native-gui and not @web",
};
const kotlinTestDraftDefinitionAppImageNativeGui = {
  ...kotlinSameSourceSetDraftDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-draft-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftToSavedDefinitionAppImageNativeGui = {
  ...kotlinSameSourceSetDraftDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-to-saved-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftMemberDefinitionAppImageNativeGui = {
  ...kotlinDraftToSavedDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-member-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftCompanionDefinitionAppImageNativeGui = {
  ...kotlinDraftToSavedDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-companion-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftJvmStaticCompanionDefinitionAppImageNativeGui = {
  ...kotlinDraftToSavedDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-jvm-static-companion-definition and @desktop and @native-gui and not @web",
};
const kotlinMutableDelegatedPropertyNavigationAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-mutable-delegated-property-navigation and @desktop and @native-gui and not @web",
};
const kotlinDelegatedMemberNavigationAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-delegated-member-navigation and @desktop and @native-gui and not @web",
};
const kotlinPropertyImportAliasAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-property-import-alias and @desktop and @native-gui and not @web",
};
const kotlinDelegatedPropertyNavigationAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-delegated-property-navigation and @desktop and @native-gui and not @web",
};
const kotlinDraftPropertyDefinitionAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-property-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftMemberPropertyDefinitionAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-member-property-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftConstructorPropertyDefinitionAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-constructor-property-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftMutablePropertyDefinitionAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-mutable-property-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftMutableConstructorPropertyDefinitionAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-mutable-constructor-property-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftMutableTopLevelPropertyDefinitionAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-mutable-top-level-property-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftReadWritePropertyDefinitionAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-read-write-property-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftReadWriteConstructorPropertyDefinitionAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-read-write-constructor-property-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftReadWriteTopLevelPropertyDefinitionAppImageNativeGui = {
  ...kotlinDraftUsagesAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-read-write-top-level-property-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftTypeDefinitionAppImageNativeGui = {
  ...kotlinDraftToSavedDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-type-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftJavaDefinitionAppImageNativeGui = {
  ...kotlinDraftToSavedDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-java-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftJavaOverlayDefinitionAppImageNativeGui = {
  ...kotlinDraftToSavedDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-java-overlay-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftJavaOverlayUsagesAppImageNativeGui = {
  ...kotlinDraftToSavedDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-java-overlay-usages and @desktop and @native-gui and not @web",
};
const javaDraftJavaMethodUsagesAppImageNativeGui = {
  ...kotlinDraftToSavedDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-draft-java-method-usages and @desktop and @native-gui and not @web",
};
const javaSavedJavaMethodUsagesAppImageNativeGui = {
  ...kotlinDraftToSavedDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-saved-java-method-usages and @desktop and @native-gui and not @web",
};
const kotlinControlClickDefinitionAppImageNativeGui = {
  ...kotlinDraftJavaDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-control-click-definition and @desktop and @native-gui and not @web",
};
const kotlinOwningTestJavaNavigationAppImageNativeGui = {
  ...kotlinDraftJavaDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-owning-test-java-navigation and @desktop and @native-gui and not @web",
};
const kotlinMixedTestOverloadNavigationAppImageNativeGui = {
  ...kotlinOwningTestJavaNavigationAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-mixed-test-overload-navigation and @desktop and @native-gui and not @web",
};
const kotlinReciprocalTestDraftNavigationAppImageNativeGui = {
  ...kotlinOwningTestJavaNavigationAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-reciprocal-test-draft-navigation and @desktop and @native-gui and not @web",
};
const javaOwningTestKotlinNavigationAppImageNativeGui = {
  ...kotlinOwningTestJavaNavigationAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-owning-test-kotlin-navigation and @desktop and @native-gui and not @web",
};
const kotlinReciprocalTestDiagnosticsAppImageNativeGui = {
  ...kotlinOwningTestJavaNavigationAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-reciprocal-test-diagnostics and @desktop and @native-gui and not @web",
};
const kotlinReciprocalTestMissingImportAppImageNativeGui = {
  ...kotlinOwningTestJavaNavigationAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-reciprocal-test-missing-import and @desktop and @native-gui and not @web",
};
const kotlinReciprocalTestSignatureHelpAppImageNativeGui = {
  ...kotlinOwningTestJavaNavigationAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-reciprocal-test-signature-help and @desktop and @native-gui and not @web",
};
const kotlinTestDraftMainJavaDefinitionAppImageNativeGui = {
  ...kotlinDraftJavaDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-test-to-main-java-definition and @desktop and @native-gui and not @web",
};
const kotlinOrganizeImportsAppImageNativeGui = {
  ...kotlinGradleReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-organize-imports and @desktop and @native-gui and not @web",
};
const kotlinReviewCapabilitiesAppImageNativeGui = {
  ...kotlinOrganizeImportsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-review-capabilities and @desktop and @native-gui and not @web",
};
const kotlinExternalFieldImportsAppImageNativeGui = {
  ...kotlinOrganizeImportsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-external-field-imports and @desktop and @native-gui and not @web",
};
const kotlinMissingImportAppImageNativeGui = {
  ...kotlinOrganizeImportsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-add-missing-import and @desktop and @native-gui and not @web",
};
const kotlinImportBinaryStaticFunctionsAppImageNativeGui = {
  ...kotlinMissingImportAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-import-binary-static-functions and @desktop and @native-gui and not @web",
};
const kotlinMoveAppImageNativeGui = {
  ...kotlinLexicalRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-move and @desktop and @native-gui and not @web",
};
const kotlinMixedMoveAppImageNativeGui = {
  ...kotlinMoveAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-move-mixed and @desktop and @native-gui and not @web",
};
const kotlinSafeDeleteAppImageNativeGui = {
  ...kotlinMoveAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-safe-delete and @desktop and @native-gui and not @web",
};
const kotlinExtractVariableAppImageNativeGui = {
  ...kotlinMoveAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-extract-variable and @desktop and @native-gui and not @web",
};
const kotlinExtractVariableUnavailableAppImageNativeGui = {
  ...kotlinExtractVariableAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-extract-variable-unavailable and @desktop and @native-gui and not @web",
};
const kotlinInlineVariableAppImageNativeGui = {
  ...kotlinExtractVariableAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-inline-variable and @desktop and @native-gui and not @web",
};
const kotlinImplementationsAppImageNativeGui = {
  ...kotlinExtractVariableAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-implementations and @desktop and @native-gui and not @web",
};
const kotlinTestSourceSetAppImageNativeGui = {
  ...kotlinImplementationsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-source-set and @desktop and @native-gui and not @web",
};
const kotlinTestSourceSetBeforeBuildAppImageNativeGui = {
  ...kotlinTestSourceSetAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-source-set-before-build and @desktop and @native-gui and not @web",
};
const kotlinTestUsagesAppImageNativeGui = {
  ...kotlinTestSourceSetAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-usages and @desktop and @native-gui and not @web",
};
const kotlinOwnedTestUsagesAppImageNativeGui = {
  ...kotlinTestSourceSetAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-owned-test-usages and @desktop and @native-gui and not @web",
};
const kotlinTestDraftAssistAppImageNativeGui = {
  ...kotlinTestSourceSetAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-draft-assist and @desktop and @native-gui and not @web",
};
const kotlinDraftDiagnosticsAppImageNativeGui = {
  ...kotlinTestDraftAssistAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-diagnostics and @desktop and @native-gui and not @web",
};
const kotlinAutomaticSavedDiagnosticsAppImageNativeGui = {
  ...kotlinDraftDiagnosticsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-automatic-saved-diagnostics and @desktop and @native-gui and not @web",
};
const kotlinMixedDraftDiagnosticsAppImageNativeGui = {
  ...kotlinTestDraftAssistAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-mixed-draft-diagnostics and @desktop and @native-gui and not @web",
};
const kotlinMixedDraftCallAssistanceAppImageNativeGui = {
  ...kotlinTestDraftAssistAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-mixed-draft-call-assistance and @desktop and @native-gui and not @web",
};
const kotlinJavaDraftImportAppImageNativeGui = {
  ...kotlinTestDraftAssistAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-java-draft-import and @desktop and @native-gui and not @web",
};
const kotlinTestDraftOutlineAppImageNativeGui = {
  ...kotlinDraftDiagnosticsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-draft-outline and @desktop and @native-gui and not @web",
};
const kotlinWorkspaceSymbolsAppImageNativeGui = {
  ...kotlinTestDraftOutlineAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-project-symbols and @desktop and @native-gui and not @web",
};
const kotlinParameterHintsAppImageNativeGui = {
  ...kotlinWorkspaceSymbolsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-parameter-hints and @desktop and @native-gui and not @web",
};
const kotlinExpressionTypeDefinitionAppImageNativeGui = {
  ...kotlinWorkspaceSymbolsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-expression-type-definition and @desktop and @native-gui and not @web",
};
const kotlinUpstreamExpressionTypeDefinitionAppImageNativeGui = {
  ...kotlinExpressionTypeDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-upstream-expression-type-definition and @desktop and @native-gui and not @web",
};
const kotlinDraftUpstreamExpressionTypeDefinitionAppImageNativeGui = {
  ...kotlinUpstreamExpressionTypeDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-upstream-expression-type-definition and @desktop and @native-gui and not @web",
};
const kotlinJavaExpressionTypeDefinitionAppImageNativeGui = {
  ...kotlinExpressionTypeDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-java-expression-type-definition and @desktop and @native-gui and not @web",
};
const kotlinTestJavaDraftTypeDefinitionAppImageNativeGui = {
  ...kotlinJavaExpressionTypeDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-java-draft-type-definition and @desktop and @native-gui and not @web",
};
const kotlinUpstreamJavaExpressionTypeDefinitionAppImageNativeGui = {
  ...kotlinJavaExpressionTypeDefinitionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-upstream-java-expression-type-definition and @desktop and @native-gui and not @web",
};
const kotlinFileCreationAppImageNativeGui = {
  ...kotlinWorkspaceSymbolsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-file-creation and @desktop and @native-gui and not @web",
};
const kotlinMultiFileDraftAppImageNativeGui = {
  ...kotlinDraftDiagnosticsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-multi-file-draft and @desktop and @native-gui and not @web",
};
const kotlinMultiFileDraftActionsAppImageNativeGui = {
  ...kotlinMultiFileDraftAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-multi-file-draft-actions and @desktop and @native-gui and not @web",
};
const kotlinTestDraftImportAppImageNativeGui = {
  ...kotlinTestSourceSetAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-draft-import and @desktop and @native-gui and not @web",
};
const kotlinTestStructuralNavigationAppImageNativeGui = {
  ...kotlinTestSourceSetAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-structural and @desktop and @native-gui and not @web",
};
const kotlinTestRenameAppImageNativeGui = {
  ...kotlinTestSourceSetAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-rename and @desktop and @native-gui and not @web",
};
const kotlinTestLexicalRenameAppImageNativeGui = {
  ...kotlinTestRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-lexical-rename and @desktop and @native-gui and not @web",
};
const kotlinPrivatePropertyRenameAppImageNativeGui = {
  ...kotlinTestRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-property-rename and @desktop and @native-gui and not @web",
};
const kotlinPrivatePropertyRenameExtensionsAppImageNativeGui = {
  ...kotlinPrivatePropertyRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-property-rename-extensions and @desktop and @native-gui and not @web",
};
const kotlinPrivateConstructorPropertyRenameAppImageNativeGui = {
  ...kotlinPrivatePropertyRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-constructor-property-rename and @desktop and @native-gui and not @web",
};
const kotlinPrivateCompoundConstructorPropertyRenameAppImageNativeGui = {
  ...kotlinPrivatePropertyRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-compound-constructor-property-rename and @desktop and @native-gui and not @web",
};
const kotlinPrivateStandardLazyPropertyRenameAppImageNativeGui = {
  ...kotlinPrivateCompoundConstructorPropertyRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-standard-lazy-property-rename and @desktop and @native-gui and not @web",
};
const kotlinPrivateMemberFunctionRenameAppImageNativeGui = {
  ...kotlinPrivateCompoundConstructorPropertyRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-member-function-rename and @desktop and @native-gui and not @web",
};
const kotlinPrivateExtensionFunctionRenameAppImageNativeGui = {
  ...kotlinPrivateMemberFunctionRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-extension-function-rename and @desktop and @native-gui and not @web",
};
const kotlinPrivateSuspendFunctionRenameAppImageNativeGui = {
  ...kotlinPrivateMemberFunctionRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-suspend-function-rename and @desktop and @native-gui and not @web",
};
const kotlinPrivateJvmNameFunctionRenameAppImageNativeGui = {
  ...kotlinPrivateSuspendFunctionRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-jvmname-function-rename and @desktop and @native-gui and not @web",
};
const kotlinTestSafeDeleteAppImageNativeGui = {
  ...kotlinTestSourceSetAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-safe-delete and @desktop and @native-gui and not @web",
};
const kotlinTestOrganizeImportsAppImageNativeGui = {
  ...kotlinTestSourceSetAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-organize-imports and @desktop and @native-gui and not @web",
};
const kotlinTestFormatAppImageNativeGui = {
  ...kotlinTestSourceSetAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-format and @desktop and @native-gui and not @web",
};
const kotlinDraftOrganizeImportsAppImageNativeGui = {
  ...kotlinTestSourceSetAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-draft-organize-imports and @desktop and @native-gui and not @web",
};
const kotlinTestLocalVariableAppImageNativeGui = {
  ...kotlinTestSourceSetAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-local-variable and @desktop and @native-gui and not @web",
};
const kotlinTestManagedMethodsAppImageNativeGui = {
  ...kotlinTestLocalVariableAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-managed-methods and @desktop and @native-gui and not @web",
};
const kotlinInlineCallableBindingAppImageNativeGui = {
  ...kotlinTestManagedMethodsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-inline-callable-binding and @desktop and @native-gui and not @web",
};
const kotlinReorderParametersAppImageNativeGui = {
  ...kotlinTestManagedMethodsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-reorder-parameters and @desktop and @native-gui and not @web",
};
const kotlinConstructorReorderAppImageNativeGui = {
  ...kotlinReorderParametersAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-constructor-reorder and @desktop and @native-gui and not @web",
};
const kotlinConstructorAddRemoveAppImageNativeGui = {
  ...kotlinConstructorReorderAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-constructor-add-remove and @desktop and @native-gui and not @web",
};
const kotlinSecondaryConstructorEditsAppImageNativeGui = {
  ...kotlinConstructorReorderAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-secondary-constructor-edits and @desktop and @native-gui and not @web",
};
const kotlinPrivateMemberParameterEditsAppImageNativeGui = {
  ...kotlinConstructorReorderAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-member-parameter-edits and @desktop and @native-gui and not @web",
};
const kotlinPrivateExtensionParameterEditsAppImageNativeGui = {
  ...kotlinConstructorReorderAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-extension-parameter-edits and @desktop and @native-gui and not @web",
};
const kotlinPrivateSuspendParameterEditsAppImageNativeGui = {
  ...kotlinConstructorReorderAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-suspend-parameter-edits and @desktop and @native-gui and not @web",
};
const kotlinPrivateJvmNameParameterEditsAppImageNativeGui = {
  ...kotlinConstructorReorderAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-jvmname-parameter-edits and @desktop and @native-gui and not @web",
};
const kotlinPublicParameterRenameAppImageNativeGui = {
  ...kotlinConstructorReorderAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-parameter-rename and @desktop and @native-gui and not @web",
};
const kotlinPublicSuspendParameterRenameAppImageNativeGui = {
  ...kotlinConstructorReorderAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-suspend-parameter-rename and @desktop and @native-gui and not @web",
};
const kotlinPublicConstructorParameterRenameAppImageNativeGui = {
  ...kotlinConstructorReorderAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-public-constructor-parameter-rename and @desktop and @native-gui and not @web",
};
const kotlinPrivateMemberParameterRenameAppImageNativeGui = {
  ...kotlinConstructorReorderAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-member-parameter-rename and @desktop and @native-gui and not @web",
};
const kotlinPrivateExtensionParameterRenameAppImageNativeGui = {
  ...kotlinConstructorReorderAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-extension-parameter-rename and @desktop and @native-gui and not @web",
};
const kotlinPrivateConstructorParameterRenameAppImageNativeGui = {
  ...kotlinConstructorReorderAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-constructor-parameter-rename and @desktop and @native-gui and not @web",
};
const kotlinSuspendAndJvmNameParameterRenameAppImageNativeGui = {
  ...kotlinConstructorReorderAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-private-suspend-jvmname-parameter-rename and @desktop and @native-gui and not @web",
};
const kotlinAddParameterAppImageNativeGui = {
  ...kotlinReorderParametersAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-add-parameter and @desktop and @native-gui and not @web",
};
const kotlinRemoveParameterAppImageNativeGui = {
  ...kotlinAddParameterAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-remove-parameter and @desktop and @native-gui and not @web",
};
const kotlinChangeParameterTypeAppImageNativeGui = {
  ...kotlinRemoveParameterAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-change-parameter-type and @desktop and @native-gui and not @web",
};
const kotlinTestChangeParameterTypeAppImageNativeGui = {
  ...kotlinChangeParameterTypeAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-change-parameter-type and @desktop and @native-gui and not @web",
};
const kotlinTestRemoveParameterAppImageNativeGui = {
  ...kotlinRemoveParameterAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-remove-parameter and @desktop and @native-gui and not @web",
};
const kotlinTestAddParameterAppImageNativeGui = {
  ...kotlinAddParameterAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-add-parameter and @desktop and @native-gui and not @web",
};
const kotlinTestReorderParametersAppImageNativeGui = {
  ...kotlinReorderParametersAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-reorder-parameters and @desktop and @native-gui and not @web",
};
const kotlinUpstreamJavaDefinitionAppImageNativeGui = {
  ...kotlinImplementationsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-upstream-java-definition and @desktop and @native-gui and not @web",
};
const kotlinCallHierarchyAppImageNativeGui = {
  ...kotlinImplementationsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-call-hierarchy and @desktop and @native-gui and not @web",
};
const kotlinTypeHierarchyAppImageNativeGui = {
  ...kotlinImplementationsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-type-hierarchy and @desktop and @native-gui and not @web",
};
const kotlinImplementationsBeforeBuildAppImageNativeGui = {
  ...kotlinImplementationsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-implementations-before-build and @desktop and @native-gui and not @web",
};
const kotlinExtractMethodProposalAppImageNativeGui = {
  ...kotlinExtractVariableAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-extract-method-proposal and @desktop and @native-gui and not @web",
};
const kotlinManagedExtractMethodAppImageNativeGui = {
  ...kotlinExtractMethodProposalAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-managed-extract-method and @desktop and @native-gui and not @web",
};
const kotlinInlineMethodProposalAppImageNativeGui = {
  ...kotlinInlineVariableAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-inline-method-proposal and @desktop and @native-gui and not @web",
};
const kotlinManagedInlineMethodAppImageNativeGui = {
  ...kotlinInlineMethodProposalAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-managed-inline-method and @desktop and @native-gui and not @web",
};
const kotlinProjectImportsAppImageNativeGui = {
  ...kotlinMissingImportAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-project-imports and @desktop and @native-gui and not @web",
};
const kotlinFormatDocumentAppImageNativeGui = {
  ...kotlinGradleReadsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-format-document and @desktop and @native-gui and not @web",
};
const kotlinFormatSelectionAppImageNativeGui = {
  ...kotlinFormatDocumentAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-format-selection and @desktop and @native-gui and not @web",
};
const kotlinEditorAppImageNativeGui = {
  ...common,
  tags: "@native-kotlin-editor and not @native-kotlin-structural-editing and not @native-kotlin-automatic-pairs and not @native-kotlin-import-preamble and not @native-kotlin-test-templates and not @native-kotlin-modified-click and not @native-kotlin-usages-discovery and not @native-kotlin-structural-navigation-discovery and not @native-kotlin-script-discovery and not @native-kotlin-symbol-discovery and not @native-kotlin-legacy-classpath and not @native-kotlin-jdk-recovery and not @native-kotlin-gradle-outline and not @native-kotlin-project-symbol-recovery and not @native-kotlin-reciprocal-outline and not @native-kotlin-draft-outline and not @native-kotlin-enum-outline and not @native-kotlin-diagnostic-priority and not @native-kotlin-definition-cancellation and not @native-kotlin-usages-cancellation and not @native-kotlin-implementations-cancellation and not @native-kotlin-hierarchy-cancellation and not @native-kotlin-test-production-usages and not @native-kotlin-script-navigation-cancellation and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};
const kotlinCompilerCacheAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-compiler-cache and @desktop and @native-gui and not @web",
};
const kotlinStructuralEditingAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-structural-editing and @desktop and @native-gui and not @web",
};
const kotlinAutomaticPairsAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-automatic-pairs and @desktop and @native-gui and not @web",
};
const kotlinImportPreambleAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-import-preamble and @desktop and @native-gui and not @web",
};
const kotlinReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-return-type and @desktop and @native-gui and not @web",
};
const kotlinMemberReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-member-return-type and @desktop and @native-gui and not @web",
};
const kotlinExtensionReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-extension-return-type and @desktop and @native-gui and not @web",
};
const kotlinSafeCallReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-safe-call-return-type and @desktop and @native-gui and not @web",
};
const kotlinBlockReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-block-return-type and @desktop and @native-gui and not @web",
};
const kotlinSuspendReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-suspend-return-type and @desktop and @native-gui and not @web",
};
const kotlinJvmNameReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-jvm-name-return-type and @desktop and @native-gui and not @web",
};
const kotlinSuspendReceiverReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-suspend-receiver-return-type and @desktop and @native-gui and not @web",
};
const kotlinRecursiveReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-recursive-return-type and @desktop and @native-gui and not @web",
};
const kotlinOverloadedReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-overloaded-return-type and @desktop and @native-gui and not @web",
};
const kotlinCheckedReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-checked-return-type and @desktop and @native-gui and not @web",
};
const kotlinInferredReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-inferred-return-type and @desktop and @native-gui and not @web",
};
const kotlinNullableReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-nullable-return-type and @desktop and @native-gui and not @web",
};
const kotlinPublicReturnTypeAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-return-type and @desktop and @native-gui and not @web",
};
const kotlinPublicMultifileReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-multifile-return and @desktop and @native-gui and not @web",
};
const kotlinPublicNarrowReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-narrow-return and @desktop and @native-gui and not @web",
};
const kotlinPublicBlockReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-block-return and @desktop and @native-gui and not @web",
};
const kotlinPublicExtensionReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-extension-return and @desktop and @native-gui and not @web",
};
const kotlinPublicMemberReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-member-return and @desktop and @native-gui and not @web",
};
const kotlinPublicJvmNameReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-jvmname-return and @desktop and @native-gui and not @web",
};
const kotlinPublicSuspendReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-suspend-return and @desktop and @native-gui and not @web",
};
const kotlinPublicNullableReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-nullable-return and @desktop and @native-gui and not @web",
};
const kotlinPublicDownstreamReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-downstream-return and @desktop and @native-gui and not @web",
};
const kotlinPublicDownstreamNullableReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-downstream-nullable-return and @desktop and @native-gui and not @web",
};
const kotlinPublicDownstreamExtensionReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-downstream-extension-return and @desktop and @native-gui and not @web",
};
const kotlinPublicDownstreamJvmNameReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-downstream-jvmname-return and @desktop and @native-gui and not @web",
};
const kotlinPublicDownstreamMemberReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-downstream-member-return and @desktop and @native-gui and not @web",
};
const kotlinPublicDownstreamSuspendReturnAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-public-downstream-suspend-return and @desktop and @native-gui and not @web",
};
const kotlinReturnFromDownstreamCallAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-return-from-downstream-call and @desktop and @native-gui and not @web",
};
const kotlinReturnWithPrerequisitesAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-return-with-prerequisites and @desktop and @native-gui and not @web",
};
const kotlinReturnFromJavaCallAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-return-from-java-call and @desktop and @native-gui and not @web",
};
const kotlinDownstreamNamedReturnJavaAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-downstream-named-return-java and @desktop and @native-gui and not @web",
};
const kotlinReturnFromJavaJvmNameAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-return-from-java-jvmname and @desktop and @native-gui and not @web",
};
const kotlinReturnFromTransitiveJavaAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-return-from-transitive-java and @desktop and @native-gui and not @web",
};
const kotlinAddFirstParameterAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-add-first-parameter and @desktop and @native-gui and not @web",
};
const kotlinRemoveLastParameterAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-remove-last-parameter and @desktop and @native-gui and not @web",
};
const kotlinTestTemplatesAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-test-templates and @desktop and @native-gui and not @web",
};
const kotlinModifiedClickAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-modified-click and @desktop and @native-gui and not @web",
};
const kotlinUsagesDiscoveryAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-usages-discovery and @desktop and @native-gui and not @web",
};
const kotlinStructuralNavigationDiscoveryAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-structural-navigation-discovery and @desktop and @native-gui and not @web",
};
const kotlinScriptDiscoveryAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-script-discovery and @desktop and @native-gui and not @web",
};
const kotlinSymbolDiscoveryAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-symbol-discovery and @desktop and @native-gui and not @web",
};
const kotlinJdkRecoveryAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-jdk-recovery and @desktop and @native-gui and not @web",
};
const kotlinGradleOutlineAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-gradle-outline and @desktop and @native-gui and not @web",
};
const kotlinProjectSymbolRecoveryAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-project-symbol-recovery and @desktop and @native-gui and not @web",
};
const kotlinReciprocalOutlineAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-reciprocal-outline and @desktop and @native-gui and not @web",
};
const kotlinDraftOutlineAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-draft-outline and @desktop and @native-gui and not @web",
};
const kotlinEnumOutlineAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-enum-outline and @desktop and @native-gui and not @web",
};
const kotlinDiagnosticPriorityAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-diagnostic-priority and @desktop and @native-gui and not @web",
};
const kotlinDraftDefinitionCancellationAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-definition-cancellation and @desktop and @native-gui and not @web",
};
const kotlinUsagesCancellationAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-usages-cancellation and @desktop and @native-gui and not @web",
};
const kotlinImplementationsCancellationAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-implementations-cancellation and @desktop and @native-gui and not @web",
};
const kotlinHierarchyCancellationAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-hierarchy-cancellation and @desktop and @native-gui and not @web",
};
const kotlinTestProductionUsagesAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-test-production-usages and @desktop and @native-gui and not @web",
};
const kotlinScriptNavigationCancellationAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-script-navigation-cancellation and @desktop and @native-gui and not @web",
};
const kotlinBrowserHighlighting = {
  ...common,
  tags: "@REQ-IDE-KOTLIN-LANGUAGE-001 and @kotlin-browser-highlighting and @web",
  worldParameters: targets.web,
};
const kotlinLegacyClasspathAppImageNativeGui = {
  ...kotlinEditorAppImageNativeGui,
  tags: "@native-kotlin-editor and @native-kotlin-legacy-classpath and @desktop and @native-gui and not @web",
};
const javaMavenMixedJvmNativeGui = {
  ...javaGradleMixedJvmNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-maven-mixed-jvm and @desktop and @native-gui and not @web",
};
const javaMixedJvmAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and (@native-java-gradle-mixed-jvm or @native-java-maven-mixed-jvm) and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};
const kotlinSourceDebuggerAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-source-debugger and @desktop and @native-gui and not @web",
};
const kotlinEditorExecutionShortcutsAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-editor-execution-shortcuts and @desktop and @native-gui and not @web",
};
const gradleKotlinScriptBuildLocationsAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-gradle-kotlin-script-build-locations and @desktop and @native-gui and not @web",
};
const kotlinCompilerLocationsAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-compiler-locations and @desktop and @native-gui and not @web",
};
const kotlinMainLaunchAppImageNativeGui = {
  ...kotlinSourceDebuggerAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-main-launch and @desktop and @native-gui and not @web",
};
const kotlinMainDiscoveryNativeGui = {
  ...kotlinMainLaunchAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-main-discovery and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const kotlinMainDiscoveryAppImageNativeGui = {
  ...kotlinMainDiscoveryNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const kotlinEditorSourceLaunchNativeGui = {
  ...kotlinMainDiscoveryNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-editor-source-launch and @desktop and @native-gui and not @web",
};
const kotlinEditorSourceLaunchAppImageNativeGui = {
  ...kotlinEditorSourceLaunchNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const kotlinEditorSourceScopeAppImageNativeGui = {
  ...kotlinEditorSourceLaunchAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-editor-source-scope and @desktop and @native-gui and not @web",
};
const kotlinTestDebuggerAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-debugger and @desktop and @native-gui and not @web",
};
const kotlinLibraryTestDebuggerAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-library-test-debugger and @desktop and @native-gui and not @web",
};
const kotlinIncludedLibraryTestDebuggerAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-included-library-test-debugger and @desktop and @native-gui and not @web",
};
const kotlinTestSourceAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-source and @desktop and @native-gui and not @web",
};
const kotlinTestReportCompilerRecoveryAppImageNativeGui = {
  ...kotlinTestSourceAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-report-compiler-recovery and @desktop and @native-gui and not @web",
};
const kotlinTestAtCursorAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-at-cursor and @desktop and @native-gui and not @web",
};
const kotlinTestAtCursorCompilerRecoveryAppImageNativeGui = {
  ...kotlinTestAtCursorAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-at-cursor-compiler-recovery and @desktop and @native-gui and not @web",
};
const kotlinJupiterTestAtCursorAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-jupiter-at-cursor and @desktop and @native-gui and not @web",
};
const kotlinValueSourceTestAtCursorAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-value-source-at-cursor and @desktop and @native-gui and not @web",
};
const kotlinParameterizedTestReportAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-parameterized-test-report and @desktop and @native-gui and not @web",
};
const kotlinMavenParameterizedTestReportAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-maven-parameterized-test-report and @desktop and @native-gui and not @web",
};
const kotlinFailsafeParameterizedTestReportAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-failsafe-parameterized-test-report and @desktop and @native-gui and not @web",
};
const kotlinFailsafeTestAtCursorAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-failsafe-test-at-cursor and @desktop and @native-gui and not @web",
};
const kotlinFailsafeCoverageAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-failsafe-coverage and @desktop and @native-gui and not @web",
};
const kotlinGradleCoverageAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-gradle-coverage and @desktop and @native-gui and not @web",
};
const kotlinGradleDependencyCoverageAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-gradle-dependency-coverage and @desktop and @native-gui and not @web",
};
const kotlinTestCoverageAtCursorAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-coverage-at-cursor and @desktop and @native-gui and not @web",
};
const kotlinSourceSteppingAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-source-stepping and @desktop and @native-gui and not @web",
};
const kotlinHotSwapAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-hotswap and @desktop and @native-gui and not @web",
};
const kotlinTestBreakpointConditionsAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-breakpoint-conditions and @desktop and @native-gui and not @web",
};
const kotlinTestRunToCursorAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-run-to-cursor and @desktop and @native-gui and not @web",
};
const kotlinTestFailureLocationAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-test-failure-location and @desktop and @native-gui and not @web",
};
const kotlinParameterizedTestRerunAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-parameterized-test-rerun and @desktop and @native-gui and not @web",
};
const kotlinParameterizedTestDebugFailedAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-parameterized-test-debug-failed and @desktop and @native-gui and not @web",
};
const kotlinMixedTestAtCursorAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-mixed-test-at-cursor and @desktop and @native-gui and not @web",
};
const kotlinMixedTestSourceAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-mixed-test-source and @desktop and @native-gui and not @web",
};
const kotlinJavaCallsKotlinTestSourceAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-java-calls-kotlin-test-source and @desktop and @native-gui and not @web",
};
const kotlinJavaKotlinTestCycleAppImageNativeGui = {
  ...javaMixedJvmAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-kotlin-java-kotlin-test-cycle and @desktop and @native-gui and not @web",
};
const kotlinMavenSourceDebuggerAppImageNativeGui = {
  ...kotlinSourceDebuggerAppImageNativeGui,
  tags: `${kotlinSourceDebuggerAppImageNativeGui.tags} and @native-kotlin-source-debugger-maven`,
};
const javaGradleCompositeExecutionNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-gradle-composite and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaGradleCompositeExecutionAppImageNativeGui = {
  ...javaGradleCompositeExecutionNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};
const javaGradleCustomSourceSetNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-gradle-custom-source-set and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaSelectedTestDebuggerNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-selected-test-debugger and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaSelectedTestDebuggerAppImageNativeGui = {
  ...javaSelectedTestDebuggerNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};
const javaFailedTestDebuggerNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-failed-test-debugger and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaFailedTestDebuggerAppImageNativeGui = {
  ...javaFailedTestDebuggerNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};
const javaMavenFailedTestDebuggerAppImageNativeGui = {
  ...javaFailedTestDebuggerAppImageNativeGui,
  tags: `${javaFailedTestDebuggerAppImageNativeGui.tags} and @native-java-maven-failed-test-debugger`,
};
const javaFrameworkTestDebuggerNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-framework-test-debugger and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaMavenFailsafeContextNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-maven-failsafe-context and not @native-java-maven-test-jvm-selection and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaMavenFailsafeContextAppImageNativeGui = {
  ...javaMavenFailsafeContextNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};
const javaMavenTestJvmSelectionAppImageNativeGui = {
  ...javaMavenFailsafeContextAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-maven-test-jvm-selection and @desktop and @native-gui and not @web",
};
const javaGradleKotlinDslNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-gradle-kotlin-dsl and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectDiscoveryNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-project-discovery and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectCoverageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-project-coverage and not @native-java-gradle-multimodule-coverage and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectGradleMultimoduleCoverageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-gradle-multimodule-coverage and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectCoverageAppImageNativeGui = {
  ...javaProjectCoverageNativeGui,
  tags: `(${javaProjectCoverageNativeGui.tags}) or (${javaProjectGradleMultimoduleCoverageNativeGui.tags})`,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaProjectTestRerunNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-project-test-rerun and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectJupiterTestsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-project-jupiter-tests and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectTestNgTestsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-project-testng-tests and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectMixedTestEnginesNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-project-mixed-engines and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectTestWorkflowsAppImageNativeGui = {
  ...common,
  tags: [
    javaProjectJupiterTestsNativeGui,
    javaProjectTestNgTestsNativeGui,
    javaProjectMixedTestEnginesNativeGui,
    javaProjectTestRerunNativeGui,
    javaFrameworkTestDebuggerNativeGui,
  ].map(({ tags }) => `(${tags})`).join(" or "),
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaMavenProjectTestScopeAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-maven-project-test-scope and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
  failFast: true,
};

const javaMavenAggregatorDiscoveryAppImageNativeGui = {
  ...common,
  tags: `${javaTestDiscoveryNativeGui.tags} and @native-java-maven-aggregator-discovery`,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaGradleBatchCleanupNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-gradle-batch-cleanup and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaBatchCleanupNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-batch-cleanup and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaConstructorSignatureNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-constructor-signature-basic and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaConstructorSignatureVariantsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-constructor-signature-variants and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaConstructorReferencesNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-constructor-reference-signature and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaConstructorDelegationNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-constructor-delegation-basic and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaConstructorDelegationVariantsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-constructor-delegation-variants and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaConstructorRefactoringAppImageNativeGui = {
  ...common,
  tags: [
    javaConstructorSignatureNativeGui,
    javaConstructorSignatureVariantsNativeGui,
    javaConstructorReferencesNativeGui,
    javaConstructorDelegationNativeGui,
    javaConstructorDelegationVariantsNativeGui,
  ].map(({ tags }) => `(${tags})`).join(" or "),
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaProjectMavenCommandsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-project-commands-maven and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaProjectGradleCommandsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-project-commands-gradle and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaFieldTypeNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-field-type-change and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaFieldTypeAppImageNativeGui = {
  ...javaFieldTypeNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaGradleModuleRenameGroovyNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-gradle-module-rename-groovy and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaGradleModuleRenameKotlinNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-gradle-module-rename-kotlin and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaModuleRenameAppImageNativeGui = {
  ...common,
  tags: [javaMavenModuleRenameNativeGui, javaGradleModuleRenameGroovyNativeGui, javaGradleModuleRenameKotlinNativeGui]
    .map(({ tags }) => `(${tags})`).join(" or "),
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaGradleModuleRenameInboundAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-gradle-module-rename-inbound and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaGradleApplicationModuleRenameAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-gradle-module-rename-application-inbound and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaConstructorSelectionNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-constructor-selection-refusal and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaFunctionalReferencesNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-functional-reference-signature and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaFunctionalReferencesAppImageNativeGui = {
  ...javaFunctionalReferencesNativeGui,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and (@native-java-functional-reference-signature or @native-java-bound-reference-signature) and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaSignatureHierarchyNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-signature-hierarchy-variants and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaSdkRefactoringNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-saved-refactoring and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaJpqlReviewNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-jpql-review and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaJpqlReviewAppImageNativeGui = {
  ...javaJpqlReviewNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaJpqlOpaqueResourceAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-jpql-opaque-resource and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaJpqlManagedAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-jpql-managed and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaJpqlNamedQueryAppImageNativeGui = {
  ...javaJpqlManagedAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-jpql-named-query and @desktop and @native-gui and not @web",
};

const javaSdkFormatterProfileNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-sdk-formatter-profile and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaSavedFileRefactoringAppImageNativeGui = {
  ...javaSdkFormatterProfileNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaCleanupAppImageNativeGui = {
  ...common,
  tags: [javaSdkFormatterProfileNativeGui, javaBatchCleanupNativeGui, javaGradleBatchCleanupNativeGui]
    .map(({ tags }) => `(${tags})`).join(" or "),
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaCleanupGroupSelectionAppImageNativeGui = {
  ...javaCleanupAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-batch-group-selection and @desktop and @native-gui and not @web",
};
const javaOrderedCleanupAppImageNativeGui = {
  ...javaCleanupAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-ordered-cleanup and @desktop and @native-gui and not @web",
};
const javaOrderedCleanupProjectStyleAppImageNativeGui = {
  ...javaCleanupAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-ordered-cleanup-project-style and @desktop and @native-gui and not @web",
};

const javaBatchFormatterProfileAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-batch-formatter-profile and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaExtractMethodNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-extract-method and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaExtractVariableNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-extract-variable and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaInlineRefactoringsNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-inline-refactorings and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaInlineRefactoringsAppImageNativeGui = {
  ...javaInlineRefactoringsNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaGradleInlineMethodAppImageNativeGui = {
  ...javaInlineRefactoringsAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-gradle-inline-method and @desktop and @native-gui and not @web",
};
const javaInlineMethodUpgradeAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-inline-method-upgrade and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaParameterObjectAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-parameter-object and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaExtractDelegateAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-extract-delegate and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaInlineVariableNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-inline-variable and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaInlineConstantNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-inline-constant and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaExtractParameterNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-extract-parameter and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaExtractFieldNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-extract-field and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaExtractVariableInitializerNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-extract-variable-initializer and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaExtractExpressionAppImageNativeGui = {
  ...common,
  tags: [
    "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-extract-constant and @desktop and @native-gui and not @web",
    javaExtractVariableNativeGui.tags,
    javaExtractVariableInitializerNativeGui.tags,
    javaExtractParameterNativeGui.tags,
    javaExtractFieldNativeGui.tags,
  ].map((tags) => `(${tags})`).join(" or "),
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaCursorParameterReorderNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-cursor-parameter-reorder and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaCursorParameterRenameNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-cursor-parameter-rename and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaPublicParameterReorderRefusalNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-public-parameter-reorder-refusal and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaMakeStaticNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-make-static and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaMakePublicNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-make-public and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaRefactorKitLspNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-lsp-refactoring and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaLspFieldReviewAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-lsp-field-review and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaExtractInterfaceNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-extract-interface and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaExtractSuperclassNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-extract-superclass and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaMoveMemberNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-move-member and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaPullUpMemberNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-pull-up-member and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaPushDownMemberNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-push-down-member and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaEncapsulateFieldNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-encapsulate-field and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaMemberRefactoringAppImageNativeGui = {
  ...common,
  tags: [
    javaExtractInterfaceNativeGui,
    javaExtractSuperclassNativeGui,
    javaMoveMemberNativeGui,
    javaPullUpMemberNativeGui,
    javaPushDownMemberNativeGui,
    javaEncapsulateFieldNativeGui,
  ].map(({ tags }) => `(${tags})`).join(" or "),
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaCursorParameterAdditionNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and (@native-java-cursor-parameter-addition or @native-java-signature-hierarchy) and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaCursorParameterTypeChangeNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-cursor-parameter-type-change and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaParameterTypeAppImageNativeGui = {
  ...javaCursorParameterTypeChangeNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaCursorParameterRemovalNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-cursor-parameter-removal and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaDraftRefactoringNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-draft-refactoring and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaDraftImportsRenameNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-draft-imports-rename and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaDraftLocalRenameNativeGui = {
  ...javaDraftRefactoringNativeGui,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-draft-local-rename and @desktop and @native-gui and not @web",
};

const javaProjectModelClassRefactoringNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-project-model-class-refactoring and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const httpRequestFilesNativeGui = {
  ...common,
  tags: "@REQ-IDE-HTTP-CLIENT-001 and @http-request-files and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const httpRequestFilesAppImageNativeGui = {
  ...httpRequestFilesNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const httpOAuthAuthorizationNativeGui = {
  ...common,
  tags: "@REQ-IDE-HTTP-CLIENT-001 and @http-oauth-browser and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const httpClientNativeGui = {
  ...common,
  tags: "@REQ-IDE-HTTP-CLIENT-001 and @http-client-native and not @http-request-files and not @http-oauth-browser and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const httpClientWorkbenchAppImageNativeGui = {
  ...httpClientNativeGui,
  tags: "@REQ-IDE-HTTP-CLIENT-001 and @http-workbench-continuity and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaProjectContextGitBranchNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-git-branch-context and not @native-gradle-git-branch-context and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaGradleProjectContextGitBranchNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-gradle-git-branch-context and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectContextGitRebaseNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-java-git-rebase-context and not @native-gradle-git-rebase-context and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaGradleProjectContextGitRebaseNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-PROJECT-CONTEXT-NATIVE-001 and @native-gradle-git-rebase-context and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const gitBranchDeletionNativeGui = {
 ...common,
 tags: "@REQ-IDE-GIT-SOURCE-CONTROL-001 and @native-git-branch-deletion and @desktop and @native-gui and not @web",
 worldParameters: targets.desktopTauriWebdriver,
};
const gitHistoryNativeGui = {
  ...common,
  tags: "@REQ-IDE-GIT-SOURCE-CONTROL-001 and @native-git-history and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const gitWorkspaceNativeGui = {
  ...common,
  tags: "@REQ-IDE-GIT-SOURCE-CONTROL-001 and not @native-git-history and not @native-git-branch-deletion and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaDatabasePlansNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-DATABASE-001 and @native-java-database-plans and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaDatabasePlansAppImageNativeGui = {
  ...javaDatabasePlansNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaSqliteDatabasePlansAppImageNativeGui = {
  ...javaDatabasePlansAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-DATABASE-001 and @native-java-sqlite-plans and @desktop and @native-gui and not @web",
};
const javaPostgresqlDatabasePlansAppImageNativeGui = {
  ...javaDatabasePlansAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-DATABASE-001 and @native-java-postgresql-plans and @desktop and @native-gui and not @web",
};
const javaDatabaseSavepointsAppImageNativeGui = {
  ...javaDatabasePlansAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-DATABASE-001 and @native-java-database-savepoints and @desktop and @native-gui and not @web",
};
const javaDatabaseIndexesAppImageNativeGui = {
  ...javaDatabasePlansAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-DATABASE-001 and @native-java-database-indexes and @desktop and @native-gui and not @web",
};
const javaDatabaseNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-DATABASE-001 and @java-database-native and not @native-java-database-plans and not @native-java-sqlite-plans and not @native-java-postgresql-plans and not @native-java-database-savepoints and not @native-java-database-indexes and not @local-valkey-key-browser and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaDatabaseWorkbenchAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-DATABASE-001 and @database-workbench-catalog and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaDatabaseStopAppImageNativeGui = {
  ...javaDatabaseWorkbenchAppImageNativeGui,
  tags: `${javaDatabaseWorkbenchAppImageNativeGui.tags} and @database-workbench-stop`,
};
const localKeyBrowserAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-DATABASE-KEY-VALUE-001 and @local-valkey-key-browser and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const localRedisBrowserAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-DATABASE-KEY-VALUE-001 and @local-redis-key-browser and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const localMongoBrowserAppImageNativeGui = {
  ...common,
  tags: "@local-mongo-browser and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaDatabaseTransactionAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-DATABASE-001 and @database-workbench-transaction and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaProjectModelPackageMoveNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-project-model-package-refactoring and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectModelPackageMoveCommandPaletteNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-project-model-package-refactoring-command-palette and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaGradleProjectModelPackageMoveNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-gradle-project-model-package-refactoring and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectModelPackageMoveAppImageNativeGui = {
  ...common,
  tags: [
    javaProjectModelPackageMoveNativeGui,
    javaProjectModelPackageMoveCommandPaletteNativeGui,
    javaGradleProjectModelPackageMoveNativeGui,
  ].map(({ tags }) => `(${tags})`).join(" or "),
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaNamedModulePackageMoveAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-jpms-package-move and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaNamedModulePackageReviewOnlyAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-jpms-package-review-only and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaNamedModulePackageCompilerRefusalAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-jpms-compiler-refusal and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaGradleProjectModelClassRefactoringNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-gradle-project-model-class-refactoring and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectModelClassRefactoringAppImageNativeGui = {
  ...common,
  tags: `(${javaProjectModelClassRefactoringNativeGui.tags}) or (${javaGradleProjectModelClassRefactoringNativeGui.tags})`,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaSafeDeleteTabReconciliationAppImageNativeGui = {
  ...javaProjectModelClassRefactoringAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-safe-delete-tab-reconciliation and @desktop and @native-gui and not @web",
};
const javaGradleCrossModuleClassMoveAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-gradle-cross-module-class-move and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaReferenceDevelopmentAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-reference-development and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaGradleClassMoveRecoveryAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-gradle-class-move-recovery and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaProjectModelSourceRootRefactoringNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-project-model-source-root-refactoring and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaProjectModelSourceRootRefactoringAppImageNativeGui = {
  ...javaProjectModelSourceRootRefactoringNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaDraftRecoveryNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-draft-restart and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaGradleDraftRecoveryAppImageNativeGui = {
  ...common,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-gradle-draft-restart and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaDraftMemberRenameAppImageNativeGui = {
  ...javaDraftRefactoringNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaDraftLocalRenameAppImageNativeGui = {
  ...javaDraftLocalRenameNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaSignatureInspectionAppImageNativeGui = {
  ...javaDraftLocalRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-signature-inspection and @desktop and @native-gui and not @web",
};
const javaStaticMemberCompletionAppImageNativeGui = {
  ...javaSignatureInspectionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-STATIC-COMPLETION-001 and @maven and @desktop and @native-gui and not @web",
};
const javaGradleStaticMemberCompletionAppImageNativeGui = {
  ...javaStaticMemberCompletionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-STATIC-COMPLETION-001 and @gradle and @desktop and @native-gui and not @web",
};
const javaEditorAssistanceSwitchingAppImageNativeGui = {
  ...javaStaticMemberCompletionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-STATIC-COMPLETION-001 and @native-java-assistance-switching and @desktop and @native-gui and not @web",
};
const javaMavenStaticCompletionRecoveryAppImageNativeGui = {
  ...javaStaticMemberCompletionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-STATIC-COMPLETION-001 and @native-java-maven-completion-recovery and @desktop and @native-gui and not @web",
};
const javaOpenSignatureInspectionAppImageNativeGui = {
  ...javaSignatureInspectionAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-open-signature-inspection and @desktop and @native-gui and not @web",
};
const javaUnifiedRenameAppImageNativeGui = {
  ...javaDraftLocalRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-unified-rename and @desktop and @native-gui and not @web",
};
const javaUnifiedRenameRaceAppImageNativeGui = {
  ...javaDraftLocalRenameAppImageNativeGui,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-unified-rename-race and @desktop and @native-gui and not @web",
};
const javaDraftRefactoringAppImageNativeGui = {
  ...javaDraftRefactoringNativeGui,
  tags: [javaDraftRefactoringNativeGui, javaDraftImportsRenameNativeGui, javaDraftRecoveryNativeGui]
    .map(({ tags }) => `(${tags})`).join(" or "),
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaMethodRefactoringAppImageNativeGui = {
  ...javaExtractMethodNativeGui,
  tags: [javaExtractMethodNativeGui, javaCursorParameterReorderNativeGui,
    javaPublicParameterReorderRefusalNativeGui, javaSignatureHierarchyNativeGui,
    javaCursorParameterRenameNativeGui, javaCursorParameterAdditionNativeGui,
    javaCursorParameterRemovalNativeGui, javaCursorParameterTypeChangeNativeGui]
    .map(({ tags }) => `(${tags})`).join(" or "),
  worldParameters: targets.desktopTauriAppImageWebdriver,
};
const javaGradleExtractMethodAppImageNativeGui = {
  ...javaExtractMethodNativeGui,
  tags: "@REQ-IDE-JAVA-SDK-REFACTORING-NATIVE-001 and @native-java-gradle-extract-method and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const desktopLayoutNativeGui = {
  ...common,
  tags: "@REQ-LAYOUT-DESKTOP-001 and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const xcom2MachineSettingsTauriHarness = {
  ...common,
  tags: "@REQ-XCOM2-MACHINE-SETTINGS-001",
  worldParameters: targets.desktopTauriHarness,
};

const xcom2ProjectFoundryTauriHarness = {
  ...common,
  tags: "@REQ-XCOM2-PROJECT-FOUNDRY-001",
  worldParameters: targets.desktopTauriHarness,
};

const xcom2ProjectBuildRecipeTauriHarness = {
  ...common,
  tags: "@REQ-XCOM2-PROJECT-BUILD-RECIPE-001",
  worldParameters: targets.desktopTauriHarness,
};

const piWorkspaceAgentTauriHarness = {
  ...common,
  tags: "@REQ-PI-WORKSPACE-AGENT-001 and not @native-real-pi",
  worldParameters: targets.desktopTauriHarness,
};

// Focused Java language service characterization profile (REQ-IDE-JAVA-LANGUAGE-001).
// Runner-neutral: paths limited to the single java-language-service.feature source, so
// no competing feature source is exercised. Deterministic desktop/tauri-harness evidence
// mirrors the throwaway tmp/java-language.cucumber.js payload verified GREEN by
// ts-story-driven; this permanent profile replaces that throwaway config.
const javaLanguageServiceTauriHarness = {
  paths: ["features/workspace/java-language-service.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
  tags: "@REQ-IDE-JAVA-LANGUAGE-001 and not @native-gui",
  worldParameters: targets.desktopTauriHarness,
};

const javaLanguageIntelligenceNativeGui = {
  paths: ["features/workspace/java-language-service.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
  tags: "@REQ-IDE-JAVA-LANGUAGE-001 and @native-java-language-intelligence and not @native-java27-preview and not @native-java26-preview and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java26PreviewImportNativeGui = {
  paths: ["features/workspace/java-language-service.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
  tags: "@REQ-IDE-JAVA-LANGUAGE-001 and @native-java26-preview and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const java27PreviewImportNativeGui = {
  paths: ["features/workspace/java-language-service.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
  tags: "@REQ-IDE-JAVA-LANGUAGE-001 and @native-java27-preview and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};
const javaPreviewCompatibilityNativeGui = {
  ...java26PreviewImportNativeGui,
  tags: "@REQ-IDE-JAVA-LANGUAGE-001 and @native-java-preview-incompatible and @desktop and @native-gui and not @web",
};
const javaJdtlsRuntimePreferenceNativeGui = {
  ...javaLanguageIntelligenceNativeGui,
  tags: "@REQ-IDE-JAVA-LANGUAGE-001 and @native-java-jdtls-runtime-preference and @desktop and @native-gui and not @web",
};
const javaJdtlsCompatiblePathAppImageNativeGui = {
  ...javaLanguageIntelligenceNativeGui,
  tags: "@REQ-IDE-JAVA-LANGUAGE-001 and @native-java-jdtls-compatible-path and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaLanguageIntelligenceCoreNativeGui = {
  paths: ["features/workspace/java-language-service.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
  tags: "@REQ-IDE-JAVA-LANGUAGE-001 and @native-java-language-intelligence and not @native-java-search-everywhere and not @native-java27-preview and not @native-java26-preview and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaLanguageIntelligenceAppImageNativeGui = {
  paths: ["features/workspace/java-language-service.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
  tags: "@REQ-IDE-JAVA-LANGUAGE-001 and (@native-java-language-intelligence or @native-java-templates) and not @native-java-search-everywhere and not @native-java27-preview and not @native-java26-preview and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaApplicationInputAppImageNativeGui = {
  ...javaApplicationInputNativeGui,
  failFast: true,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const javaTemplatesNativeGui = {
  paths: ["features/workspace/java-language-service.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
  tags: "@REQ-IDE-JAVA-LANGUAGE-001 and @native-java-templates and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const javaSearchEverywhereNativeGui = {
  paths: ["features/workspace/java-language-service.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
  tags: "@REQ-IDE-JAVA-LANGUAGE-001 and @native-java-search-everywhere and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

// Focused RefactorKit Java refactoring characterization profile (REQ-IDE-REFACTORKIT-JAVA-REFACTORING-001).
// Runner-neutral: paths limited to the single java-refactoring.feature source, so no competing feature
// source is exercised. Deterministic desktop/tauri-harness evidence mirrors the throwaway
// tmp/refactorkit-java-refactoring.cucumber.cjs payload verified GREEN by ts-story-driven; this permanent
// profile replaces that throwaway config. Support drivers plus the full steps glob (which includes
// shared-operational.steps.ts) are imported, and the focused tag scope disambiguates shared step wording.
const refactorKitJavaRefactoringTauriHarness = {
  paths: ["features/refactorkit/java-refactoring.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
  tags: "@REQ-IDE-REFACTORKIT-JAVA-REFACTORING-001",
  worldParameters: targets.desktopTauriHarness,
};

// Focused RefactorKit engine-integration characterization profile (REQ-IDE-REFACTORKIT-ENGINE-INTEGRATION-001).
// Runner-neutral: paths limited to the single engine-integration.feature source, so no competing feature
// source is exercised. Deterministic desktop/tauri-harness evidence mirrors the throwaway
// tmp/refactorkit-engine-integration.cucumber.cjs payload verified GREEN by ts-story-driven; this permanent
// profile replaces that throwaway config. Support drivers plus the full steps glob (which includes
// shared-operational.steps.ts) are imported, and the focused tag scope disambiguates shared step wording.
const refactorKitEngineIntegrationTauriHarness = {
  paths: ["features/refactorkit/engine-integration.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
  tags: "@REQ-IDE-REFACTORKIT-ENGINE-INTEGRATION-001",
  worldParameters: targets.desktopTauriHarness,
};

// Focused RefactorKit Java-navigation characterization profile (REQ-IDE-JAVA-NAVIGATION-001).
// Runner-neutral: paths limited to the single java-navigation.feature source, so no competing
// feature source is exercised. Deterministic desktop/tauri-harness evidence mirrors the
// refactorKitEngineIntegrationTauriHarness pattern. Support drivers plus the full steps glob
// (which includes shared-operational.steps.ts) are imported, and the focused tag scope
// disambiguates shared step wording.
const refactorKitJavaNavigationTauriHarness = {
  paths: ["features/refactorkit/java-navigation.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
  tags: "@REQ-IDE-JAVA-NAVIGATION-001",
  worldParameters: targets.desktopTauriHarness,
};

// Focused RefactorKit Java project-model characterization profile (REQ-IDE-JAVA-PROJECT-MODEL-001).
// Runner-neutral: paths limited to the single java-project-model.feature source, so no competing
// feature source is exercised. Deterministic desktop/tauri-harness evidence mirrors the
// refactorKitJavaNavigationTauriHarness pattern. Support drivers plus the full steps glob
// (which includes shared-operational.steps.ts) are imported, and the focused tag scope
// disambiguates shared step wording.
const refactorKitJavaProjectModelTauriHarness = {
  paths: ["features/refactorkit/java-project-model.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
  tags: "@REQ-IDE-JAVA-PROJECT-MODEL-001",
  worldParameters: targets.desktopTauriHarness,
};

// Focused RefactorKit Java build/run characterization profile (REQ-IDE-JAVA-BUILD-RUN-DEBUG-001).
// Runner-neutral: paths limited to the single java-build-run.feature source, so no competing
// feature source is exercised. Deterministic desktop/tauri-harness evidence mirrors the
// refactorKitJavaProjectModelTauriHarness pattern. Support drivers plus the full steps glob
// (which includes shared-operational.steps.ts) are imported, and the focused tag scope
// disambiguates shared step wording.
const refactorKitJavaBuildRunTauriHarness = {
  paths: ["features/refactorkit/java-build-run.feature"],
  import: ["tests/story/support/**/*.ts", "tests/story/steps/**/*.ts"],
  format: ["progress"],
  strict: true,
  tags: "@REQ-IDE-JAVA-BUILD-RUN-DEBUG-001",
  worldParameters: targets.desktopTauriHarness,
};

const idePackagingTauriHarness = {
  ...common,
  tags: "@REQ-IDE-PACKAGING-001",
  worldParameters: targets.idePackagingTauriHarness,
};

const piWorkspaceAgentNativeGui = {
  ...common,
  tags: "@REQ-PI-WORKSPACE-AGENT-001 and @desktop and @native-gui and not @web and not @native-real-pi",
  worldParameters: targets.desktopTauriWebdriver,
};

const piWorkspaceAgentAppImageNativeGui = {
  ...piWorkspaceAgentNativeGui,
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const piRealAgentAppImageNativeGui = {
  ...common,
  tags: "@REQ-PI-WORKSPACE-AGENT-001 and @native-real-pi and not @native-synthetic-lie and not @native-inference-lie",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const piSyntheticLieAppImageNativeGui = {
  ...common,
  tags: "@REQ-PI-WORKSPACE-AGENT-001 and @native-synthetic-lie",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const piInferenceLieAppImageNativeGui = {
  ...common,
  tags: "@REQ-PI-WORKSPACE-AGENT-001 and @native-inference-lie",
  worldParameters: targets.desktopTauriAppImageWebdriver,
};

const xcom2ProjectFoundryApplyTauriHarness = {
  ...common,
  tags: "@REQ-XCOM2-PROJECT-FOUNDRY-002",
  worldParameters: targets.desktopTauriHarness,
};

const xcom2ProjectFoundryDestinationConflictTauriHarness = {
  ...common,
  tags: "@REQ-XCOM2-PROJECT-FOUNDRY-003",
  worldParameters: targets.desktopTauriHarness,
};

const xcom2ProjectFoundryVerifiedCleanupTauriHarness = {
  ...common,
  tags: "@REQ-XCOM2-PROJECT-FOUNDRY-004",
  worldParameters: targets.desktopTauriHarness,
};

const xcom2MachineSettingsMissingSteamNativeGui = {
  ...common,
  tags: "@REQ-XCOM2-MACHINE-SETTINGS-MISSING-STEAM-001 and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const xcom2ModuleActivationNativeGui = {
  ...common,
  tags: "@REQ-XCOM2-MODULE-ACTIVATION-001 and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const xcom2ModuleConfigurationActivationNativeGui = {
  ...common,
  tags: "@REQ-XCOM2-MODULE-CONFIGURATION-ACTIVATION-001 and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const xcom2ModuleConfigurationDiagnosticsNativeGui = {
  ...common,
  tags: "@REQ-XCOM2-MODULE-CONFIGURATION-DIAGNOSTICS-001 and @desktop and @native-gui and not @web",
  worldParameters: targets.desktopTauriWebdriver,
};

const web = {
  ...common,
  tags: "@web and not @desktop",
  worldParameters: targets.web,
};

const desktop = {
  ...common,
  tags: "@desktop and not @web",
  worldParameters: targets.desktop,
};

export {
  defaultProfile as default,
  declaredDiscovery,
  implementedDiscovery,
  implementedWeb,
  implementedDesktop,
  implementedDesktopTauriHarness,
  implementedDesktopTauriWebdriver,
  desktopTauriWebdriver,
  desktopFileOpenNativeGui,
  desktopFileOpenAppImageNativeGui,
  workspaceSwitcherAppImageNativeGui,
  workspaceFolderOpenAppImageNativeGui,
  workspaceCloneAppImageNativeGui,
  xcom2UnrealScriptEditorNativeGui,
  xcom2UnrealScriptEditorAppImageNativeGui,
  editorPathIdentityAppImageNativeGui,
  javaSourceFileCreationNativeGui,
  javaLargePackageAppImageNativeGui,
  desktopStartupResponsivenessNativeGui,
  editorRecoveryNativeGui,
  editorBufferReviewAppImageNativeGui,
  editorAppImageReplacementNativeGui,
  editorDiskComparisonNativeGui,
  editorDiskComparisonFormatRaceNativeGui,
  editorDiskComparisonFormatRaceAppImageNativeGui,
  editorExternalChangesNativeGui,
  editorRecoveryHistoryNativeGui,
  editorRecoveryFailuresNativeGui,
  editorRecoveryCapacityCorruptionNativeGui,
  editorStorageFullNativeGui,
  editorCloseGuardsNativeGui,
  javaExecutionNativeGui,
  javaFlightRecorderNativeGui,
  javaFlightRecorderAppImageNativeGui,
  javaBuildToolsNativeGui,
  javaFailsafeReactorNativeGui,
  javaFailsafeReactorAppImageNativeGui,
  javaDebuggerNativeGui,
  javaDebuggerAppImageNativeGui,
  workspaceTerminalNativeGui,
  workspaceTerminalAppImageNativeGui,
  workspaceTerminalRecoveryAppImageNativeGui,
  workspaceAgentWorkbenchAppImageNativeGui,
  workspaceAgentConversationHistoryAppImageNativeGui,
  workspaceAgentConversationFollowUpAppImageNativeGui,
  workspaceAgentConversationStartAppImageNativeGui,
  workspaceMultipleHarnessesAppImageNativeGui,
  workspaceLocalModelTerminalAppImageNativeGui,
  workspaceLocalModelPresetsAppImageNativeGui,
  desktopAppearanceAppImageNativeGui,
  desktopPanelLayoutPreferencesAppImageNativeGui,
  desktopWorkbenchKeymapAppImageNativeGui,
  workspaceCodexTerminalAppImageNativeGui,
  javaJdiDebuggerNativeGui,
  javaJdiDebuggerAppImageNativeGui,
  javaJdiRunToCursorNativeGui,
  javaClassChangeReviewNativeGui,
  javaDropFrameNativeGui,
  javaRestartExecutionNativeGui,
  javaExecutionCommandsNativeGui,
  javaTestJvmNativeGui,
  javaCoverageNativeGui,
  javaCoverageAppImageNativeGui,
  javaConditionalDebuggerNativeGui,
  javaConditionalDebuggerAppImageNativeGui,
  javaExceptionBreakpointsNativeGui,
  javaAttachDebuggerNativeGui,
  javaFileOperationsNativeGui,
  javaTestDiscoveryNativeGui,
  javaTestNgDiscoveryNativeGui,
  javaJupiterTestExecutionNativeGui,
  javaTestNgTestExecutionNativeGui,
  javaPlainJdkTestNgNativeGui,
  javaPlainJdkTestNgAppImageNativeGui,
  javaWorkingDirectoryNativeGui,
  java8MavenRunNativeGui,
  java8MavenRunAppImageNativeGui,
  javaApplicationInputNativeGui,
  javaCompilerAndSourceCreationAppImageNativeGui,
  javaCursorNavigationNativeGui,
  javaCursorNavigationAppImageNativeGui,
  javaSavedSymbolsAppImageNativeGui,
  javaGradleSavedSymbolsAppImageNativeGui,
  javaClosedOverlayNavigationAppImageNativeGui,
  javaOverlayDefinitionCancellationAppImageNativeGui,
  javaCodeActionsNativeGui,
  javaOnTypeFormattingNativeGui,
  javaJavadocNativeGui,
  javaLanguageResponsivenessNativeGui,
  javaLanguageResponsivenessAppImageNativeGui,
  javaOrganizeImportsNativeGui,
  javaFormatterProfileNativeGui,
  javaLocalRenameNativeGui,
  javaParameterRenameNativeGui,
  javaCrossFileRenameNativeGui,
  javaSemanticTypeRenameNativeGui,
  javaMultiDocumentCodeActionNativeGui,
  javaTryCatchCodeActionNativeGui,
  javaLibraryNavigationNativeGui,
  javaModularLibraryNavigationNativeGui,
  javaPlatformSourceNativeGui,
  javaProjectContextNativeGui,
  javaDependencyCyclesAppImageNativeGui,
  javaDependencyCycleCancellationAppImageNativeGui,
  javaModuleRelationshipsAppImageNativeGui,
  javaReferenceBackendNativeGui,
  javaReferenceBackendAppImageNativeGui,
  javaCompactSourceNativeGui,
  javaGradleCompactSourceNativeGui,
  javaNamedModuleSourceCreationNativeGui,
  javaGradleProjectModelNativeGui,
  javaGradleJpmsV5NativeGui,
  javaMavenJpmsV5NativeGui,
  javaGradlePreviewNativeGui,
  javaMavenModuleRenameNativeGui,
  javaMavenModuleCreateNativeGui,
  javaGradleModuleCreateNativeGui,
  javaModuleCreationAppImageNativeGui,
  javaProjectTestTemplatesNativeGui,
  javaProjectTestTemplatesGradleNativeGui,
  javaProjectScaffoldNativeGui,
  kotlinJvmScaffoldNativeGui,
  kotlinJvmScaffoldRunNativeGui,
  kotlinJvmScaffoldRunAppImageNativeGui,
  javaSpringBootStarterAppImageNativeGui,
  javaSpringBootGradleStarterAppImageNativeGui,
  java26ScaffoldNativeGui,
  java26ScaffoldAppImageNativeGui,
  java26ScaffoldBuildNativeGui,
  java26ScaffoldWrapperBuildAppImageNativeGui,
  java27ScaffoldWrapperBuildAppImageNativeGui,
  javaUnsupportedReleaseContextNativeGui,
  java26ProjectContextNativeGui,
  java26ProjectContextAppImageNativeGui,
  java26MavenContextNativeGui,
  java26GradleContextNativeGui,
  java27ProjectContextNativeGui,
  java27ProjectContextAppImageNativeGui,
  java27GradleContextNativeGui,
  java27MavenContextNativeGui,
  java27PreviewSourceOwnershipNativeGui,
  java27V7OwnerOnlySourceOwnershipNativeGui,
  java27V7JdtlsDefinitionNativeGui,
  javaProjectTextSearchNativeGui,
  typeScriptSymbolNavigationNativeGui,
  typeScriptSymbolNavigationAppImageNativeGui,
  cSymbolNavigationNativeGui,
  cSymbolNavigationAppImageNativeGui,
  cIndependentMethodCatalogAppImageNativeGui,
  cCursorNavigationAppImageNativeGui,
  cCursorFeedbackAppImageNativeGui,
  cParallelReferenceFamilyAppImageNativeGui,
  mixedCTypeScriptNavigationAppImageNativeGui,
  cLegacyRenameAppImageNativeGui,
  cManagedRenameAppImageNativeGui,
  javaEntryPointsNativeGui,
  javaDeclaredProjectNativeGui,
  javaDeclaredProjectTestsNativeGui,
  javaEditorDiagnosticsNativeGui,
  javaEditorDiagnosticsAppImageNativeGui,
  java26EditorDiagnosticsNativeGui,
  java26TestSourceEditorDiagnosticsNativeGui,
  java26EditorDiagnosticsAppImageNativeGui,
  javaGradleEditorDiagnosticsNativeGui,
  javaMultiModuleEditorDiagnosticsNativeGui,
  javaTestSourceEditorDiagnosticsNativeGui,
  javaMetadataOnlyEditorDiagnosticsNativeGui,
  javaExternalSourceEditorDiagnosticsNativeGui,
  javaProjectExecutionNativeGui,
  javaGradleDiagnosticsNativeGui,
  javaGradleDiagnosticsAppImageNativeGui,
  javaMavenPreparationAppImageNativeGui,
  javaProjectWorkingDirectoryNativeGui,
  javaProjectWorkingDirectoryAppImageNativeGui,
  javaProjectWrapperNativeGui,
  javaProjectCustomOutputNativeGui,
  javaProjectDebuggerNativeGui,
  javaProjectDebuggerAppImageNativeGui,
  javaProjectExecutionAndDebuggerAppImageNativeGui,
  javaGradleProjectExecutionNativeGui,
  javaGradleMixedJvmNativeGui,
  javaGradleKotlinDefinitionNativeGui,
  javaGradleKotlinDefinitionAppImageNativeGui,
  kotlinGradleReadsAppImageNativeGui,
  kotlinMavenReadsAppImageNativeGui,
  kotlinBinarySignatureAppImageNativeGui,
  kotlinDependencySourceAppImageNativeGui,
  kotlinAttachedExpressionTypeDefinitionAppImageNativeGui,
  kotlinPlatformExpressionTypeDefinitionAppImageNativeGui,
  refactorKitRuntimeSelectionAppImageNativeGui,
  kotlinDependencySourceCancellationAppImageNativeGui,
  kotlinDependencyPropertyAppImageNativeGui,
  kotlinDependencySuspendAppImageNativeGui,
  kotlinDependencyGenericReceiverAppImageNativeGui,
  kotlinWorkspaceGenericSignatureAppImageNativeGui,
  kotlinTypedHoverAppImageNativeGui,
  kotlinValueHoverAppImageNativeGui,
  kotlinReceiverCompletionAppImageNativeGui,
  kotlinArgumentNameCompletionAppImageNativeGui,
  kotlinConstructorInferenceCompletionAppImageNativeGui,
  kotlinDependencyArgumentCompletionAppImageNativeGui,
  kotlinLexicalCompletionAppImageNativeGui,
  kotlinArithmeticCompletionAppImageNativeGui,
  kotlinTypedArithmeticCompletionAppImageNativeGui,
  kotlinAliasCompletionAppImageNativeGui,
  kotlinObjectAliasNavigationAppImageNativeGui,
  kotlinSavedObjectAliasNavigationAppImageNativeGui,
  kotlinLexicalRenameAppImageNativeGui,
  kotlinPublicJvmRenameAppImageNativeGui,
  kotlinPublicJvmMemberFunctionRenameAppImageNativeGui,
  kotlinPublicJvmExtensionFunctionRenameAppImageNativeGui,
  kotlinPublicJvmFixedNameFunctionRenameAppImageNativeGui,
  kotlinPublicJvmSuspendFunctionRenameAppImageNativeGui,
  kotlinTypeAliasUsagesAppImageNativeGui,
  kotlinTypeAliasDefinitionAppImageNativeGui,
  kotlinGeneratedDataMemberDefinitionAppImageNativeGui,
  kotlinTestToMainGeneratedDataMemberDefinitionAppImageNativeGui,
  kotlinDataClassCopyArgumentReferencesAppImageNativeGui,
  kotlinPublicJvmSuspendExtensionRenameAppImageNativeGui,
  kotlinReciprocalPublicJvmRenameAppImageNativeGui,
  kotlinPublicJvmTypeRenameAppImageNativeGui,
  kotlinPublicJvmPropertyRenameAppImageNativeGui,
  kotlinPublicJvmDependencyPropertyRenameAppImageNativeGui,
  kotlinPublicJvmConstructorArgumentRenameAppImageNativeGui,
  kotlinPublicJvmImportedTypeRenameAppImageNativeGui,
  kotlinPublicJvmAliasedTypeRenameAppImageNativeGui,
  kotlinPublicJvmDependencyFunctionRenameAppImageNativeGui,
  kotlinPublicJvmDependencyTypeRenameAppImageNativeGui,
  kotlinPublicJvmDependencyTypeUsagesAppImageNativeGui,
  kotlinPublicJvmDependencyPropertyNavigationAppImageNativeGui,
  kotlinStandaloneScriptAppImageNativeGui,
  gradleKotlinBuildScriptNavigationAppImageNativeGui,
  gradleKotlinScriptSyntaxAppImageNativeGui,
  kotlinScriptFormatAppImageNativeGui,
  kotlinStandaloneScriptDraftAppImageNativeGui,
  kotlinStandaloneScriptOutlineHoverAppImageNativeGui,
  kotlinStandaloneScriptAssistanceAppImageNativeGui,
  kotlinStandaloneScriptUsagesAppImageNativeGui,
  kotlinStandaloneScriptCallHierarchyAppImageNativeGui,
  kotlinStandaloneScriptTypeNavigationAppImageNativeGui,
  kotlinStandaloneScriptsAppImageNativeGui,
  kotlinStandaloneScriptTypeDeclarationsAppImageNativeGui,
  kotlinExtensionNavigationAppImageNativeGui,
  kotlinSuspendNavigationAppImageNativeGui,
  javaKotlinDependencyPropertyDefinitionAppImageNativeGui,
  javaKotlinJvmStaticDefinitionAppImageNativeGui,
  javaKotlinJvmNameDefinitionAppImageNativeGui,
  javaKotlinJvmNameDraftDefinitionAppImageNativeGui,
  javaKotlinJvmStaticDraftDefinitionAppImageNativeGui,
  javaKotlinJvmStaticMixedDraftDefinitionAppImageNativeGui,
  javaDraftKotlinJvmStaticUsagesAppImageNativeGui,
  kotlinSavedJavaDraftJvmStaticUsagesAppImageNativeGui,
  kotlinJavaMixedDraftJvmStaticUsagesAppImageNativeGui,
  kotlinJavaMethodDefinitionAppImageNativeGui,
  kotlinJavaMethodUsagesAppImageNativeGui,
  javaKotlinMethodUsagesAppImageNativeGui,
  javaMixedDraftKotlinJvmStaticUsagesAppImageNativeGui,
  javaKotlinJvmStaticUsagesAppImageNativeGui,
  javaKotlinJvmNameUsagesAppImageNativeGui,
  javaKotlinJvmNameDraftUsagesAppImageNativeGui,
  kotlinDraftSavedJavaJvmStaticUsagesAppImageNativeGui,
  kotlinUpstreamKotlinTypeDefinitionAppImageNativeGui,
  kotlinCrossModuleDraftDiagnosticsAppImageNativeGui,
  kotlinCrossModuleDraftCompletionAppImageNativeGui,
  kotlinCrossModuleDraftCallAssistanceAppImageNativeGui,
  kotlinCrossModuleDraftImportAppImageNativeGui,
  kotlinCrossModuleDraftDefinitionAppImageNativeGui,
  kotlinDraftSavedUpstreamDefinitionAppImageNativeGui,
  kotlinDraftUpstreamTypeDefinitionAppImageNativeGui,
  kotlinTransitiveTypeUsagesAppImageNativeGui,
  kotlinDraftSavedUpstreamJavaDefinitionAppImageNativeGui,
  jvmDownstreamJavaMethodUsagesAppImageNativeGui,
  kotlinJavaDependencyDiagnosticsAppImageNativeGui,
  kotlinWorkspaceDependencyDiagnosticsAppImageNativeGui,
  kotlinUpstreamDraftDiagnosticsAppImageNativeGui,
  kotlinWorkspaceDependencyImportAppImageNativeGui,
  kotlinImportReferenceSitesAppImageNativeGui,
  kotlinImportTopLevelFunctionsAppImageNativeGui,
  kotlinImportExtensionFunctionsAppImageNativeGui,
  kotlinImportCallShapesAppImageNativeGui,
  kotlinImportObjectFunctionsAppImageNativeGui,
  kotlinImportCompanionFunctionsAppImageNativeGui,
  kotlinWorkspaceDependencyJavaImportAppImageNativeGui,
  kotlinImportJavaStaticFunctionsAppImageNativeGui,
  kotlinWorkspaceDependencyCompletionAppImageNativeGui,
  kotlinUpstreamCallAssistanceAppImageNativeGui,
  kotlinUpstreamJavaCallAssistanceAppImageNativeGui,
  kotlinUpstreamJavaDraftDiagnosticsAppImageNativeGui,
  kotlinDraftUsagesAppImageNativeGui,
  kotlinTestDraftUsagesAppImageNativeGui,
  kotlinDraftMemberUsagesAppImageNativeGui,
  kotlinDraftCompanionUsagesAppImageNativeGui,
  kotlinDraftJvmStaticCompanionUsagesAppImageNativeGui,
  kotlinDraftTypeUsagesAppImageNativeGui,
  kotlinDraftPropertyUsagesAppImageNativeGui,
  kotlinDraftMemberPropertyUsagesAppImageNativeGui,
  kotlinDraftConstructorPropertyUsagesAppImageNativeGui,
  kotlinDraftMutablePropertyUsagesAppImageNativeGui,
  kotlinDraftMutableConstructorPropertyUsagesAppImageNativeGui,
  kotlinDraftReadWritePropertyUsagesAppImageNativeGui,
  kotlinDraftReadWriteConstructorPropertyUsagesAppImageNativeGui,
  kotlinDraftReadWriteTopLevelPropertyUsagesAppImageNativeGui,
  kotlinDraftDownstreamTypeUsagesAppImageNativeGui,
  kotlinDraftImplementationsAppImageNativeGui,
  kotlinDraftTypeHierarchyAppImageNativeGui,
  kotlinDraftCallHierarchyAppImageNativeGui,
  kotlinSameSourceSetDraftDefinitionAppImageNativeGui,
  kotlinTestDraftDefinitionAppImageNativeGui,
  kotlinDraftToSavedDefinitionAppImageNativeGui,
  kotlinDraftMemberDefinitionAppImageNativeGui,
  kotlinDraftCompanionDefinitionAppImageNativeGui,
  kotlinDraftJvmStaticCompanionDefinitionAppImageNativeGui,
  kotlinDraftTypeDefinitionAppImageNativeGui,
  kotlinMutableDelegatedPropertyNavigationAppImageNativeGui,
  kotlinDelegatedMemberNavigationAppImageNativeGui,
  kotlinPropertyImportAliasAppImageNativeGui,
  kotlinDelegatedPropertyNavigationAppImageNativeGui,
  kotlinDraftPropertyDefinitionAppImageNativeGui,
  kotlinDraftMemberPropertyDefinitionAppImageNativeGui,
  kotlinDraftConstructorPropertyDefinitionAppImageNativeGui,
  kotlinDraftMutablePropertyDefinitionAppImageNativeGui,
  kotlinDraftMutableConstructorPropertyDefinitionAppImageNativeGui,
  kotlinDraftMutableTopLevelPropertyDefinitionAppImageNativeGui,
  kotlinDraftReadWritePropertyDefinitionAppImageNativeGui,
  kotlinDraftReadWriteConstructorPropertyDefinitionAppImageNativeGui,
  kotlinDraftReadWriteTopLevelPropertyDefinitionAppImageNativeGui,
  kotlinDraftJavaDefinitionAppImageNativeGui,
  kotlinDraftJavaOverlayDefinitionAppImageNativeGui,
  kotlinDraftJavaOverlayUsagesAppImageNativeGui,
  javaDraftJavaMethodUsagesAppImageNativeGui,
  javaSavedJavaMethodUsagesAppImageNativeGui,
  kotlinControlClickDefinitionAppImageNativeGui,
  kotlinTestDraftMainJavaDefinitionAppImageNativeGui,
  kotlinOwningTestJavaNavigationAppImageNativeGui,
  kotlinMixedTestOverloadNavigationAppImageNativeGui,
  kotlinReciprocalTestDraftNavigationAppImageNativeGui,
  javaOwningTestKotlinNavigationAppImageNativeGui,
  kotlinReciprocalTestDiagnosticsAppImageNativeGui,
  kotlinReciprocalTestMissingImportAppImageNativeGui,
  kotlinReciprocalTestSignatureHelpAppImageNativeGui,
  kotlinOrganizeImportsAppImageNativeGui,
  kotlinReviewCapabilitiesAppImageNativeGui,
  kotlinExternalFieldImportsAppImageNativeGui,
  kotlinMissingImportAppImageNativeGui,
  kotlinImportBinaryStaticFunctionsAppImageNativeGui,
  kotlinProjectImportsAppImageNativeGui,
  kotlinMoveAppImageNativeGui,
  kotlinMixedMoveAppImageNativeGui,
  kotlinSafeDeleteAppImageNativeGui,
  kotlinExtractVariableAppImageNativeGui,
  kotlinExtractVariableUnavailableAppImageNativeGui,
  kotlinInlineVariableAppImageNativeGui,
  kotlinInlineMethodProposalAppImageNativeGui,
  kotlinExtractMethodProposalAppImageNativeGui,
  kotlinManagedExtractMethodAppImageNativeGui,
  kotlinManagedInlineMethodAppImageNativeGui,
  kotlinReorderParametersAppImageNativeGui,
  kotlinConstructorReorderAppImageNativeGui,
  kotlinConstructorAddRemoveAppImageNativeGui,
  kotlinSecondaryConstructorEditsAppImageNativeGui,
  kotlinPrivateMemberParameterEditsAppImageNativeGui,
  kotlinPrivateExtensionParameterEditsAppImageNativeGui,
  kotlinPrivateSuspendParameterEditsAppImageNativeGui,
  kotlinPrivateJvmNameParameterEditsAppImageNativeGui,
  kotlinPublicParameterRenameAppImageNativeGui,
  kotlinPublicConstructorParameterRenameAppImageNativeGui,
  kotlinPublicSuspendParameterRenameAppImageNativeGui,
  kotlinPrivateMemberParameterRenameAppImageNativeGui,
  kotlinPrivateExtensionParameterRenameAppImageNativeGui,
  kotlinPrivateConstructorParameterRenameAppImageNativeGui,
  kotlinSuspendAndJvmNameParameterRenameAppImageNativeGui,
  kotlinAddParameterAppImageNativeGui,
  kotlinRemoveParameterAppImageNativeGui,
  kotlinChangeParameterTypeAppImageNativeGui,
  kotlinTestChangeParameterTypeAppImageNativeGui,
  kotlinTestRemoveParameterAppImageNativeGui,
  kotlinTestAddParameterAppImageNativeGui,
  kotlinTestReorderParametersAppImageNativeGui,
  kotlinImplementationsAppImageNativeGui,
  kotlinTypeHierarchyAppImageNativeGui,
  kotlinCallHierarchyAppImageNativeGui,
  kotlinTestSourceSetAppImageNativeGui,
  kotlinTestSourceSetBeforeBuildAppImageNativeGui,
  kotlinTestUsagesAppImageNativeGui,
  kotlinOwnedTestUsagesAppImageNativeGui,
  kotlinTestDraftAssistAppImageNativeGui,
  kotlinTestDraftOutlineAppImageNativeGui,
  kotlinWorkspaceSymbolsAppImageNativeGui,
  kotlinParameterHintsAppImageNativeGui,
  kotlinExpressionTypeDefinitionAppImageNativeGui,
  kotlinUpstreamExpressionTypeDefinitionAppImageNativeGui,
  kotlinDraftUpstreamExpressionTypeDefinitionAppImageNativeGui,
  kotlinJavaExpressionTypeDefinitionAppImageNativeGui,
  kotlinTestJavaDraftTypeDefinitionAppImageNativeGui,
  kotlinUpstreamJavaExpressionTypeDefinitionAppImageNativeGui,
  kotlinFileCreationAppImageNativeGui,
  kotlinDraftDiagnosticsAppImageNativeGui,
  kotlinAutomaticSavedDiagnosticsAppImageNativeGui,
  kotlinMixedDraftDiagnosticsAppImageNativeGui,
  kotlinMixedDraftCallAssistanceAppImageNativeGui,
  kotlinJavaDraftImportAppImageNativeGui,
  kotlinMultiFileDraftAppImageNativeGui,
  kotlinMultiFileDraftActionsAppImageNativeGui,
  kotlinTestDraftImportAppImageNativeGui,
  kotlinTestStructuralNavigationAppImageNativeGui,
  kotlinTestRenameAppImageNativeGui,
  kotlinTestLexicalRenameAppImageNativeGui,
  kotlinPrivatePropertyRenameAppImageNativeGui,
  kotlinPrivatePropertyRenameExtensionsAppImageNativeGui,
  kotlinPrivateConstructorPropertyRenameAppImageNativeGui,
  kotlinPrivateCompoundConstructorPropertyRenameAppImageNativeGui,
  kotlinPrivateStandardLazyPropertyRenameAppImageNativeGui,
  kotlinPrivateMemberFunctionRenameAppImageNativeGui,
  kotlinPrivateExtensionFunctionRenameAppImageNativeGui,
  kotlinPrivateSuspendFunctionRenameAppImageNativeGui,
  kotlinPrivateJvmNameFunctionRenameAppImageNativeGui,
  kotlinTestSafeDeleteAppImageNativeGui,
  kotlinTestOrganizeImportsAppImageNativeGui,
  kotlinDraftOrganizeImportsAppImageNativeGui,
  kotlinTestFormatAppImageNativeGui,
  kotlinTestLocalVariableAppImageNativeGui,
  kotlinTestManagedMethodsAppImageNativeGui,
  kotlinInlineCallableBindingAppImageNativeGui,
  kotlinUpstreamJavaDefinitionAppImageNativeGui,
  kotlinImplementationsBeforeBuildAppImageNativeGui,
  kotlinFormatDocumentAppImageNativeGui,
  kotlinFormatSelectionAppImageNativeGui,
  kotlinEditorAppImageNativeGui,
  kotlinCompilerCacheAppImageNativeGui,
  kotlinStructuralEditingAppImageNativeGui,
  kotlinAutomaticPairsAppImageNativeGui,
  kotlinImportPreambleAppImageNativeGui,
  kotlinReturnTypeAppImageNativeGui,
  kotlinMemberReturnTypeAppImageNativeGui,
  kotlinExtensionReturnTypeAppImageNativeGui,
  kotlinSafeCallReturnTypeAppImageNativeGui,
  kotlinBlockReturnTypeAppImageNativeGui,
  kotlinSuspendReturnTypeAppImageNativeGui,
  kotlinJvmNameReturnTypeAppImageNativeGui,
  kotlinSuspendReceiverReturnTypeAppImageNativeGui,
  kotlinRecursiveReturnTypeAppImageNativeGui,
  kotlinOverloadedReturnTypeAppImageNativeGui,
  kotlinCheckedReturnTypeAppImageNativeGui,
  kotlinInferredReturnTypeAppImageNativeGui,
  kotlinNullableReturnTypeAppImageNativeGui,
  kotlinPublicReturnTypeAppImageNativeGui,
  kotlinPublicMultifileReturnAppImageNativeGui,
  kotlinPublicNarrowReturnAppImageNativeGui,
  kotlinPublicBlockReturnAppImageNativeGui,
  kotlinPublicExtensionReturnAppImageNativeGui,
  kotlinPublicMemberReturnAppImageNativeGui,
  kotlinPublicJvmNameReturnAppImageNativeGui,
  kotlinPublicSuspendReturnAppImageNativeGui,
  kotlinPublicNullableReturnAppImageNativeGui,
  kotlinPublicDownstreamReturnAppImageNativeGui,
  kotlinPublicDownstreamNullableReturnAppImageNativeGui,
  kotlinPublicDownstreamExtensionReturnAppImageNativeGui,
  kotlinPublicDownstreamJvmNameReturnAppImageNativeGui,
  kotlinPublicDownstreamMemberReturnAppImageNativeGui,
  kotlinPublicDownstreamSuspendReturnAppImageNativeGui,
  kotlinReturnFromDownstreamCallAppImageNativeGui,
  kotlinReturnWithPrerequisitesAppImageNativeGui,
  kotlinReturnFromJavaCallAppImageNativeGui,
  kotlinDownstreamNamedReturnJavaAppImageNativeGui,
  kotlinReturnFromJavaJvmNameAppImageNativeGui,
  kotlinReturnFromTransitiveJavaAppImageNativeGui,
  kotlinAddFirstParameterAppImageNativeGui,
  kotlinRemoveLastParameterAppImageNativeGui,
  kotlinTestTemplatesAppImageNativeGui,
  kotlinModifiedClickAppImageNativeGui,
  kotlinUsagesDiscoveryAppImageNativeGui,
  kotlinStructuralNavigationDiscoveryAppImageNativeGui,
  kotlinScriptDiscoveryAppImageNativeGui,
  kotlinSymbolDiscoveryAppImageNativeGui,
  kotlinJdkRecoveryAppImageNativeGui,
  kotlinGradleOutlineAppImageNativeGui,
  kotlinProjectSymbolRecoveryAppImageNativeGui,
  kotlinReciprocalOutlineAppImageNativeGui,
  kotlinDraftOutlineAppImageNativeGui,
  kotlinEnumOutlineAppImageNativeGui,
  kotlinDiagnosticPriorityAppImageNativeGui,
  kotlinDraftDefinitionCancellationAppImageNativeGui,
  kotlinUsagesCancellationAppImageNativeGui,
  kotlinImplementationsCancellationAppImageNativeGui,
  kotlinHierarchyCancellationAppImageNativeGui,
  kotlinTestProductionUsagesAppImageNativeGui,
  kotlinScriptNavigationCancellationAppImageNativeGui,
  kotlinBrowserHighlighting,
  kotlinLegacyClasspathAppImageNativeGui,
  javaMavenMixedJvmNativeGui,
  javaMixedJvmAppImageNativeGui,
  kotlinSourceDebuggerAppImageNativeGui,
  kotlinEditorExecutionShortcutsAppImageNativeGui,
  gradleKotlinScriptBuildLocationsAppImageNativeGui,
  kotlinCompilerLocationsAppImageNativeGui,
  kotlinMainLaunchAppImageNativeGui,
  kotlinMainDiscoveryNativeGui,
  kotlinMainDiscoveryAppImageNativeGui,
  kotlinEditorSourceLaunchNativeGui,
  kotlinEditorSourceLaunchAppImageNativeGui,
  kotlinEditorSourceScopeAppImageNativeGui,
  kotlinTestDebuggerAppImageNativeGui,
  kotlinLibraryTestDebuggerAppImageNativeGui,
  kotlinIncludedLibraryTestDebuggerAppImageNativeGui,
  kotlinTestSourceAppImageNativeGui,
  kotlinTestReportCompilerRecoveryAppImageNativeGui,
  kotlinTestAtCursorAppImageNativeGui,
  kotlinTestAtCursorCompilerRecoveryAppImageNativeGui,
  kotlinJupiterTestAtCursorAppImageNativeGui,
  kotlinValueSourceTestAtCursorAppImageNativeGui,
  kotlinParameterizedTestReportAppImageNativeGui,
  kotlinMavenParameterizedTestReportAppImageNativeGui,
  kotlinFailsafeParameterizedTestReportAppImageNativeGui,
  kotlinFailsafeTestAtCursorAppImageNativeGui,
  kotlinFailsafeCoverageAppImageNativeGui,
  kotlinGradleCoverageAppImageNativeGui,
  kotlinGradleDependencyCoverageAppImageNativeGui,
  kotlinTestCoverageAtCursorAppImageNativeGui,
  kotlinSourceSteppingAppImageNativeGui,
  kotlinHotSwapAppImageNativeGui,
  kotlinTestBreakpointConditionsAppImageNativeGui,
  kotlinTestRunToCursorAppImageNativeGui,
  kotlinTestFailureLocationAppImageNativeGui,
  kotlinParameterizedTestRerunAppImageNativeGui,
  kotlinParameterizedTestDebugFailedAppImageNativeGui,
  kotlinMixedTestAtCursorAppImageNativeGui,
  kotlinMixedTestSourceAppImageNativeGui,
  kotlinJavaCallsKotlinTestSourceAppImageNativeGui,
  kotlinJavaKotlinTestCycleAppImageNativeGui,
  kotlinMavenSourceDebuggerAppImageNativeGui,
  javaGradleCompositeExecutionNativeGui,
  javaGradleCompositeExecutionAppImageNativeGui,
  javaGradleCustomSourceSetNativeGui,
  javaMavenFailsafeContextNativeGui,
  javaMavenFailsafeContextAppImageNativeGui,
  javaMavenTestJvmSelectionAppImageNativeGui,
  javaSelectedTestDebuggerNativeGui,
  javaSelectedTestDebuggerAppImageNativeGui,
  javaFailedTestDebuggerNativeGui,
  javaFailedTestDebuggerAppImageNativeGui,
  javaMavenFailedTestDebuggerAppImageNativeGui,
  javaFrameworkTestDebuggerNativeGui,
  javaGradleKotlinDslNativeGui,
  javaProjectDiscoveryNativeGui,
  javaProjectCoverageNativeGui,
  javaProjectCoverageAppImageNativeGui,
  javaProjectGradleMultimoduleCoverageNativeGui,
  javaProjectTestRerunNativeGui,
  javaProjectJupiterTestsNativeGui,
  javaProjectTestNgTestsNativeGui,
  javaProjectMixedTestEnginesNativeGui,
  javaProjectTestWorkflowsAppImageNativeGui,
  javaMavenProjectTestScopeAppImageNativeGui,
  javaMavenAggregatorDiscoveryAppImageNativeGui,
  javaGradleBatchCleanupNativeGui,
  javaBatchCleanupNativeGui,
  javaSdkRefactoringNativeGui,
  javaSignatureHierarchyNativeGui,
  javaFunctionalReferencesNativeGui,
  javaFunctionalReferencesAppImageNativeGui,
  javaConstructorSelectionNativeGui,
  javaGradleModuleRenameKotlinNativeGui,
  javaModuleRenameAppImageNativeGui,
  javaGradleModuleRenameInboundAppImageNativeGui,
  javaGradleApplicationModuleRenameAppImageNativeGui,
  javaGradleModuleRenameGroovyNativeGui,
  javaFieldTypeNativeGui,
  javaFieldTypeAppImageNativeGui,
  javaProjectGradleCommandsNativeGui,
  javaProjectMavenCommandsNativeGui,
  javaConstructorDelegationNativeGui,
  javaConstructorDelegationVariantsNativeGui,
  javaConstructorRefactoringAppImageNativeGui,
  javaConstructorReferencesNativeGui,
  javaConstructorSignatureNativeGui,
  javaConstructorSignatureVariantsNativeGui,
  javaJpqlReviewNativeGui,
  javaJpqlReviewAppImageNativeGui,
  javaJpqlOpaqueResourceAppImageNativeGui,
  javaJpqlManagedAppImageNativeGui,
  javaJpqlNamedQueryAppImageNativeGui,
  javaSdkFormatterProfileNativeGui,
  javaSavedFileRefactoringAppImageNativeGui,
  javaCleanupAppImageNativeGui,
  javaCleanupGroupSelectionAppImageNativeGui,
  javaOrderedCleanupAppImageNativeGui,
  javaOrderedCleanupProjectStyleAppImageNativeGui,
  javaBatchFormatterProfileAppImageNativeGui,
  javaExtractMethodNativeGui,
  javaExtractVariableNativeGui,
  javaInlineRefactoringsNativeGui,
  javaInlineRefactoringsAppImageNativeGui,
  javaGradleInlineMethodAppImageNativeGui,
  javaInlineMethodUpgradeAppImageNativeGui,
  javaParameterObjectAppImageNativeGui,
  javaExtractDelegateAppImageNativeGui,
  javaInlineVariableNativeGui,
  javaInlineConstantNativeGui,
  javaExtractParameterNativeGui,
  javaExtractFieldNativeGui,
  javaExtractVariableInitializerNativeGui,
  javaExtractExpressionAppImageNativeGui,
  javaCursorParameterReorderNativeGui,
  javaCursorParameterRenameNativeGui,
  javaPublicParameterReorderRefusalNativeGui,
  javaMakeStaticNativeGui,
  javaMakePublicNativeGui,
  javaRefactorKitLspNativeGui,
  javaLspFieldReviewAppImageNativeGui,
  javaExtractInterfaceNativeGui,
  javaExtractSuperclassNativeGui,
  javaMoveMemberNativeGui,
  javaPullUpMemberNativeGui,
  javaPushDownMemberNativeGui,
  javaEncapsulateFieldNativeGui,
  javaMemberRefactoringAppImageNativeGui,
  javaCursorParameterAdditionNativeGui,
  javaCursorParameterTypeChangeNativeGui,
  javaParameterTypeAppImageNativeGui,
  javaCursorParameterRemovalNativeGui,
  javaDraftRefactoringNativeGui,
  javaDraftLocalRenameNativeGui,
  javaDraftImportsRenameNativeGui,
  javaProjectModelClassRefactoringNativeGui,
  httpClientNativeGui,
  httpClientWorkbenchAppImageNativeGui,
  httpOAuthAuthorizationNativeGui,
  gitWorkspaceNativeGui,
  gitHistoryNativeGui,
  gitBranchDeletionNativeGui,
  javaProjectContextGitBranchNativeGui,
  javaGradleProjectContextGitBranchNativeGui,
  javaProjectContextGitRebaseNativeGui,
  javaGradleProjectContextGitRebaseNativeGui,
  httpRequestFilesNativeGui,
  httpRequestFilesAppImageNativeGui,
  javaDatabaseNativeGui,
  javaDatabaseWorkbenchAppImageNativeGui,
  javaDatabaseStopAppImageNativeGui,
  localKeyBrowserAppImageNativeGui,
  localRedisBrowserAppImageNativeGui,
  localMongoBrowserAppImageNativeGui,
  javaDatabaseTransactionAppImageNativeGui,
  javaDatabasePlansNativeGui,
  javaDatabasePlansAppImageNativeGui,
  javaSqliteDatabasePlansAppImageNativeGui,
  javaPostgresqlDatabasePlansAppImageNativeGui,
  javaDatabaseSavepointsAppImageNativeGui,
  javaDatabaseIndexesAppImageNativeGui,
  javaProjectModelPackageMoveNativeGui,
  javaProjectModelPackageMoveCommandPaletteNativeGui,
  javaGradleProjectModelPackageMoveNativeGui,
  javaProjectModelPackageMoveAppImageNativeGui,
  javaNamedModulePackageMoveAppImageNativeGui,
  javaNamedModulePackageReviewOnlyAppImageNativeGui,
  javaNamedModulePackageCompilerRefusalAppImageNativeGui,
  javaGradleProjectModelClassRefactoringNativeGui,
  javaProjectModelClassRefactoringAppImageNativeGui,
  javaSafeDeleteTabReconciliationAppImageNativeGui,
  javaGradleCrossModuleClassMoveAppImageNativeGui,
  javaReferenceDevelopmentAppImageNativeGui,
  javaGradleClassMoveRecoveryAppImageNativeGui,
  javaProjectModelSourceRootRefactoringNativeGui,
  javaProjectModelSourceRootRefactoringAppImageNativeGui,
  javaDraftRecoveryNativeGui,
  javaGradleDraftRecoveryAppImageNativeGui,
  javaDraftRefactoringAppImageNativeGui,
  javaDraftLocalRenameAppImageNativeGui,
  javaUnifiedRenameAppImageNativeGui,
  javaUnifiedRenameRaceAppImageNativeGui,
  javaSignatureInspectionAppImageNativeGui,
  javaStaticMemberCompletionAppImageNativeGui,
  javaGradleStaticMemberCompletionAppImageNativeGui,
  javaEditorAssistanceSwitchingAppImageNativeGui,
  javaMavenStaticCompletionRecoveryAppImageNativeGui,
  javaOpenSignatureInspectionAppImageNativeGui,
  javaDraftMemberRenameAppImageNativeGui,
  javaMethodRefactoringAppImageNativeGui,
  javaGradleExtractMethodAppImageNativeGui,
  refactorKitJavaImportNativeGui,
  refactorKitLegacyJavaImportNativeGui,
  refactorKitCommentJavaImportNativeGui,
  desktopLayoutNativeGui,
  xcom2MachineSettingsTauriHarness,
  xcom2ProjectFoundryTauriHarness,
  xcom2ProjectBuildRecipeTauriHarness,
  piWorkspaceAgentTauriHarness,
  javaLanguageServiceTauriHarness,
  javaLanguageIntelligenceNativeGui,
  java26PreviewImportNativeGui,
  javaPreviewCompatibilityNativeGui,
  java27PreviewImportNativeGui,
  javaJdtlsRuntimePreferenceNativeGui,
  javaJdtlsCompatiblePathAppImageNativeGui,
  javaLanguageIntelligenceCoreNativeGui,
  javaLanguageIntelligenceAppImageNativeGui,
  javaApplicationInputAppImageNativeGui,
  javaSearchEverywhereNativeGui,
  javaTemplatesNativeGui,
  refactorKitJavaRefactoringTauriHarness,
  refactorKitEngineIntegrationTauriHarness,
  refactorKitJavaNavigationTauriHarness,
  refactorKitJavaProjectModelTauriHarness,
  refactorKitJavaBuildRunTauriHarness,
  piWorkspaceAgentNativeGui,
  piWorkspaceAgentAppImageNativeGui,
  piRealAgentAppImageNativeGui,
  piSyntheticLieAppImageNativeGui,
  piInferenceLieAppImageNativeGui,
  idePackagingTauriHarness,
  xcom2ProjectFoundryApplyTauriHarness,
  xcom2ProjectFoundryDestinationConflictTauriHarness,
  xcom2ProjectFoundryVerifiedCleanupTauriHarness,
  xcom2MachineSettingsMissingSteamNativeGui,
  xcom2ModuleActivationNativeGui,
  xcom2ModuleConfigurationActivationNativeGui,
  xcom2ModuleConfigurationDiagnosticsNativeGui,
  web,
  desktop,
};
