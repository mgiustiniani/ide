// ---------------------------------------------------------------------------
// apps/desktop/src/__tests__/App.test.tsx
// Smoke and integration tests: desktop App renders with Tauri adapters wired.
// ---------------------------------------------------------------------------

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useEffect, useRef, useState } from "react";
import { FileTree as RealFileTree } from "../../../../packages/ui/src/components/FileTree/FileTree";
import { organiseActivities } from "../../../../packages/ui/src/components/PanelLayout/activityContributions";
import {
  type JavaExecutionSnapshot,
  type RefactorKitMethodCapability,
  XCOM2_PROJECT_FOUNDRY_APPLY_DESTINATION_PRESENT_PRESENTATION,
  XCOM2_PROJECT_FOUNDRY_APPLY_UNAVAILABLE_PRESENTATION,
} from "@ide/contracts";
import { RENDERED_FIXTURES } from "../../../../tests/spec/support/xcom2-project-foundry-rendered-fixtures";
import { javaProjectContextResponse } from "../../../../tests/story/fixtures/java-project-context-response";
import { debuggerState } from "../../../../packages/tauri-adapters/src/java-debugger-state.test-fixtures";

const testHarness = vi.hoisted(() => {
  const harness: any = {};

  const initialFileTreeState = () => ({
    rootNodes: [
      {
        id: "folder-src",
        name: "src",
        path: "src",
        type: "folder",
        isOpen: true,
        children: [{ id: "file-main.tsx", name: "main.tsx", path: "src/main.tsx", type: "file" }],
      },
    ],
    expandedPaths: ["src"],
    selectedFilePath: null,
    isLoading: false,
    setSelectedFilePath: vi.fn((path: string | null) => {
      harness.fileTreeState.selectedFilePath = path;
    }),
  });

  const initialEditorState = () => ({
    openFiles: [],
    activeFilePath: null,
    tabs: [],
    contents: {},
    lastSavedContents: {},
    bufferLifetimes: new Map<string, symbol>(),
    isLoading: false,
    setActiveFile: vi.fn(),
    closeFile: vi.fn(),
  });

  const initialTerminalState = () => ({
    output: [],
    commandHistory: [],
    isSessionActive: false,
    isLoading: false,
    currentInput: "",
    cols: 80,
    rows: 25,
    setSessionActive: vi.fn(),
    setLoading: vi.fn(),
  });

  const initialPanelState = () => ({
    layout: {
      visibility: {
        leftSidebar: { visible: true },
        bottomPanel: { active: true },
      },
      leftSidebarWidth: 260,
      bottomPanelHeight: 200,
    },
    setLeftSidebarWidth: vi.fn(),
    setRightSidebarWidth: vi.fn(),
    setBottomPanelHeight: vi.fn(),
    toggleVisibility: vi.fn(),
    setVisibility: vi.fn(),
    setActivePanel: vi.fn(),
  });

  harness.reset = () => {
    harness.fileTreeState = initialFileTreeState();
    harness.editorState = initialEditorState();
    harness.terminalState = initialTerminalState();
    harness.panelState = initialPanelState();
    harness.fileTreeViewModel = null;
    harness.fileTreeStore = null;
    harness.useRealFileTree = false;
    harness.useRealFileTreeComponent = false;
    harness.useRealEditor = false;
    harness.savedEditorContents = {};
    harness.kotlinNavigation = null;
    harness.activateEditorTab = null;
    harness.editorViewModel = null;
    harness.terminalViewModel = null;
    harness.restoreSessionPromise = null;
    harness.restoreSessionClearsActiveFile = false;
    harness.openFileError = null;
    harness.openFilePromise = null;
    harness.openFilePromises = {};
    harness.openAgentRange = vi.fn().mockResolvedValue({ kind: "unavailable", reason: "mock desktop" });
    harness.openFileErrors = {};
    harness.javaLspRefactoringAdapter = {
      getCapabilities: vi.fn(async () => ({
        available: false, serverVersion: null, changeVisibility: false,
        extractParameter: false, extractSuperclass: false, detail: "mock unavailable",
      })),
      preview: vi.fn(),
    };
    harness.openFileActiveFilePath = null;
    harness.openFileObservedEditorText = null;
    harness.createFileError = null;
    harness.createFilePath = null;
    harness.createFilePromise = null;
    harness.aiAgentSettings = {
      enabled: false,
      provider: "pi",
      preferredIntegration: "rpc",
      fallbackIntegrations: [],
    };
    harness.aiAgentStatus = {
      provider: "pi",
      enabled: false,
      available: false,
      availability: "not-installed",
      preferredIntegration: "rpc",
      fallbackIntegrations: [],
      checkedAt: "2026-07-10T00:00:00.000Z",
    };
    harness.aiAgentPromptResponse = {
      text: "Mock Pi response",
      provider: "pi",
      integration: "rpc",
    };
    harness.aiAgentCommands = [
      {
        name: "skill:multi-agent",
        source: "skill",
        description: "Coordinate a multi-agent workflow",
        location: "user",
      },
      {
        name: "fix-tests",
        source: "prompt",
        description: "Fix failing tests",
        location: "project",
      },
    ];
    harness.aiAgentCommandsError = null;
    harness.aiAgentSessionMessages = { messages: [] };
    harness.piWorkspaceAgentSessions = new Map();
    harness.piWorkspaceAgentOutputListeners = new Set();
    harness.piWorkspaceAgentStatusListeners = new Set();
    harness.workspaceInfo = {
      id: "workspace-one",
      name: "Workspace One",
      rootPath: "/workspace/one",
    };
    harness.workspaceRegistry = {
      currentWorkspaceId: "workspace-one",
      workspaces: [
        harness.workspaceInfo,
        { id: "workspace-two", name: "Workspace Two", rootPath: "/workspace/two" },
      ],
    };
    harness.refactorKitStatus = {
      available: true,
      path: "/usr/bin/refactorkit",
      version: "1.2.3",
      checkedAt: "2026-07-11T00:00:00.000Z",
    };
    harness.languageServiceStatus = {
      state: "stopped",
      provider: "jdt-ls",
      workspaceId: "workspace-one",
      generation: 3,
      gradleImportEnabled: false,
      gradleSettingsConfigured: false,
      projectPath: "",
      activeMavenProfiles: [],
      inactiveMavenProfiles: [],
      capabilities: {
        documentSync: false,
        diagnostics: false,
        completion: false,
        hover: false,
        signature: false,
        definition: false,
        references: false,
        symbols: false,
        codeActions: false,
        formatting: false,
        rename: false,
        hierarchy: false,
        semanticTokens: false,
      },
      checkedAt: "2026-07-11T00:00:00.000Z",
    };
    const productStatus = (product: any, lifecycle: string, percentage: number) => ({
      product,
      manifestProvenance: {
        source: "steam-appmanifest",
        displayPath: `appmanifest_${product.appId}.acf`,
        pathRedacted: true,
      },
      lifecycle,
      stateFlags: "1026",
      bytesDownloaded: "90071992547409930",
      bytesToDownload: "180143985094819860",
      bytesStaged: "45035996273704965",
      bytesToStage: "90071992547409930",
      downloadPercentage: percentage,
      stagingPercentage: percentage / 2,
      sizeOnDisk: "90071992547409930",
      installDirectoryPresent: true,
      downloadDirectoryPresent: lifecycle !== "installed",
      manifestLastModifiedAt: "2026-07-11T00:00:00.000Z",
      complete: lifecycle === "installed",
      completionReasons: [lifecycle === "installed" ? "Installed" : "Download incomplete"],
      stable: lifecycle === "installed",
      stabilityReasons: [lifecycle === "installed" ? "Stable" : "Steam activity detected"],
      mutationBlocked: true,
      mutationBlockedReasons: ["Read-only monitor"],
      checkedAt: "2026-07-11T00:00:00.000Z",
    });
    harness.xcom2SetupSnapshot = {
      workspaceId: "workspace-one",
      generation: 1,
      steamRoot: { source: "steam-client", displayRoot: "Steam Library", pathRedacted: true },
      products: [
        productStatus(
          { appId: 268500, name: "XCOM 2", kind: "game", role: "required" },
          "downloading",
          50,
        ),
        productStatus(
          {
            appId: 602410,
            name: "XCOM 2: War of the Chosen Development Tools",
            kind: "development-tools",
            role: "required",
          },
          "staging",
          25,
        ),
      ],
      overallState: "downloading",
      canPlanSetup: false,
      canApplySetup: false,
      blockers: ["Required Steam downloads are incomplete"],
      warnings: [],
      checkedAt: "2026-07-11T00:00:00.000Z",
    };
    harness.xcom2SetupError = null;
    harness.xcom2ModuleScanObservations = [];
    harness.xcom2ModuleScanError = null;
    harness.xcom2ModuleConfiguration = null;
    harness.xcom2ModuleConfigurationStopCode = null;
    harness.xcom2ModuleConfigurationStoppedExtras = null;
    harness.xcom2ModuleConfigurationGate = null;
    harness.xcom2ModuleConfigurationError = null;
    harness.xcom2NativeActivationGeneration = 0;
    harness.xcom2NativeActivationCandidate = null;
    harness.xcom2ProjectBuildRecipeCandidate = null;
    harness.xcom2ProjectBuildRecipeError = new Error("Build recipe fixture unavailable");
    harness.xcom2Transaction = null;
    harness.xcom2Transactions = [];
    harness.xcom2TransactionError = null;
    harness.xcom2TransactionListeners = new Set<(event: any) => void>();
    harness.emitXcom2TransactionEvent = (event: any) => {
      for (const listener of harness.xcom2TransactionListeners) listener(event);
    };
    harness.xcom2SetupListeners = new Set<(event: any) => void>();
    harness.emitXcom2SetupEvent = (event: any) => {
      for (const listener of harness.xcom2SetupListeners) listener(event);
    };
    harness.languageServiceListeners = new Map<string, Set<(event: any) => void>>();
    harness.emitLanguageServiceEvent = (workspaceId: string, event: any) => {
      for (const listener of harness.languageServiceListeners.get(workspaceId) ?? [])
        listener(event);
    };
    harness.clipboardText = "public class Imported {}";
    harness.externalJavaCapabilities = {
      api: "refactorkit",
      apiVersion: "0.2",
      provider: "refactorkit",
      providerVersion: "0.5.0-SNAPSHOT",
      javaImportExternalClass: {
        supported: false,
        targetDirectory: false,
        preview: false,
        apply: false,
        rollback: false,
        stability: "experimental",
      },
      generalRefactoring: {
        supported: false,
        operations: [
          "rename-class",
          "rename-member",
          "rename-local-variable",
          "move-class",
          "change-method-signature",
          "safe-delete",
        ],
        preview: false,
        apply: false,
        rollback: false,
        discard: false,
        stability: "experimental",
        reason: "RefactorKit general Java refactoring is unavailable.",
      },
      languageKernel: {
        available: true,
        schema: {
          schemaVersion: 1,
          adapters: [
            {
              languageId: "java",
              extensions: ["java"],
              backend: "eclipse-jdt-3.44",
              capabilities: [],
            },
            {
              languageId: "javascript",
              extensions: ["js"],
              backend: "tree-sitter-jni-0.25.3",
              capabilities: [],
            },
            {
              languageId: "typescript",
              extensions: ["ts"],
              backend: "tree-sitter-jni-0.25.3",
              capabilities: [],
            },
          ],
          vocabulary: {
            stability: ["stable", "experimental", "structural", "refused", "not-applicable"],
            evidence: [
              "compiler",
              "language-server",
              "native-ast",
              "structural-parse",
              "lexical",
              "none",
            ],
            mutationAuthority: ["managed-stable", "proposal-only", "none"],
            executionMode: ["in-process", "external-process"],
          },
        },
      },
      safety: {
        previewBeforeApply: true,
        snapshotValidation: true,
        transactionRollback: true,
        workspaceScopedWrites: true,
      },
    };
    harness.externalJavaPlan = null;
    harness.externalJavaApplyResult = null;
    harness.javaRefactoringPreview = null;
    harness.javaRefactoringApplyResult = null;
    harness.latestJavaRefactoringDialogProps = null;
    harness.latestPanelLayoutProps = null;
    harness.latestCommandPaletteCommands = [];
    harness.latestProjectFoundryDialogProps = null;
    harness.latestSemanticSymbolSearchProps = null;
    harness.latestSettingsPanelDiagnosticPresentation = null;
    harness.latestSettingsPanelConfigurationChecking = false;
    harness.latestXcom2ProjectRecognitionPanelProps = null;
    harness.refactorKitResult = {
      stdout: "RefactorKit scan complete",
      stderr: "",
      success: true,
      code: 0,
      timedOut: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      command: ["refactorkit", "scan"],
      locations: [],
    };
  };

  harness.createDeferredRestore = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((res) => {
      resolve = res;
    });
    harness.restoreSessionPromise = promise;
    return { promise, resolve };
  };

  harness.reset();
  return harness;
});

const xcom2Digest = "a".repeat(64);
function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(count = 12): Promise<void> {
  await act(async () => {
    for (let index = 0; index < count; index += 1) {
      await Promise.resolve();
    }
  });
}

function externalJavaPlan(request: any, overrides: Record<string, any> = {}) {
  return {
    planId: "plan-java-1",
    status: "ready",
    summary: "Create Imported.java",
    confidence: 0.98,
    riskLevel: "low",
    evidence: [{ kind: "placement", summary: "Backend placement" }],
    affectedFiles: [{ change: "create", path: "src/Imported.java", primary: true }],
    placement: { packageName: "example", sourceRoot: "src", moduleName: "app" },
    packageChanges: [],
    renderedDiff: "+ public class Imported {}",
    structuredDiff: [],
    warnings: [],
    diagnosticsAfterPreview: [],
    provenance: {
      sourceKind: "clipboard",
      sourceUrl: null,
      detectedLicense: "MIT",
      licensePolicy: "warn",
      notices: [],
    },
    unresolvedDependencies: [],
    conflicts: [],
    refusalReasons: [],
    applyEligibility: { eligible: true, blockers: [] },
    staleness: { stale: false, reasons: [] },
    provider: "managed-refactorkit",
    providerVersion: "future",
    workspaceId: request.workspaceId,
    workspaceGeneration: request.workspaceGeneration,
    selectionGeneration: request.selectionGeneration,
    requestId: request.requestId,
    ...overrides,
  };
}

function enableExternalJavaImport() {
  testHarness.externalJavaCapabilities = {
    ...testHarness.externalJavaCapabilities,
    javaImportExternalClass: {
      ...testHarness.externalJavaCapabilities.javaImportExternalClass,
      supported: true,
      targetDirectory: true,
      preview: true,
      apply: true,
      rollback: true,
    },
  };
  testHarness.externalJavaPlan = (request: any) => externalJavaPlan(request);
  testHarness.externalJavaApplyResult = {
    transactionId: "tx-java-1",
    planId: "plan-java-1",
    changedFiles: [{ change: "create", path: "src/Imported.java", primary: true }],
    primaryFile: "src/Imported.java",
    diagnostics: [],
    provider: "managed-refactorkit",
    providerVersion: "future",
  };
}

function javaRefactoringPreview(request: any, overrides: Record<string, any> = {}) {
  return {
    planId: `plan-${request.requestId}`,
    operation: request.operation,
    target: request.target,
    status: "ready",
    summary: `Refactor ${request.target.identity}`,
    confidence: 0.97,
    riskLevel: "low",
    risks: [],
    evidence: [{ kind: "semantic", summary: "Backend semantic analysis" }],
    affectedFiles: [{ change: "edit", path: request.target.path, primary: true }],
    renderedDiff: "- public class A {} \n+ public class A2 {}",
    structuredDiff: [],
    warnings: [],
    diagnosticsAfterPreview: [],
    conflicts: [],
    refusalReasons: [],
    applyEligibility: { eligible: true, blockers: [] },
    staleness: { stale: false, reasons: [] },
    grantsApplyAuthority: false,
    authority: {
      workspaceId: request.authority.workspaceId,
      workspaceGeneration: request.authority.workspaceGeneration,
    },
    selectionGeneration: request.selectionGeneration,
    requestId: request.requestId,
    provider: "managed-refactorkit",
    providerVersion: "future",
    ...overrides,
  };
}

function enableGeneralJavaRefactoring() {
  const languageKernel = testHarness.externalJavaCapabilities.languageKernel;
  const runtime = {
    executionMode: "in-process",
    supportsTimeout: true,
    supportsCancellation: true,
    usesWorkspaceOverlay: false,
    recordsProcessProvenance: true,
    limits: {
      requestTimeoutMillis: null,
      maxInputBytes: null,
      maxOutputBytes: null,
      maxProcesses: null,
    },
  };
  testHarness.externalJavaCapabilities = {
    ...testHarness.externalJavaCapabilities,
    generalRefactoring: {
      ...testHarness.externalJavaCapabilities.generalRefactoring,
      supported: true,
      preview: true,
      apply: true,
      rollback: true,
      discard: true,
      stability: "preview",
    },
    languageKernel: {
      ...languageKernel,
      schema: {
        ...languageKernel.schema,
        adapters: languageKernel.schema.adapters.map((adapter: any) =>
          adapter.languageId === "java"
            ? {
                ...adapter,
                runtime,
                capabilities: [
                  ...adapter.capabilities,
                  {
                    operation: "renameClass",
                    stability: "stable",
                    evidence: "compiler",
                    mutationAuthority: "managed-stable",
                    backend: adapter.backend,
                    runtime,
                    extensions: [],
                  },
                ],
              }
            : adapter,
        ),
      },
    },
  };
  testHarness.javaRefactoringPreview = (request: any) => javaRefactoringPreview(request);
  testHarness.javaRefactoringApplyResult = {
    planId: `plan-java-refactor-1`,
    operation: "rename-class",
    outcome: "applied",
    changedFiles: [{ change: "edit", path: "src/main/java/example/A.java", primary: true }],
    primaryFile: "src/main/java/example/A.java",
    diagnostics: [],
    transactionId: "tx-java-refactor-1",
    provider: "managed-refactorkit",
    providerVersion: "future",
  };
}

function xcom2Transaction(overrides: Record<string, any> = {}) {
  return {
    transactionId: "tx-native-1",
    planId: "plan-native-1",
    planVersion: 1,
    workspaceId: "workspace-one",
    workspaceGeneration: 1,
    createdAt: "2026-07-12T00:00:00.000Z",
    updatedAt: "2026-07-12T00:00:00.000Z",
    state: "waiting-for-download",
    approvedStepIds: [],
    approvedOperationIds: [],
    approvedCapabilities: [],
    reviewedOperationDigest: { algorithm: "sha256", digest: xcom2Digest },
    journal: {
      scope: "local-machine",
      managedBy: "native",
      redactedLocation: "Native journal (redacted)",
    },
    applyAvailability: {
      allowed: false,
      blockers: ["Downloads, grants, and native audit are incomplete"],
    },
    rollbackAvailable: false,
    conflictReasons: [],
    recoveryGuidance: [],
    operations: [],
    externalActions: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Mocks: Tauri adapters depend on @tauri-apps/api which is unavailable in
// a jsdom environment, so we mock the entire module.
// ---------------------------------------------------------------------------
vi.mock("@tauri-apps/api/core", () => {
  const invoke = vi.fn().mockResolvedValue({});
  testHarness.nativeInvoke = invoke;
  return { invoke };
});

vi.mock("@tauri-apps/api/process", () => ({
  exit: vi.fn(),
}));

vi.mock("@ide/tauri-adapters", () => {
  const fileTreeAdapter = {
    getRoot: vi.fn().mockResolvedValue([]),
    getChildren: vi.fn().mockResolvedValue([]),
    createFile: vi.fn().mockResolvedValue([]),
    createFolder: vi.fn().mockResolvedValue([]),
    delete: vi.fn().mockResolvedValue([]),
    rename: vi.fn().mockResolvedValue([]),
    searchFiles: vi.fn().mockResolvedValue({
      workspaceGeneration: 1,
      files: [],
      truncated: false,
      partial: false,
    }),
    onFileSelect: vi.fn().mockReturnValue(vi.fn()),
  };
  testHarness.fileTreeAdapter = fileTreeAdapter;

  const loadSavedFixture = async (filePath: string) => {
    const saved = testHarness.savedEditorContents[filePath];
    return typeof saved === "function" ? saved() : saved ?? {
      filePath: "src/App.tsx", content: "", language: "typescript",
    };
  };
  const editorAdapter = {
    loadContent: vi.fn(loadSavedFixture),
    readPreviewContent: vi.fn(loadSavedFixture),
    saveContent: vi.fn().mockResolvedValue([]),
    getOpenFiles: vi.fn().mockResolvedValue([]),
    closeFile: vi.fn().mockResolvedValue([]),
  };
  testHarness.editorAdapter = editorAdapter;

  const terminalAdapter = {
    capabilities: vi.fn().mockResolvedValue({
      workspaceId: "test",
      generation: 1,
      available: false,
      defaultShell: null,
      reason: "No native terminal in this harness.",
    }),
    close: vi.fn().mockResolvedValue(undefined),
    executeCommand: vi.fn().mockResolvedValue(undefined),
    resize: vi.fn().mockResolvedValue(undefined),
    onOutput: vi.fn().mockReturnValue(vi.fn()),
    onExit: vi.fn().mockReturnValue(vi.fn()),
    startSession: vi.fn(),
    stopSession: vi.fn(),
  };

  const aiAgentAdapter = {
    getSettings: vi.fn(() => Promise.resolve(testHarness.aiAgentSettings)),
    getStatus: vi.fn(() => Promise.resolve(testHarness.aiAgentStatus)),
    updateSettings: vi.fn((settings: any) => {
      testHarness.aiAgentSettings = {
        ...testHarness.aiAgentSettings,
        ...settings,
        provider: "pi",
      };
      return Promise.resolve(testHarness.aiAgentSettings);
    }),
    installPiAgent: vi.fn().mockResolvedValue({
      provider: "pi",
      success: true,
      outcome: "already-installed",
      message: "Pi Agent verified.",
    }),
    listCommands: vi.fn(() => {
      if (testHarness.aiAgentCommandsError) {
        return Promise.reject(testHarness.aiAgentCommandsError);
      }
      return Promise.resolve(testHarness.aiAgentCommands);
    }),
    listAgentRuns: vi.fn((_limit?: number) => Promise.resolve([])),
    getAgentRunTrace: vi.fn((runId: string) => Promise.resolve({ runId, events: [] })),
    getSessionMessages: vi.fn(() => Promise.resolve(testHarness.aiAgentSessionMessages)),
    sendPrompt: vi.fn((prompt: string) => {
      const responseMetadata = testHarness.aiAgentPromptResponse?.metadata;
      return Promise.resolve({
        ...testHarness.aiAgentPromptResponse,
        metadata: {
          ...(responseMetadata &&
          typeof responseMetadata === "object" &&
          !Array.isArray(responseMetadata)
            ? responseMetadata
            : {}),
          prompt,
        },
      });
    }),
  };
  testHarness.aiAgentAdapter = aiAgentAdapter;

  const piAttachment = (session: any) => ({
    protocolVersion: 6,
    session,
    attachmentGeneration: 1,
    transcriptBase64: "",
    transcriptSequence: 0,
    transcriptTruncated: false,
    activities: [
      {
        sequence: 1,
        eventType: "attached",
        timestamp: "2026-08-09T00:00:00.000Z",
        detail: "Renderer attached without owning Pi",
      },
    ],
    sessions: [...testHarness.piWorkspaceAgentSessions.values()],
  });
  const ensurePiSession = (workspaceId: string, workspaceName = workspaceId) => {
    const existing = testHarness.piWorkspaceAgentSessions.get(workspaceId);
    if (existing) return existing;
    const workspace = testHarness.workspaceRegistry.workspaces.find(
      (candidate: any) => candidate.id === workspaceId,
    );
    const session = {
      workspaceId,
      workspaceName,
      rootPath: workspace?.rootPath ?? "",
      sessionId: `ide-${workspaceId}`,
      processState: "running",
      processGeneration: 1,
      processId: testHarness.piWorkspaceAgentSessions.size + 100,
      startedAt: "2026-08-09T00:00:00.000Z",
      lastActivityAt: "2026-08-09T00:00:00.000Z",
      attachedViewCount: 1,
    };
    testHarness.piWorkspaceAgentSessions.set(workspaceId, session);
    return session;
  };
  const piWorkspaceAgentAdapter = {
    attach: vi.fn((request: any) =>
      Promise.resolve(piAttachment(ensurePiSession(request.workspaceId, request.workspaceName))),
    ),
    detach: vi.fn().mockResolvedValue(undefined),
    write: vi.fn().mockResolvedValue(undefined),
    resize: vi.fn().mockResolvedValue(undefined),
    start: vi.fn((authority: { workspaceId: string }) => {
      const workspaceId = authority.workspaceId;
      const session = ensurePiSession(workspaceId);
      Object.assign(session, {
        processState: "running",
        processGeneration: session.processGeneration + 1,
      });
      return Promise.resolve(piAttachment(session));
    }),
    stop: vi.fn((authority: { workspaceId: string }) => {
      const session = ensurePiSession(authority.workspaceId);
      Object.assign(session, { processState: "stopped", processId: undefined });
      return Promise.resolve(piAttachment(session));
    }),
    snapshot: vi.fn((workspaceId: string) =>
      Promise.resolve(piAttachment(ensurePiSession(workspaceId))),
    ),
    accessories: vi.fn((workspaceId: string) =>
      Promise.resolve({
        protocolVersion: 6,
        workspaceId,
        changes: [{ path: "src/main.tsx", status: "modified" }],
        resources: Array.from({ length: 7 }, (_, index) => ({
          kind: "package",
          name: `package-${index + 1}`,
          scope: "user",
        })),
        warnings: [],
      }),
    ),
    openDetached: vi.fn((workspaceId: string) => {
      const session = ensurePiSession(workspaceId);
      return Promise.resolve({
        protocolVersion: 6,
        workspaceId,
        workspaceName: session.workspaceName,
      });
    }),
    getDetachedBinding: vi.fn().mockResolvedValue({
      protocolVersion: 6,
      workspaceId: "workspace-one",
      workspaceName: "Workspace One",
    }),
    subscribeOutput: vi.fn((listener: any) => {
      testHarness.piWorkspaceAgentOutputListeners.add(listener);
      return Promise.resolve(() => testHarness.piWorkspaceAgentOutputListeners.delete(listener));
    }),
    subscribeStatus: vi.fn((listener: any) => {
      testHarness.piWorkspaceAgentStatusListeners.add(listener);
      return Promise.resolve(() => testHarness.piWorkspaceAgentStatusListeners.delete(listener));
    }),
  };
  testHarness.piWorkspaceAgentAdapter = piWorkspaceAgentAdapter;

  const workspaceAdapter = {
    ensureCurrentWorkspace: vi.fn(() => Promise.resolve(testHarness.workspaceInfo)),
    listWorkspaces: vi.fn(() => Promise.resolve(testHarness.workspaceRegistry)),
    switchWorkspace: vi.fn((workspaceId: string) => {
      const workspace = testHarness.workspaceRegistry.workspaces.find(
        (candidate: any) => candidate.id === workspaceId,
      );
      testHarness.workspaceInfo = workspace;
      testHarness.workspaceRegistry = {
        ...testHarness.workspaceRegistry,
        currentWorkspaceId: workspaceId,
      };
      return Promise.resolve(workspace);
    }),
  };
  testHarness.workspaceAdapter = workspaceAdapter;

  const clipboardAdapter = {
    readText: vi.fn(() => Promise.resolve(testHarness.clipboardText)),
  };
  testHarness.clipboardAdapter = clipboardAdapter;

  const refactorKitAdapter = {
    getStatus: vi.fn(() => Promise.resolve(testHarness.refactorKitStatus)),
    getCapabilities: vi.fn(() => Promise.resolve(testHarness.externalJavaCapabilities)),
    previewExternalJavaImport: vi.fn((request: any) =>
      Promise.resolve(
        typeof testHarness.externalJavaPlan === "function"
          ? testHarness.externalJavaPlan(request)
          : testHarness.externalJavaPlan,
      ),
    ),
    applyPlan: vi.fn(() => Promise.resolve(testHarness.externalJavaApplyResult)),
    rollbackTransaction: vi.fn(),
    discardPlan: vi.fn((request: any) =>
      Promise.resolve({ planId: request.planId, discarded: true }),
    ),
    previewRefactoring: vi.fn((request: any) =>
      Promise.resolve(
        typeof testHarness.javaRefactoringPreview === "function"
          ? testHarness.javaRefactoringPreview(request)
          : testHarness.javaRefactoringPreview,
      ),
    ),
    applyRefactoring: vi.fn((request: any) =>
      Promise.resolve({
        ...testHarness.javaRefactoringApplyResult,
        planId: request.planId,
        operation: request.operation,
        target: request.target,
      }),
    ),
    rollbackRefactoring: vi.fn((request: any) =>
      Promise.resolve({
        transactionId: request.transactionId,
        rolledBack: true,
        changedFiles: [],
        conflicts: [],
        diagnostics: [],
      }),
    ),
    discardRefactoring: vi.fn((request: any) =>
      Promise.resolve({ planId: request.planId, discarded: true }),
    ),
    scan: vi.fn(() => Promise.resolve(testHarness.refactorKitResult)),
    diagnostics: vi.fn(() => Promise.resolve(testHarness.refactorKitResult)),
    symbols: vi.fn(() => Promise.resolve(testHarness.refactorKitResult)),
    definition: vi.fn(() => Promise.resolve(testHarness.refactorKitResult)),
    references: vi.fn(() => Promise.resolve(testHarness.refactorKitResult)),
    startSavedSnapshotSemanticSession: vi.fn(),
    stopSavedSnapshotSemanticSession: vi.fn(),
    searchSavedSnapshotSymbols: vi.fn(),
    resolveSavedSnapshotDefinition: vi.fn(),
  };
  testHarness.refactorKitAdapter = refactorKitAdapter;

  const languageSessionAdapter = {
    getStatus: vi.fn(({ workspaceId }: any) =>
      Promise.resolve({ ...testHarness.languageServiceStatus, workspaceId }),
    ),
    start: vi.fn(
      ({
        workspaceId,
        gradleImportEnabled,
        projectPath,
        activeMavenProfiles,
        inactiveMavenProfiles,
      }: any) => {
        testHarness.languageServiceStatus = {
          ...testHarness.languageServiceStatus,
          workspaceId,
          state: "ready",
          gradleImportEnabled,
          projectPath,
          activeMavenProfiles,
          inactiveMavenProfiles,
          generation: testHarness.languageServiceStatus.generation + 1,
        };
        return Promise.resolve(testHarness.languageServiceStatus);
      },
    ),
    stop: vi.fn(({ workspaceId }: any) => {
      const status = { ...testHarness.languageServiceStatus, workspaceId, state: "stopped" };
      if (workspaceId === testHarness.languageServiceStatus.workspaceId) {
        testHarness.languageServiceStatus = status;
      }
      return Promise.resolve(status);
    }),
    restart: vi.fn(
      ({
        workspaceId,
        gradleImportEnabled,
        projectPath,
        activeMavenProfiles,
        inactiveMavenProfiles,
      }: any) => {
        testHarness.languageServiceStatus = {
          ...testHarness.languageServiceStatus,
          workspaceId,
          state: "ready",
          gradleImportEnabled,
          projectPath,
          activeMavenProfiles,
          inactiveMavenProfiles,
          generation: testHarness.languageServiceStatus.generation + 1,
        };
        return Promise.resolve(testHarness.languageServiceStatus);
      },
    ),
    didOpen: vi.fn().mockResolvedValue(undefined),
    didChange: vi.fn().mockResolvedValue(undefined),
    didSave: vi.fn().mockResolvedValue(undefined),
    didClose: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn((workspaceId: string, listener: (event: any) => void) => {
      const listeners = testHarness.languageServiceListeners.get(workspaceId) ?? new Set();
      listeners.add(listener);
      testHarness.languageServiceListeners.set(workspaceId, listeners);
      return vi.fn(() => listeners.delete(listener));
    }),
  };
  testHarness.languageSessionAdapter = languageSessionAdapter;

  const javaIntelligenceAdapter = {
    completion: vi.fn(),
    hover: vi.fn(),
    signatureHelp: vi.fn(),
    cancel: vi.fn().mockResolvedValue(undefined),
  };
  testHarness.javaIntelligenceAdapter = javaIntelligenceAdapter;

  const xcom2ModuleScannerAdapter = {
    scan: vi.fn((request: any) =>
      testHarness.xcom2ModuleScanError
        ? Promise.reject(testHarness.xcom2ModuleScanError)
        : Promise.resolve({
            workspaceId: request.workspaceId,
            workspaceGeneration: request.workspaceGeneration,
            scanId: request.scanId,
            scanGeneration: request.scanGeneration,
            completeness: "complete",
            issues: [],
            limits: request.limits,
            observations: testHarness.xcom2ModuleScanObservations,
          }),
    ),
  };
  testHarness.xcom2ModuleScannerAdapter = xcom2ModuleScannerAdapter;

  const xcom2ModuleConfigurationAdapter = {
    read: vi.fn(async (request: any) => {
      if (testHarness.xcom2ModuleConfigurationGate) {
        await testHarness.xcom2ModuleConfigurationGate;
      }
      if (testHarness.xcom2ModuleConfigurationError) {
        throw testHarness.xcom2ModuleConfigurationError;
      }
      if (testHarness.xcom2ModuleConfigurationStopCode) {
        return {
          ...request,
          kind: "stopped",
          code: testHarness.xcom2ModuleConfigurationStopCode,
          ...testHarness.xcom2ModuleConfigurationStoppedExtras,
        };
      }
      return testHarness.xcom2ModuleConfiguration
        ? { ...request, kind: "ready", configuration: testHarness.xcom2ModuleConfiguration }
        : { ...request, kind: "absent" };
    }),
  };
  testHarness.xcom2ModuleConfigurationAdapter = xcom2ModuleConfigurationAdapter;

  const xcom2NativeActivationEvidenceAdapter = {
    begin: vi.fn(async (request: any) => {
      const activationGeneration = ++testHarness.xcom2NativeActivationGeneration;
      const configurationRequest = {
        workspaceId: request.workspaceId,
        workspaceGeneration: request.workspaceGeneration,
        activationGeneration,
        configurationReadId: request.configurationReadId,
      };
      const scanRequest = {
        workspaceId: request.workspaceId,
        workspaceGeneration: request.workspaceGeneration,
        scanId: request.scanId,
        scanGeneration: request.scanGeneration,
        limits: request.limits,
      };
      const [scan, configuration] = await Promise.all([
        xcom2ModuleScannerAdapter.scan(scanRequest),
        xcom2ModuleConfigurationAdapter.read(configurationRequest),
      ]);
      const receipt = `activation-attempt:${activationGeneration}`;
      const handleByRoot = new Map<string, string>();
      for (const root of [
        ...scan.observations.map(({ moduleRoot }: any) => moduleRoot),
        ...(configuration.kind === "ready" ? configuration.configuration.moduleRoots : []),
      ]) {
        if (!handleByRoot.has(root)) handleByRoot.set(root, `evidence:${root}`);
      }
      const handles = (roots: readonly string[]) =>
        [...new Set(roots)].map((moduleRoot) => ({
          moduleRoot,
          evidenceHandle: handleByRoot.get(moduleRoot),
        }));
      const configurationCorrelation = {
        workspaceId: configuration.workspaceId,
        workspaceGeneration: configuration.workspaceGeneration,
        activationGeneration: configuration.activationGeneration,
        activationAttemptReceipt: receipt,
        configurationReadId: configuration.configurationReadId,
        evidenceHandles: handles(
          configuration.kind === "ready" ? configuration.configuration.moduleRoots : [],
        ),
      };
      const normalizedConfiguration =
        configuration.kind === "ready"
          ? {
              ...configurationCorrelation,
              kind: "ready",
              configuration: configuration.configuration,
            }
          : configuration.kind === "stopped"
            ? { ...configurationCorrelation, kind: "stopped", code: configuration.code }
            : { ...configurationCorrelation, kind: "absent" };
      const candidate = {
        scan: {
          ...scan,
          activationGeneration,
          activationAttemptReceipt: receipt,
          evidenceHandles: handles(scan.observations.map(({ moduleRoot }: any) => moduleRoot)),
        },
        configuration: normalizedConfiguration,
      };
      testHarness.xcom2NativeActivationCandidate = candidate;
      return candidate;
    }),
    acknowledge: vi.fn(async (acknowledgment: any) => {
      const candidate = testHarness.xcom2NativeActivationCandidate;
      const selectedByHandle = new Map(
        [...candidate.scan.evidenceHandles, ...candidate.configuration.evidenceHandles].map(
          (entry: any) => [entry.evidenceHandle, entry],
        ),
      );
      const selectedModules = acknowledgment.evidenceHandles.map((handle: string) =>
        selectedByHandle.get(handle),
      );
      const state = {
        kind: "acknowledged",
        workspaceId: candidate.scan.workspaceId,
        workspaceGeneration: candidate.scan.workspaceGeneration,
        activationGeneration: candidate.scan.activationGeneration,
        activationAttemptReceipt: candidate.scan.activationAttemptReceipt,
        acknowledgment,
        selectedModules,
      };
      return { kind: "acknowledged", acknowledgment, state };
    }),
    revoke: vi.fn(async (event: any) => ({
      kind: "revoked",
      state: { kind: "revoked", code: event.kind },
    })),
  };
  testHarness.xcom2NativeActivationEvidenceAdapter = xcom2NativeActivationEvidenceAdapter;

  const xcom2ProjectBuildRecipeInspectionAdapter = {
    inspect: vi.fn(async () => {
      if (testHarness.xcom2ProjectBuildRecipeError) {
        throw testHarness.xcom2ProjectBuildRecipeError;
      }
      return testHarness.xcom2ProjectBuildRecipeCandidate;
    }),
  };
  testHarness.xcom2ProjectBuildRecipeInspectionAdapter = xcom2ProjectBuildRecipeInspectionAdapter;

  const xcom2SetupMonitorAdapter = {
    getSnapshot: vi.fn(() =>
      testHarness.xcom2SetupError
        ? Promise.reject(testHarness.xcom2SetupError)
        : Promise.resolve(testHarness.xcom2SetupSnapshot),
    ),
    refresh: vi.fn(() =>
      testHarness.xcom2SetupError
        ? Promise.reject(testHarness.xcom2SetupError)
        : Promise.resolve(testHarness.xcom2SetupSnapshot),
    ),
    subscribe: vi.fn((listener: (event: any) => void) => {
      testHarness.xcom2SetupListeners.add(listener);
      return vi.fn(() => testHarness.xcom2SetupListeners.delete(listener));
    }),
  };
  testHarness.xcom2SetupMonitorAdapter = xcom2SetupMonitorAdapter;

  const result = () =>
    testHarness.xcom2TransactionError
      ? Promise.resolve({ ok: false, error: testHarness.xcom2TransactionError })
      : Promise.resolve({ ok: true, value: testHarness.xcom2Transaction });
  const xcom2SetupAdapter = {
    prepare: vi.fn(result),
    approve: vi.fn(),
    apply: vi.fn(result),
    getTransaction: vi.fn(result),
    listTransactions: vi.fn(() =>
      testHarness.xcom2TransactionError
        ? Promise.resolve({ ok: false, error: testHarness.xcom2TransactionError })
        : Promise.resolve({ ok: true, value: { transactions: testHarness.xcom2Transactions } }),
    ),
    cancel: vi.fn(result),
    rollback: vi.fn(result),
    recover: vi.fn(result),
    subscribe: vi.fn((_filter: any, listener: (event: any) => void) => {
      testHarness.xcom2TransactionListeners.add(listener);
      return vi.fn(() => testHarness.xcom2TransactionListeners.delete(listener));
    }),
  };
  testHarness.xcom2SetupAdapter = xcom2SetupAdapter;
  const gitWorkspaceAdapter = {
    inspect: vi.fn(async () => ({
      activation: 7, revision: "a".repeat(64), head: "b".repeat(40), branch: "main",
      localBranches: [{ name: "main", head: "b".repeat(40) }],
      repositoryRoot: "/workspace", files: [], commits: [], authorName: "Fixture",
      authorEmail: "fixture@example.invalid", commitUnavailableReason: null,
    })),
    review: vi.fn(),
    mutate: vi.fn(),
  };
  testHarness.gitWorkspaceAdapter = gitWorkspaceAdapter;

  return {
    TauriFileTreeAdapter: vi.fn().mockImplementation(() => fileTreeAdapter),
    TauriEditorAdapter: vi.fn().mockImplementation(() => editorAdapter),
    TauriTerminalAdapter: vi.fn().mockImplementation(() => terminalAdapter),
    TauriAiAgentAdapter: vi.fn().mockImplementation(() => aiAgentAdapter),
    TauriPiWorkspaceAgentAdapter: vi.fn().mockImplementation(() => piWorkspaceAgentAdapter),
    TauriSelfUpgradeAdapter: vi.fn().mockImplementation(() => ({
      checkForUpdate: vi.fn().mockRejectedValue(new Error("Self-upgrade unavailable in test")),
      applyUpdate: vi.fn().mockRejectedValue(new Error("Self-upgrade unavailable in test")),
      restartApp: vi.fn().mockResolvedValue(undefined),
    })),
    TauriEditorSessionAdapter: vi.fn().mockImplementation(() => ({
      readSession: vi.fn().mockResolvedValue({
        version: 1,
        openFiles: [],
        activeFilePath: null,
      }),
      saveSession: vi.fn(async (snapshot: unknown) => snapshot),
    })),
    TauriLocalDiscoveryAdapter: vi.fn().mockImplementation(() => ({
      browseLocalServices: vi.fn().mockResolvedValue({
        provider: "synapse-mdns",
        platform: "linux",
        apiMajor: null,
        available: false,
        limited: false,
        observations: 0,
        resolverFailures: 0,
        reason: "unavailable-in-test",
        records: [],
      }),
    })),
    TauriConnectionProfileAdapter: vi.fn().mockImplementation(() => ({
      listProfiles: vi.fn().mockResolvedValue([]),
      saveProfile: vi.fn(async (profile: unknown) => profile),
      removeProfile: vi.fn().mockResolvedValue(undefined),
      getWindowAssignment: vi.fn().mockResolvedValue(null),
      assignWindowProfile: vi.fn(),
      probeTransportAvailability: vi.fn().mockResolvedValue({
        transport: "direct",
        availability: "available",
        platform: "linux",
        detectedInterfaces: [],
        detectedProfiles: [],
        reason: null,
      }),
    })),
    TauriLocalModelPresetPersistence: vi.fn().mockImplementation(() => ({
      read: vi.fn().mockResolvedValue(null),
      write: vi.fn().mockResolvedValue(undefined),
    })),
    createTauriAdapters: vi.fn(() => ({
      gitWorkspaceAdapter,
      fileTreeAdapter,
      editorAdapter,
      terminalAdapter,
      aiAgentAdapter,
      piWorkspaceAgentAdapter,
      workspaceAdapter,
      clipboardAdapter,
      refactorKitAdapter,
      languageSessionAdapter,
      documentSyncAdapter: languageSessionAdapter,
      javaIntelligenceAdapter,
      javaLspRefactoringAdapter: {
        getCapabilities: (...args: unknown[]) => testHarness.javaLspRefactoringAdapter.getCapabilities(...args),
        preview: (...args: unknown[]) => testHarness.javaLspRefactoringAdapter.preview(...args),
      },
      xcom2ModuleConfigurationAdapter,
      xcom2ModuleScannerAdapter,
      xcom2SetupAdapter,
      xcom2SetupMonitorAdapter,
      xcom2NativeActivationEvidenceAdapter,
      xcom2ProjectBuildRecipeInspectionAdapter,
    })),
    TauriWorkspaceChangesAdapter: vi.fn().mockImplementation(() => ({
      listModifiedFiles: vi.fn().mockResolvedValue([]),
    })),
    TauriReadOnlyDiffAdapter: vi.fn().mockImplementation(() => ({
      produceDiff: vi.fn().mockResolvedValue({ kind: "unavailable", reason: "mock desktop" }),
    })),
    TauriEditorOpenRangeAdapter: vi.fn().mockImplementation(() => ({
      openRange: (range: unknown) => testHarness.openAgentRange(range),
    })),
    readKotlinDefinition: vi.fn(),
    readKotlinTypeDefinition: vi.fn(),
    readKotlinDraftTypeDefinition: vi.fn(),
    readKotlinTestSource: vi.fn(),
    readKotlinReferences: vi.fn(),
    readKotlinDraftDefinition: vi.fn(),
    readKotlinDraftReferences: vi.fn(),
    readKotlinImplementations: vi.fn(),
    readKotlinTypeHierarchy: vi.fn(),
    readKotlinCallHierarchy: vi.fn(),
    discoverKotlinCompiler: vi.fn(),
    readRefactorKitDocumentSymbols: vi.fn(),
    readRefactorKitRuntimePreference: vi.fn().mockResolvedValue({ savedRoot: null, activeRoot: null, restartRequired: false, error: null }),
    saveRefactorKitRuntimePreference: vi.fn(),
    readKotlinCompilerSettings: vi.fn().mockResolvedValue(null),
    saveKotlinCompilerSettings: vi.fn().mockResolvedValue(undefined),
    readKotlinDiagnostics: vi.fn(),
    readKotlinDraftDiagnostics: vi.fn(),
    readKotlinDraft: vi.fn(),
    previewKotlinRename: vi.fn(),
    readKotlinChangeSignatureParameters: vi.fn(),
    previewKotlinReorderParameters: vi.fn(),
    previewKotlinChangeReturnType: vi.fn(),
    applyKotlinEdit: vi.fn(),
    rollbackKotlinEdit: vi.fn(),
    readKotlinStyleRevisions: vi.fn(async (_workspaceId: string, _generation: number, paths: readonly string[]) =>
      paths.map(() => null as string | null)),
    readKotlinStructure: vi.fn(),
    readKotlinDraftOutline: vi.fn(),
    searchKotlinWorkspaceSymbols: vi.fn(),
    readKotlinScriptDraftOutline: vi.fn(),
    readKotlinScriptParameterHints: vi.fn(),
  };
});

// ---------------------------------------------------------------------------
// Mock UI components that may rely on CSS or external assets
// ---------------------------------------------------------------------------
vi.mock("../features/java-execution/JavaExecutionPanel", async importOriginal => {
  const actual = await importOriginal<typeof import("../features/java-execution/JavaExecutionPanel")>();
  return {
    ...actual,
    JavaExecutionPanel: (props: Parameters<typeof actual.JavaExecutionPanel>[0]) => {
      testHarness.openReportedJavaTestSource = props.onOpenTestSource;
      return <actual.JavaExecutionPanel {...props} />;
    },
  };
});

vi.mock("../features/java-execution/useJavaExecutionController", async importOriginal => {
  const actual = await importOriginal<typeof import("../features/java-execution/useJavaExecutionController")>();
  return {
    ...actual,
    useJavaExecutionController: (options: Parameters<typeof actual.useJavaExecutionController>[0]) => {
      const controller = actual.useJavaExecutionController(options);
      const snapshot: JavaExecutionSnapshot | undefined = testHarness.debuggerFrameSnapshot;
      return snapshot ? { ...controller, snapshot } : controller;
    },
  };
});

vi.mock("@ide/ui", async () => ({
  javaReviewPaletteCommands: (await import("../../../../packages/ui/src/components/Editor/javaReviewPalette")).javaReviewPaletteCommands,
  ModalDialog: (await import("../../../../packages/ui/src/components/ui/ModalDialog")).ModalDialog,
  WelcomeCreateFile: (await import("../../../../packages/ui/src/components/Editor/WelcomeCreateFile")).WelcomeCreateFile,
  RefactorKitPatchDiff: (await import("../../../../packages/ui/src/components/RefactorKitPatchDiff")).RefactorKitPatchDiff,
  UnifiedDiffView: (await import("../../../../packages/ui/src/components/ui/UnifiedDiffView")).UnifiedDiffView,
  Button: (props: React.ComponentProps<"button">) => <button {...props} />,
  Icon: ({ type }: any) => <span data-testid={`icon-${type}`} />,
  CommandPalette: ({ commands }: { commands: readonly any[] }) => {
    testHarness.latestCommandPaletteCommands = commands;
    return null;
  },
  JavaProjectTextSearchPanel: ({
    focusRequest = 0,
    onFocusRequestHandled,
  }: {
    focusRequest?: number;
    onFocusRequestHandled?(request: number): void;
  }) => {
    const input = useRef<HTMLInputElement>(null);
    useEffect(() => {
      if (focusRequest <= 0) return;
      input.current?.focus();
      onFocusRequestHandled?.(focusRequest);
    }, [focusRequest, onFocusRequestHandled]);
    return <input ref={input} placeholder="Text to find in project" />;
  },
  PanelLayout: ({
    leftSidebar,
    explorerActivityLabel = "Explorer",
    searchActivityContent,
    activityContributions = [],
    activeActivity = "explorer",
    onActivityChange,
    onToggleLeftSidebar,
    onToggleBottomPanel,
    mainContent,
    rightSidebarContent,
    rightSidebarOpen = true,
    rightSidebarToggle,
    bottomContent,
    statusBarRight,
  }: any) => {
    const { entries, entryByView } = organiseActivities(activityContributions);
    const selectedEntry = entryByView.get(activeActivity);
    const contribution = selectedEntry?.views.find(
      (candidate: any) => candidate.id === activeActivity,
    );
    const selectedActivity =
      activeActivity === "search" ? activeActivity : selectedEntry?.id ?? "explorer";
    const selectableActivities = [
      "explorer",
      ...(searchActivityContent === undefined ? [] : ["search"]),
      ...entries.keys(),
    ];
    const selectActivity = (activity: string) => {
      const entry = entries.get(activity);
      const view = entry === selectedEntry ? contribution : entry?.views[0];
      onActivityChange?.(view?.id ?? activity);
    };
    const selectAdjacentActivity = (event: any, activity: string) => {
      const currentIndex = selectableActivities.indexOf(activity);
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault();
        selectActivity(selectableActivities[(currentIndex + 1) % selectableActivities.length]);
      }
    };
    testHarness.latestPanelLayoutProps = {
      activeActivity,
      activityContributions: Object.freeze(
        activityContributions.filter(
          (candidate: any) => candidate.id !== "java-intelligence" && candidate.id !== "structure" && candidate.id !== "git-source-control",
        ),
      ),
      allActivityContributions: activityContributions,
      hasSearchActivityContent: searchActivityContent !== undefined,
      onActivityChange,
      onToggleLeftSidebar,
      onToggleBottomPanel,
    };
    return (
      <div data-testid="PanelLayout" data-active-activity={activeActivity}>
        <div role="tablist" aria-label="Primary activity">
          <button
            type="button"
            role="tab"
            aria-selected={selectedActivity === "explorer"}
            onClick={() => onActivityChange?.("explorer")}
            onKeyDown={(event) => selectAdjacentActivity(event, "explorer")}
          >
            {explorerActivityLabel}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={selectedActivity === "search"}
            disabled={searchActivityContent === undefined || !onActivityChange}
            onClick={() => onActivityChange?.("search")}
            onKeyDown={(event) => selectAdjacentActivity(event, "search")}
          >
            Search
          </button>
          {Array.from(entries.values(), (candidate) => (
            <button
              key={candidate.id}
              type="button"
              role="tab"
              aria-selected={selectedActivity === candidate.id}
              title={candidate.title}
              onClick={() => selectActivity(candidate.id)}
              onKeyDown={(event) => selectAdjacentActivity(event, candidate.id)}
            >
              {candidate.label}
            </button>
          ))}
        </div>
        {rightSidebarToggle ? (
          <button type="button" aria-expanded={rightSidebarOpen && Boolean(rightSidebarContent)}
            disabled={rightSidebarToggle.disabled} onClick={rightSidebarToggle.onToggle}>
            {rightSidebarToggle.label}
          </button>
        ) : null}
        {selectedEntry && selectedEntry.views.length > 1 ? (
          <select aria-label={`${selectedEntry.label} view`} value={contribution?.id}
            onChange={(event) => onActivityChange?.(event.target.value)}>
            {selectedEntry.views.map((view) => <option key={view.id} value={view.id}>{view.label}</option>)}
          </select>
        ) : null}
        {selectedActivity === "search"
          ? searchActivityContent
          : contribution
            ? contribution.content
            : leftSidebar}
        {mainContent}
        {rightSidebarContent ? <div data-testid="RightSidebar" hidden={!rightSidebarOpen}>{rightSidebarContent}</div> : null}
        {typeof bottomContent === "function" ? bottomContent(true) : bottomContent}
        {statusBarRight}
      </div>
    );
  },
  PiWorkspaceAgentScreen: (props: any) => (
    <section
      data-testid="PiWorkspaceAgentScreen"
      data-workspace-id={props.workspaceId}
      data-process-state={props.attachment?.session?.processState ?? "attaching"}
      aria-label={`Pi Agent for ${props.workspaceName}`}
    >
      <span>Native Pi TUI</span>
      <button type="button" onClick={() => void props.onOpenRange?.("src/First.ts", 2, 4)}>
        Open first hunk
      </button>
      <button type="button" onClick={() => void props.onOpenChangedFile?.("src/Second.ts")}>
        Open second changed file
      </button>
      <button type="button" onClick={() => void props.onDetach?.()}>
        Detach
      </button>
      {props.attachment?.session?.processState === "stopped" ? (
        <button type="button" onClick={() => void props.onStart()}>
          Restart Pi
        </button>
      ) : (
        <button type="button" onClick={() => void props.onStop({
          workspaceId: props.workspaceId,
          processGeneration: props.attachment.session.processGeneration,
          attachmentGeneration: props.attachment.attachmentGeneration,
        })}>
          Stop Pi
        </button>
      )}
      <button type="button" onClick={() => void props.onRefreshAccessories()}>
        Resources
      </button>
    </section>
  ),
  SemanticSymbolSearchPanel: (props: any) => {
    testHarness.latestSemanticSymbolSearchProps = props;
    return (
      <div
        data-testid="SemanticSymbolSearchPanel"
        data-language={props.language}
        data-query={props.query}
        data-snapshot-state={props.snapshotState}
        data-evidence-state={props.evidenceState}
        data-availability={props.availability}
        data-result-limit={String(props.resultLimit)}
      >
        Semantic symbol search
      </div>
    );
  },
  Xcom2ProjectRecognitionPanel: (props: any) => {
    testHarness.latestXcom2ProjectRecognitionPanelProps = props;
    const recognitionSnapshot = props.recognitionSnapshot ?? props.snapshot;
    const renderedDecisions = props.activeProjectDecisions ?? props.activeDecisions;
    return (
      <section
        data-testid="Xcom2ProjectRecognitionPanel"
        data-workspace={recognitionSnapshot.workspaceId}
        data-active-count={String(renderedDecisions.length)}
        aria-label="XCOM 2 Project"
      >
        <h2>XCOM 2 Project</h2>
        {renderedDecisions.map((decision: any) => (
          <div key={decision.moduleRoot}>{decision.moduleRoot}</div>
        ))}
        {props.diagnosticPresentation ? (
          <div role="alert">
            <strong>{props.diagnosticPresentation.title}</strong>
            <span>Project file: {props.diagnosticPresentation.projectFileLabel}</span>
            <span>{props.diagnosticPresentation.summary}</span>
            <span>{props.diagnosticPresentation.remediation}</span>
            <code>{props.diagnosticPresentation.supportIdentifier}</code>
          </div>
        ) : null}
      </section>
    );
  },
  Xcom2ProjectFoundryDialog: (props: any) => {
    testHarness.latestProjectFoundryDialogProps = props;
    const terminal = props.creationState?.kind === "attention";
    return (
      <div
        role="dialog"
        aria-label="New XCOM 2 Project"
        data-testid="Xcom2ProjectFoundryDialog"
        data-view-state={props.viewState.kind}
        data-creation-state={props.creationState?.kind ?? ""}
      >
        <label>
          EMPT repository
          <input value={props.sourceRepository} readOnly disabled={terminal} />
        </label>
        <button
          type="button"
          disabled={terminal}
          onClick={() => void props.onSelectSourceRepository()}
        >
          Select EMPT repository
        </button>
        <label>
          Destination parent
          <input value={props.destinationParent} readOnly disabled={terminal} />
        </label>
        <button
          type="button"
          disabled={terminal}
          onClick={() => void props.onSelectDestinationParent()}
        >
          Select Destination parent
        </button>
        <label>
          ModId
          <input
            value={props.modId}
            disabled={terminal}
            onChange={(event) => props.onModIdChange(event.target.value)}
          />
        </label>
        <label>
          Final project location
          <input value={props.finalProjectLocation ?? ""} readOnly disabled={terminal} />
        </label>
        {props.viewState.kind === "ready" ? (
          <output>{props.viewState.plan.planDigest}</output>
        ) : props.viewState.kind === "refused" ? (
          <div role="alert">{props.viewState.code}</div>
        ) : null}
        {props.creationState?.kind === "creating" ? (
          <div role="status">Creating project…</div>
        ) : null}
        {props.creationState?.kind === "created" ? (
          <div role="status">
            Project created
            <span>{props.creationState.receipt.finalProjectLocation}</span>
          </div>
        ) : null}
        {props.creationState?.kind === "attention" ? (
          <section role="alert" aria-atomic="true">
            <h3>{props.creationState.presentation.title}</h3>
            <dl>
              <dt>Summary</dt>
              <dd>{props.creationState.presentation.summary}</dd>
              <dt>Remediation</dt>
              <dd>{props.creationState.presentation.remediation}</dd>
              <dt>Support code</dt>
              <dd>{props.creationState.presentation.supportCode}</dd>
            </dl>
          </section>
        ) : null}
        <button type="button" onClick={() => void props.onCancel()}>
          Cancel
        </button>
        <button
          type="button"
          disabled={terminal || !props.sourceRepository || !props.destinationParent || !props.modId}
          onClick={() => void props.onPreview(props.modId)}
        >
          Preview
        </button>
        {props.viewState.kind === "ready" && props.creationState?.kind !== "unavailable" ? (
          <button
            type="button"
            disabled={terminal || props.creationState?.kind !== "ready"}
            onClick={() => void props.onCreateProject?.(props.viewState.plan.planDigest)}
          >
            Create project
          </button>
        ) : null}
      </div>
    );
  },
  LeftSidebar: ({ children, workspaceContent, filesExpanded, onFilesExpandedChange,
    workspacesExpanded, onWorkspacesExpandedChange }: any) => {
    return (
      <div data-testid="LeftSidebar">
        <section>
          <button
            type="button"
            aria-expanded={filesExpanded}
            onClick={() => onFilesExpandedChange(!filesExpanded)}
          >
            File Explorer
          </button>
          {filesExpanded ? <div data-testid="FilesSection">{children}</div> : null}
        </section>
        {workspaceContent ? (
          <section>
            <button
              type="button"
              aria-expanded={workspacesExpanded}
              onClick={() => onWorkspacesExpandedChange(!workspacesExpanded)}
            >
              Workspace Explorer
            </button>
            {workspacesExpanded ? (
              <div data-testid="WorkspacesSection">{workspaceContent}</div>
            ) : null}
          </section>
        ) : null}
      </div>
    );
  },
  WorkspaceExplorer: ({
    registry,
    currentWorkspaceId,
    currentWorkspace,
    onSwitchWorkspace,
    onRefresh,
    isLoading,
    isSwitching,
    switchingWorkspaceId,
    error,
  }: any) => {
    const activeId = currentWorkspaceId ?? currentWorkspace?.id ?? registry?.currentWorkspaceId;
    const disabled = isLoading || isSwitching || switchingWorkspaceId != null;
    return (
      <div data-testid="WorkspaceExplorer" aria-busy={disabled}>
        <button type="button" disabled={disabled} onClick={() => onRefresh?.()}>
          Refresh Workspaces
        </button>
        {error ? <div role="alert">{String(error)}</div> : null}
        {isLoading ? <div role="status">Loading workspaces…</div> : null}
        <div role="listbox" aria-label="Registered workspaces">
          {(registry?.workspaces ?? []).map((workspace: any) => (
            <button
              key={workspace.id}
              type="button"
              role="option"
              aria-selected={workspace.id === activeId}
              disabled={disabled || workspace.id === activeId}
              onClick={() => onSwitchWorkspace?.(workspace.id)}
            >
              {workspace.name}
              {workspace.id === activeId ? " Current" : ""}
            </button>
          ))}
        </div>
      </div>
    );
  },
  BottomPanel: ({ tabs, onTabActivate, children }: any) => (
    <div data-testid="BottomPanel">
      <div role="tablist" aria-label="Bottom panel tabs">
        {tabs.map((tab: any) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={tab.isActive}
            aria-label={tab.badge ? `${tab.label}, ${tab.badge.ariaLabel}` : tab.label}
            data-scope={tab.scope}
            data-has-icon={String(tab.icon !== undefined)}
            data-badge-count={String(tab.badge?.count ?? "")}
            data-badge-severity={tab.badge?.severity ?? ""}
            title={tab.title}
            onClick={() => onTabActivate(tab.id)}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>
      {children}
    </div>
  ),
  FileTree: (props: any) => {
    const [menuOpen, setMenuOpen] = useState(false);
    if (testHarness.useRealFileTreeComponent) return <RealFileTree {...props} />;
    const {
      onSelect,
      selectedDirectoryPath,
      onSelectDirectory,
      onFocusDirectory,
      onPasteJavaClass,
      onCreateFile,
      onCreateFolder,
    } = props;
    const directory = { id: "folder-src", name: "src", path: "src", type: "folder" };
    const otherDirectory = { id: "folder-lib", name: "lib", path: "lib", type: "folder" };
    return (
      <div
        data-testid="FileTree"
        tabIndex={0}
        data-selected-directory={selectedDirectoryPath ?? ""}
        onKeyDown={(event) => {
          if (
            (event.ctrlKey || event.metaKey) &&
            event.key.toLowerCase() === "v" &&
            selectedDirectoryPath === "src"
          ) {
            event.preventDefault();
            onPasteJavaClass?.(directory);
          }
        }}
      >
        <button
          type="button"
          data-testid="directory-src"
          onClick={() => onSelectDirectory?.(directory)}
          onFocus={() => onFocusDirectory?.(directory)}
          onContextMenu={(event) => {
            event.preventDefault();
            onSelectDirectory?.(directory);
            setMenuOpen(true);
          }}
        >
          src
        </button>
        <button
          type="button"
          data-testid="directory-lib"
          onClick={() => onSelectDirectory?.(otherDirectory)}
          onFocus={() => onFocusDirectory?.(otherDirectory)}
        >
          lib
        </button>
        {menuOpen ? (
          <>
            <button
              type="button"
              onClick={() => {
                void onCreateFile?.(directory, "NewType.java");
                setMenuOpen(false);
              }}
            >
              New File…
            </button>
            <button
              type="button"
              onClick={() => {
                void onCreateFolder?.(directory, "example");
                setMenuOpen(false);
              }}
            >
              New Folder…
            </button>
            <button
              type="button"
              onClick={() => {
                onPasteJavaClass?.(directory);
                setMenuOpen(false);
              }}
            >
              Paste Java Class from Clipboard
            </button>
          </>
        ) : null}
        <button
          type="button"
          data-testid="file-src-main"
          onClick={() =>
            onSelect({ id: "file-main.tsx", name: "main.tsx", path: "src/main.tsx", type: "file" })
          }
        >
          main.tsx
        </button>
        <button
          type="button"
          data-testid="file-src-main-java"
          onClick={() =>
            onSelect({
              id: "file-main.java",
              name: "Main.java",
              path: "src/Main.java",
              type: "file",
            })
          }
        >
          Main.java
        </button>
        <button
          type="button"
          data-testid="file-src-other"
          onClick={() =>
            onSelect({ id: "file-other.ts", name: "other.ts", path: "src/other.ts", type: "file" })
          }
        >
          other.ts
        </button>
      </div>
    );
  },
  ExternalJavaImportPreviewDialog: ({
    status,
    selectedTargetDirectory,
    plan,
    result,
    unavailableReason,
    errorMessage,
    onCancel,
    onApply,
  }: any) => (
    <div role="dialog" aria-label="Paste Java Class from Clipboard" data-status={status}>
      <span>{selectedTargetDirectory}</span>
      <span>{unavailableReason ?? errorMessage}</span>
      <span>{plan?.summary}</span>
      <pre data-testid="external-java-plan">{plan ? JSON.stringify(plan) : ""}</pre>
      <span>{result?.transactionId}</span>
      <button type="button" onClick={onCancel}>
        Cancel import
      </button>
      <button type="button" disabled={!plan || status !== "preview"} onClick={() => onApply(plan)}>
        Apply Import
      </button>
    </div>
  ),
  JavaRefactoringPreviewDialog: (props: any) => {
    testHarness.latestJavaRefactoringDialogProps = props;
    const dialog = props.dialog;
    return (
      <div
        role="dialog"
        aria-label="Java Refactor"
        data-status={dialog.status}
        data-operation={dialog.operation}
        data-rollback-advertised={String(props.rollbackAdvertised)}
      >
        <span data-testid="java-refactor-operation">{dialog.operation}</span>
        <span data-testid="java-refactor-target-path">{dialog.target.path}</span>
        <span>{dialog.selection?.workspaceId ?? "Not authorized"}</span>
        <span>{dialog.message ?? ""}</span>
        <pre data-testid="java-refactor-plan">{dialog.plan ? JSON.stringify(dialog.plan) : ""}</pre>
        <span>{dialog.result?.transactionId ?? ""}</span>
        <span>{dialog.rollback?.transactionId ?? ""}</span>
        <button type="button" onClick={() => props.onSetOperation("move-class")}>
          Set operation
        </button>
        <button
          type="button"
          onClick={() => props.onSetTarget({ ...dialog.target, path: "b.java" })}
        >
          Set target
        </button>
        <button type="button" onClick={props.onPreview}>
          Preview
        </button>
        <button
          type="button"
          disabled={dialog.status !== "preview" || !dialog.plan}
          onClick={() => props.onApply(dialog.plan)}
        >
          Apply
        </button>
        <button
          type="button"
          disabled={dialog.status !== "applied" || !dialog.result}
          onClick={() => props.onRollback(dialog.result)}
        >
          Rollback
        </button>
        <button
          type="button"
          disabled={
            dialog.status !== "preview" &&
            dialog.status !== "loading" &&
            dialog.status !== "applying"
          }
          onClick={props.onDiscard}
        >
          Discard
        </button>
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    );
  },
  Editor: ({
    content,
    filePath,
    tabs,
    onTabActivate,
    onTabClose,
    revealRequest,
    diagnostics,
    onChange,
    emptyContent,
    javaSemantics,
    onGoToKotlinDefinition,
    onGoToKotlinTypeDefinition,
    onFindKotlinReferences,
    onReviewKotlinRename,
    onReviewKotlinExtractMethod,
    onReviewKotlinExtractVariable,
    onReviewKotlinInlineMethod,
    onReviewKotlinInlineVariable,
    kotlinDraftAssist,
    kotlinDraftAssistRevision,
    kotlinUsageHighlights,
    onKotlinBufferCommandsChange,
    isLoading,
  }: any) => {
    testHarness.latestJavaSemantics = javaSemantics;
    testHarness.kotlinNavigation = {
      definition: onGoToKotlinDefinition, typeDefinition: onGoToKotlinTypeDefinition,
      references: onFindKotlinReferences, rename: onReviewKotlinRename,
      extractMethod: onReviewKotlinExtractMethod, extractVariable: onReviewKotlinExtractVariable,
      inlineMethod: onReviewKotlinInlineMethod, inlineVariable: onReviewKotlinInlineVariable,
    };
    testHarness.kotlinDraftAssist = kotlinDraftAssist;
    testHarness.publishKotlinBufferCommands = onKotlinBufferCommandsChange;
    testHarness.activateEditorTab = onTabActivate;
    return (
      <div
        data-testid="Editor"
        data-content={content}
        data-file-path={filePath}
        data-kotlin-assist-revision={kotlinDraftAssistRevision}
        data-kotlin-usage-highlights={JSON.stringify(kotlinUsageHighlights?.ranges ?? [])}
        data-tabs-count={tabs?.length ?? 0}
        data-has-tab-close={String(typeof onTabClose === "function")}
        data-reveal-file-path={revealRequest?.filePath ?? ""}
        data-reveal-line={revealRequest?.line ?? ""}
        data-reveal-column={revealRequest?.column ?? ""}
        data-reveal-request-id={revealRequest?.requestId ?? ""}
        data-diagnostics-count={diagnostics?.length ?? 0}
        data-has-java-semantics={String(javaSemantics !== undefined)}
        data-java-workspace={javaSemantics?.context?.workspaceId ?? ""}
        data-java-generation={javaSemantics?.context?.generation ?? ""}
        data-java-path={javaSemantics?.context?.document.path ?? ""}
        data-java-uri={javaSemantics?.context?.document.uri ?? ""}
        data-java-version={javaSemantics?.context?.document.version ?? ""}
        data-is-loading={String(isLoading)}
      >
        {filePath === "" ? (
          emptyContent
        ) : isLoading ? (
          <div role="status">
            <strong>{filePath.split("/").pop()}</strong> Opening editor…
          </div>
        ) : (
          <div data-testid="monaco-editor">Monaco</div>
        )}
        <button type="button" onClick={() => onChange?.("edited Java source")}>
          Edit active file
        </button>
        <button type="button" onClick={() => onTabClose?.(filePath)}>
          Close active file
        </button>

      </div>
    );
  },
  ProblemsPanel: (await import("../../../../packages/ui/src/components/ProblemsPanel/ProblemsPanel")).ProblemsPanel,
  Terminal: ({ commandHistory, onClear }: any) => (
    <div
      data-testid="Terminal"
      data-history-size={commandHistory?.length ?? 0}
      data-has-clear={String(typeof onClear === "function")}
    />
  ),
  AiAgentPanel: ({
    messages,
    isAvailable,
    isEnabled,
    isSending,
    error,
    commands = [],
    isLoadingCommands,
    commandsError,
    onRefreshCommands,
    onSendPrompt,
    onOpenSettings,
  }: any) => (
    <div
      data-testid="AiAgentPanel"
      data-available={String(isAvailable)}
      data-enabled={String(isEnabled)}
      data-sending={String(isSending)}
      data-command-count={String(commands.length)}
      data-loading-commands={String(isLoadingCommands)}
    >
      {!isEnabled ? <div>Pi Agent disabled</div> : null}
      {isEnabled && !isAvailable ? <div>Pi Agent not available</div> : null}
      {error ? <div role="alert">{error}</div> : null}
      {commandsError ? <div role="alert">{commandsError}</div> : null}
      <button type="button" onClick={() => onOpenSettings?.()}>
        Open Settings
      </button>
      <button type="button" disabled={isLoadingCommands} onClick={() => onRefreshCommands?.()}>
        Refresh Commands
      </button>
      <div data-testid="AiAgentCommands">
        {commands.map((command: any) => (
          <button
            key={`${command.source}-${command.name}`}
            type="button"
            onClick={() => {
              const prompt = document.querySelector<HTMLTextAreaElement>('textarea[name="prompt"]');
              if (prompt) prompt.value = `/${command.name} `;
            }}
          >
            Use /{command.name}
          </button>
        ))}
      </div>
      <div data-testid="AiAgentMessages">
        {messages.map((message: any) => (
          <div key={message.id ?? `${message.role}-${message.content}`}>
            {message.role}: {message.content}
          </div>
        ))}
      </div>
      <form
        onSubmit={(event: any) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          void onSendPrompt(String(data.get("prompt") ?? ""));
        }}
      >
        <textarea
          aria-label="Prompt"
          name="prompt"
          disabled={!isEnabled || !isAvailable || isSending}
        />
        <button type="submit" disabled={!isEnabled || !isAvailable || isSending}>
          Send
        </button>
      </form>
    </div>
  ),
  Xcom2SetupPanel: ({ snapshot, plan, isLoading, error, isStale, onRefresh, onPlanSetup }: any) => (
    <div
      data-testid="Xcom2SetupPanel"
      data-workspace={snapshot?.workspaceId ?? ""}
      data-generation={String(snapshot?.generation ?? "")}
      data-plan-state={plan?.state ?? ""}
      data-loading={String(isLoading)}
      data-stale={String(isStale)}
    >
      <div>Built-in · Experimental</div>
      <div>Feature ID ide.xcom2-wotc · Currently non-removable</div>
      {error ? <div role="alert">{error}</div> : null}
      {(snapshot?.products ?? []).map((product: any) => (
        <div key={product.product.appId}>
          {product.product.name}: {product.lifecycle} {product.downloadPercentage}%
        </div>
      ))}
      {snapshot?.products?.length === 0 ? <div>Steam products not found.</div> : null}
      <button type="button" disabled={isLoading} onClick={() => onRefresh?.()}>
        Refresh now
      </button>
      <button type="button" disabled={!snapshot || !onPlanSetup} onClick={() => onPlanSetup?.()}>
        Plan Setup
      </button>
    </div>
  ),
  JavaIntelligencePanel: ({
    focusWorkspaceSymbolSearch,
    status,
    isChecking,
    error,
    isRunning,
    runningOperation,
    latestOperation,
    result,
    symbol,
    onSymbolChange,
    onRefresh,
    onScan,
    onDiagnostics,
    onSymbols,
    onDefinition,
    onReferences,
    onNavigateLocation,
    languageServiceStatus,
    isLanguageServiceRefreshing,
    onStartLanguageService,
    onStopLanguageService,
    onRestartLanguageService,
    onRefreshLanguageService,
  }: any) => {
    const lookupsDisabled = !status?.available || isRunning || !symbol.trim();
    return (
      <div
        data-testid="JavaIntelligencePanel"
        data-available={String(status?.available ?? false)}
        data-checking={String(isChecking)}
        data-running={String(isRunning)}
        data-running-operation={runningOperation ?? ""}
        data-latest-operation={latestOperation ?? ""}
        data-language-state={languageServiceStatus?.state ?? ""}
        data-language-workspace={languageServiceStatus?.workspaceId ?? ""}
        data-language-generation={String(languageServiceStatus?.generation ?? "")}
        data-document-sync={String(languageServiceStatus?.capabilities?.documentSync ?? false)}
        data-language-refreshing={String(isLanguageServiceRefreshing)}
        data-symbol-search-focus={String(focusWorkspaceSymbolSearch ?? 0)}
      >
        <div>{status?.version ? `RefactorKit ${status.version}` : "RefactorKit unavailable"}</div>
        <div role="status">JDT LS {languageServiceStatus?.state ?? "not checked"}</div>
        {languageServiceStatus?.lastError ? (
          <div role="alert">{languageServiceStatus.lastError}</div>
        ) : null}
        {!languageServiceStatus?.capabilities?.documentSync ? (
          <div>Document sync unavailable</div>
        ) : null}
        <button type="button" onClick={() => onStartLanguageService?.()}>
          Start JDT LS
        </button>
        <button type="button" onClick={() => onStopLanguageService?.()}>
          Stop JDT LS
        </button>
        <button type="button" onClick={() => onRestartLanguageService?.()}>
          Restart JDT LS
        </button>
        <button type="button" onClick={() => onRefreshLanguageService?.()}>
          Refresh JDT LS
        </button>
        {error ? <div role="alert">{error}</div> : null}
        {result ? <pre aria-label="RefactorKit operation output">{result.stdout}</pre> : null}
        {result?.locations?.map((location: any, index: number) => (
          <button
            key={`${location.path}-${location.line}-${location.column ?? ""}-${index}`}
            type="button"
            onClick={() => onNavigateLocation?.(location)}
          >
            {location.path}:{location.line}
            {location.column === undefined ? "" : `:${location.column}`}
          </button>
        ))}
        <button type="button" onClick={() => onRefresh()}>
          Refresh RefactorKit
        </button>
        <button type="button" onClick={() => onScan()}>
          Scan
        </button>
        <button type="button" onClick={() => onDiagnostics()}>
          Diagnostics
        </button>
        <button type="button" onClick={() => onSymbols()}>
          Symbols
        </button>
        <label>
          Symbol selector
          <input
            aria-label="Symbol selector"
            value={symbol}
            onChange={(event) => onSymbolChange(event.currentTarget.value)}
          />
        </label>
        <button
          type="button"
          disabled={lookupsDisabled}
          onClick={() => onDefinition(symbol.trim())}
        >
          Definition
        </button>
        <button
          type="button"
          disabled={lookupsDisabled}
          onClick={() => onReferences(symbol.trim())}
        >
          References
        </button>
      </div>
    );
  },
  AiAgentResponsePanel: ({
    latestResponse,
    messages,
    activities,
    isSending,
    error,
    onClose,
  }: any) => (
    <aside
      data-testid="AiAgentResponsePanel"
      data-sending={String(isSending)}
      data-message-count={String(messages?.length ?? 0)}
      data-activity-count={String(activities?.length ?? 0)}
    >
      {isSending ? <div>Waiting</div> : null}
      {latestResponse ? <div data-testid="AiAgentLatestResponse">{latestResponse}</div> : null}
      {error ? <div role="alert">{error}</div> : null}
      <ol data-testid="AiAgentResponseHistory">
        {(messages ?? []).map((message: any) => (
          <li key={message.id ?? `${message.role}-${message.content}`}>
            {message.role}: {message.content}
          </li>
        ))}
      </ol>
      <ol data-testid="AiAgentActivities">
        {(activities ?? []).map((activity: any) => (
          <li key={activity.id ?? `${activity.type}-${activity.pluginName ?? ""}`}>
            {activity.pluginName ? `${activity.pluginName}: ` : ""}
            {activity.type} {activity.status ? `(${activity.status})` : ""} {activity.detail ?? ""}
          </li>
        ))}
      </ol>
      <button type="button" onClick={() => onClose?.()}>
        Close response
      </button>
    </aside>
  ),
  SettingsPanel: ({
    isOpen,
    languageSettingsExtension,
    requestedSection,
    aiAgentSettings,
    aiAgentStatus,
    workspaceInfo,
    workspaceRegistry,
    xcom2ModuleConfigurationDiagnosticPresentation,
    isXcom2ModuleConfigurationChecking,
    xcom2SetupSnapshot,
    xcom2SetupPlan,
    isXcom2SetupLoading,
    xcom2SetupError,
    isXcom2SetupStale,
    xcom2SetupTransaction,
    xcom2SetupTransactions = [],
    isXcom2SetupTransactionLoading,
    xcom2SetupTransactionError,
    xcom2SetupTransactionProgressEvent,
    javaLanguageServiceStatus,
    isJavaLanguageServiceRefreshing,
    javaRefactorKitStatus,
    javaRefactorKitCapabilities,
    isJavaRefactorKitChecking,
    javaRefactorKitError,
    languageToolingDiagnostics,
    onRequestLanguageToolingDiagnostics,
    onRefreshStatus,
    onRefreshWorkspace,
    onSwitchWorkspace,
    onRefreshXcom2Setup,
    onPlanXcom2Setup,
    onPrepareXcom2Setup,
    onApplyXcom2Setup,
    onCancelXcom2Setup,
    onRollbackXcom2Setup,
    onRecoverXcom2Setup,
    onRefreshXcom2SetupHistory,
    onSaveAiAgentSettings,
    onInstallPiAgent,
    onStartJavaLanguageService,
    onStopJavaLanguageService,
    onRestartJavaLanguageService,
    onRefreshJavaLanguageService,
    onRefreshJavaRefactorKit,
    onClose,
  }: any) => {
    testHarness.latestSettingsPanelDiagnosticPresentation =
      xcom2ModuleConfigurationDiagnosticPresentation ?? null;
    testHarness.latestSettingsPanelConfigurationChecking =
      isXcom2ModuleConfigurationChecking ?? false;
    const [section, setSection] = useState("ai-agents");
    useEffect(() => {
      if (isOpen && requestedSection) setSection(requestedSection);
    }, [isOpen, requestedSection]);
    return isOpen ? (
      <div
        role="dialog"
        aria-label="Settings"
        data-testid="SettingsPanel"
        data-settings-enabled={String(aiAgentSettings?.enabled)}
        data-status-availability={aiAgentStatus?.availability ?? ""}
        data-has-refresh={String(typeof onRefreshStatus === "function")}
        data-has-save={String(typeof onSaveAiAgentSettings === "function")}
        data-has-install={String(typeof onInstallPiAgent === "function")}
        data-has-close={String(typeof onClose === "function")}
      >
        <button
          type="button"
          role="tab"
          aria-selected={section === "ai-agents"}
          onClick={() => setSection("ai-agents")}
        >
          AI Agents
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === "java"}
          onClick={() => setSection("java")}
        >
          Java
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === "xcom2"}
          onClick={() => setSection("xcom2")}
        >
          XCOM 2
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === "workspace"}
          onClick={() => setSection("workspace")}
        >
          Workspace
        </button>
        {section === "workspace" && isXcom2ModuleConfigurationChecking ? (
          <div role="status">Checking XCOM 2 project configuration…</div>
        ) : section === "workspace" && xcom2ModuleConfigurationDiagnosticPresentation ? (
          <div role="alert">
            <strong>{xcom2ModuleConfigurationDiagnosticPresentation.title}</strong>
            <span>
              Project file: {xcom2ModuleConfigurationDiagnosticPresentation.projectFileLabel}
            </span>
            <span>{xcom2ModuleConfigurationDiagnosticPresentation.summary}</span>
            <span>{xcom2ModuleConfigurationDiagnosticPresentation.remediation}</span>
            <code>{xcom2ModuleConfigurationDiagnosticPresentation.supportIdentifier}</code>
          </div>
        ) : null}
        {section === "java" ? (
          <div
            data-testid="JavaIntelligencePanel"
            data-available={String(javaRefactorKitStatus?.available ?? false)}
            data-checking={String(isJavaRefactorKitChecking)}
            data-language-kernel={String(
              javaRefactorKitCapabilities?.languageKernel?.available ?? false,
            )}
            data-language-ids={
              javaRefactorKitCapabilities?.languageKernel?.available
                ? javaRefactorKitCapabilities.languageKernel.schema.adapters
                    .map((adapter: any) => adapter.languageId)
                    .join(",")
                : ""
            }
            data-language-backends={
              javaRefactorKitCapabilities?.languageKernel?.available
                ? javaRefactorKitCapabilities.languageKernel.schema.adapters
                    .map((adapter: any) => adapter.backend)
                    .join(",")
                : ""
            }
            data-language-state={javaLanguageServiceStatus?.state ?? ""}
            data-language-workspace={javaLanguageServiceStatus?.workspaceId ?? ""}
            data-language-generation={String(javaLanguageServiceStatus?.generation ?? "")}
            data-document-sync={String(
              javaLanguageServiceStatus?.capabilities?.documentSync ?? false,
            )}
            data-language-refreshing={String(isJavaLanguageServiceRefreshing)}
            data-diagnostics-state={languageToolingDiagnostics?.state ?? ""}
            data-diagnostics-count={String(languageToolingDiagnostics?.diagnosticCount ?? "")}
          >
            <div>
              {javaRefactorKitStatus?.version
                ? `RefactorKit ${javaRefactorKitStatus.version}`
                : "RefactorKit unavailable"}
            </div>
            <div role="status">JDT LS {javaLanguageServiceStatus?.state ?? "not checked"}</div>
            {languageSettingsExtension}
            {javaRefactorKitCapabilities?.languageKernel?.available ? (
              <div data-testid="RefactorKitDiscovery">
                {javaRefactorKitCapabilities.languageKernel.schema.adapters
                  .map((adapter: any) => `${adapter.languageId}: ${adapter.backend}`)
                  .join("; ")}
              </div>
            ) : null}
            {javaLanguageServiceStatus?.lastError ? (
              <div role="alert">{javaLanguageServiceStatus.lastError}</div>
            ) : null}
            {!javaLanguageServiceStatus?.capabilities?.documentSync ? (
              <div>Document sync unavailable</div>
            ) : null}
            {javaRefactorKitError ? <div role="alert">{javaRefactorKitError}</div> : null}
            <button type="button" onClick={() => onStartJavaLanguageService?.()}>
              Start JDT LS
            </button>
            <button type="button" onClick={() => onStopJavaLanguageService?.()}>
              Stop JDT LS
            </button>
            <button type="button" onClick={() => onRestartJavaLanguageService?.()}>
              Restart JDT LS
            </button>
            <button type="button" onClick={() => onRefreshJavaLanguageService?.()}>
              Refresh JDT LS
            </button>
            <button type="button" onClick={() => onRefreshJavaRefactorKit?.()}>
              Refresh RefactorKit
            </button>
            <button type="button" onClick={() => onRequestLanguageToolingDiagnostics?.()}>
              Request diagnostics
            </button>
            {languageToolingDiagnostics?.message ? (
              <div data-testid="LanguageToolingDiagnosticsMessage">
                {languageToolingDiagnostics.message}
              </div>
            ) : null}
          </div>
        ) : section === "xcom2" ? (
          <div
            data-testid="Xcom2SetupPanel"
            data-workspace={xcom2SetupSnapshot?.workspaceId ?? ""}
            data-generation={String(xcom2SetupSnapshot?.generation ?? "")}
            data-plan-state={xcom2SetupPlan?.state ?? ""}
            data-loading={String(isXcom2SetupLoading)}
            data-stale={String(isXcom2SetupStale)}
            data-transaction={xcom2SetupTransaction?.transactionId ?? ""}
            data-transaction-state={xcom2SetupTransaction?.state ?? ""}
            data-transaction-loading={String(isXcom2SetupTransactionLoading)}
            data-history-count={String(xcom2SetupTransactions.length)}
            data-progress-sequence={String(xcom2SetupTransactionProgressEvent?.sequence ?? "")}
          >
            <div>Built-in · Experimental</div>
            <div>Feature ID ide.xcom2-wotc · Currently non-removable</div>
            {xcom2SetupError ? <div role="alert">{xcom2SetupError}</div> : null}
            {xcom2SetupTransactionError ? (
              <div role="alert">{xcom2SetupTransactionError}</div>
            ) : null}
            {(xcom2SetupSnapshot?.products ?? []).map((product: any) => (
              <div key={product.product.appId}>
                {product.product.name}: {product.lifecycle} {product.downloadPercentage}%
              </div>
            ))}
            {xcom2SetupSnapshot?.products?.length === 0 ? (
              <div>Steam products not found.</div>
            ) : null}
            <button
              type="button"
              disabled={isXcom2SetupLoading}
              onClick={() => onRefreshXcom2Setup?.()}
            >
              Refresh now
            </button>
            <button
              type="button"
              disabled={!xcom2SetupSnapshot || !onPlanXcom2Setup}
              onClick={() => onPlanXcom2Setup?.()}
            >
              Plan Setup
            </button>
            <button type="button" onClick={() => onPrepareXcom2Setup?.()}>
              Prepare transaction
            </button>
            <button type="button" onClick={() => onRefreshXcom2SetupHistory?.()}>
              Refresh history
            </button>
            {xcom2SetupTransaction?.applyAvailability?.allowed ? (
              <button
                type="button"
                onClick={() =>
                  onApplyXcom2Setup?.(
                    xcom2SetupTransaction.transactionId,
                    xcom2SetupTransaction.reviewedOperationDigest.digest,
                  )
                }
              >
                Apply reviewed transaction
              </button>
            ) : null}
            {xcom2SetupTransaction ? (
              <button
                type="button"
                onClick={() => onCancelXcom2Setup?.(xcom2SetupTransaction.transactionId)}
              >
                Cancel transaction
              </button>
            ) : null}
            {xcom2SetupTransaction?.rollbackAvailable ? (
              <button
                type="button"
                onClick={() => onRollbackXcom2Setup?.(xcom2SetupTransaction.transactionId)}
              >
                Confirm rollback
              </button>
            ) : null}
            {xcom2SetupTransaction &&
            ["partial", "recovery-required", "rollback-conflict"].includes(
              xcom2SetupTransaction.state,
            ) ? (
              <button
                type="button"
                onClick={() => onRecoverXcom2Setup?.(xcom2SetupTransaction.transactionId)}
              >
                Recover transaction
              </button>
            ) : null}
            <ol aria-label="Setup transaction history">
              {xcom2SetupTransactions.map((transaction: any) => (
                <li key={transaction.transactionId}>
                  {transaction.transactionId}: {transaction.state}
                </li>
              ))}
            </ol>
          </div>
        ) : null}
        <button type="button" onClick={() => onRefreshWorkspace?.()}>
          Refresh workspace
        </button>
        {(workspaceRegistry?.workspaces ?? [])
          .filter((workspace: any) => workspace.id !== workspaceInfo?.id)
          .map((workspace: any) => (
            <button
              key={workspace.id}
              type="button"
              onClick={() => onSwitchWorkspace?.(workspace.id)}
            >
              Switch to {workspace.name} in Settings
            </button>
          ))}
        <button type="button" onClick={() => onClose?.()}>
          Close settings
        </button>
      </div>
    ) : null;
  },
}));

// ---------------------------------------------------------------------------
// Mock CSS imports that vite would normally handle
// ---------------------------------------------------------------------------
vi.mock("@ide/ui/styles/globals.css", () => "");

// ---------------------------------------------------------------------------
// Mock web-core packages so vitest can resolve workspace imports
// ---------------------------------------------------------------------------
vi.mock("@ide/web-core/state", async () => {
  const actual = await vi.importActual<typeof import("@ide/web-core/state")>("@ide/web-core/state");

  // Zustand-like store factory: returns a callable function (selector) that
  // also has getState / subscribe / destroy methods.
  const createMockStore = (state: Record<string, any>) => {
    const store = ((sel: any) => sel(state)) as any;
    store.getState = () => state;
    store.subscribe = () => () => {};
    store.destroy = () => {};
    return store;
  };

  return {
    createFileTreeStore: vi.fn().mockImplementation(() => {
      if (!testHarness.useRealFileTree) return createMockStore(testHarness.fileTreeState);
      const store = actual.createFileTreeStore();
      testHarness.fileTreeStore = store;
      testHarness.fileTreeState = store.getState();
      return store;
    }),
    createEditorStore: vi.fn().mockImplementation(() => testHarness.useRealEditor
      ? actual.createEditorStore() : createMockStore(testHarness.editorState)),
    createTerminalStore: vi
      .fn()
      .mockImplementation(() => createMockStore(testHarness.terminalState)),
    createPanelStore: vi.fn().mockImplementation(() => createMockStore(testHarness.panelState)),
  };
});

vi.mock("@ide/web-core/view-models", async () => {
  const actual = await vi.importActual<typeof import("@ide/web-core/view-models")>(
    "@ide/web-core/view-models",
  );

  return {
    FileTreeViewModel: vi.fn().mockImplementation((store, port) => {
      if (testHarness.useRealFileTree) {
        const instance = new actual.FileTreeViewModel(store, port);
        testHarness.fileTreeViewModel = instance;
        return instance;
      }
      const instance = {
        loadRoot: vi.fn().mockResolvedValue(undefined),
        selectFile: vi.fn((filePath: string) => {
          testHarness.fileTreeState.selectedFilePath = filePath;
        }),
        toggleFolder: vi.fn().mockResolvedValue(undefined),
        refreshDirectory: vi.fn().mockResolvedValue(undefined),
        createFile: vi.fn(async (parentPath: string, name: string) => {
          if (testHarness.createFilePromise) return testHarness.createFilePromise;
          if (testHarness.createFileError) throw testHarness.createFileError;
          return testHarness.createFilePath ?? (parentPath ? `${parentPath}/${name}` : name);
        }),
        createFolder: vi.fn(async () => undefined),
        subscribeToFileSelection: vi.fn().mockReturnValue(vi.fn()),
        openFiles: [],
      };
      testHarness.fileTreeViewModel = instance;
      return instance;
    }),
    EditorViewModel: vi.fn().mockImplementation((store, port) => {
      if (testHarness.useRealEditor) {
        const instance = new actual.EditorViewModel(store, port);
        testHarness.editorViewModel = instance;
        return instance;
      }
      const lifetimes = testHarness.editorState.bufferLifetimes;
      const versions = new Map<string, number>();
      const advanceVersion = (filePath: string) => versions.set(filePath, (versions.get(filePath) ?? 0) + 1);
      const instance = {
        reviewSavedBuffers: vi.fn(() => () => undefined),
        beginExternalWrite: vi.fn(() => () => undefined),
        refreshCleanBuffers: vi.fn(async () => ({ files: [], warnings: [] })),
        bufferLifetime: vi.fn((filePath: string) => {
          if (!testHarness.editorState.tabs.some((tab: any) => tab.filePath === filePath))
            return undefined;
          if (!lifetimes.has(filePath)) lifetimes.set(filePath, Symbol());
          return lifetimes.get(filePath);
        }),
        bufferVersion: vi.fn((filePath: string) => versions.get(filePath) ?? 0),
        openIntent: 0,
        openFile: vi.fn(async (filePath: string) => {
          testHarness.openFileObservedEditorText =
            document.querySelector('[data-testid="Editor"]')?.textContent;
          const intent = ++instance.openIntent;
          const pathPromise = testHarness.openFilePromises[filePath];
          if (pathPromise) {
            await pathPromise;
          } else if (testHarness.openFilePromise) {
            await testHarness.openFilePromise;
          }
          const pathError = testHarness.openFileErrors[filePath];
          if (pathError) throw pathError;
          if (testHarness.openFileError) {
            throw testHarness.openFileError;
          }
          if (intent !== instance.openIntent) return;

          const activeFilePath = testHarness.openFileActiveFilePath ?? filePath;
          if (!lifetimes.has(activeFilePath)) lifetimes.set(activeFilePath, Symbol());
          testHarness.editorState.activeFilePath = activeFilePath;
          testHarness.editorState.contents[activeFilePath] = `content for ${activeFilePath}`;
          testHarness.editorState.lastSavedContents[activeFilePath] = `content for ${activeFilePath}`;
          advanceVersion(activeFilePath);
          testHarness.editorState.tabs = [{ filePath: activeFilePath, isDirty: false }];
          testHarness.editorState.openFiles = [
            {
              filePath: activeFilePath,
              name: activeFilePath.split("/").pop() ?? activeFilePath,
              language: filePath.toLowerCase().endsWith(".java") ? "java" : "typescript",
              openedAt: 1,
            },
          ];
          instance.openFiles = testHarness.editorState.openFiles;
        }),
        updateContent: vi.fn((filePath: string, content: string) => {
          if (testHarness.editorState.contents[filePath] !== content) advanceVersion(filePath);
          testHarness.editorState.contents[filePath] = content;
          testHarness.editorState.tabs = testHarness.editorState.tabs.map((tab: any) =>
            tab.filePath === filePath ? { ...tab, isDirty: true } : tab,
          );
        }),
        saveFile: vi.fn(async (filePath: string) => {
          testHarness.editorState.tabs = testHarness.editorState.tabs.map((tab: any) =>
            tab.filePath === filePath ? { ...tab, isDirty: false } : tab,
          );
        }),
        closeFile: vi.fn().mockResolvedValue(undefined),
        cursorPosition: vi.fn().mockReturnValue(null),
        cancelPendingOpen: vi.fn(() => {
          instance.openIntent += 1;
        }),
        invalidateWorkspaceOperations: vi.fn(() => {
          instance.openIntent += 1;
        }),
        restoreSession: vi.fn(() => {
          const restorePromise = testHarness.restoreSessionPromise ?? Promise.resolve();
          return restorePromise.then(() => {
            if (testHarness.restoreSessionClearsActiveFile) {
              testHarness.editorState.activeFilePath = null;
            }
          });
        }),
        switchActiveFile: vi.fn(),
        openFiles: [],
      };
      testHarness.editorViewModel = instance;
      return instance;
    }),
    TerminalViewModel: vi.fn().mockImplementation(() => {
      const instance = {
        connect: vi.fn(),
        disconnect: vi.fn(),
        executeCommand: vi.fn().mockResolvedValue(undefined),
        updateCurrentInput: vi.fn(),
        clearOutput: vi.fn(),
      };
      testHarness.terminalViewModel = instance;
      return instance;
    }),
  };
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

function selectNavigationView(view: string) {
  fireEvent.click(screen.getByRole("tab", { name: "Navigation" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Navigation view" }), { target: { value: view } });
}

describe("App", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    testHarness.reset();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const librarySource = (name: string) => ({
    uri: `refactorkit-kotlin-source://fixture/${name}.kt`,
    associationHash: "a".repeat(64), sourceEntry: `pkg/${name}.kt`, componentId: "fixture:lib:1",
    content: "fun choose() = 7",
    range: { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } },
  });

  const configureKotlinProject = (mavenRepository = "") => {
    const key = "java-project-context:workspace-one";
    const previous = localStorage.getItem(key);
    localStorage.setItem(key, JSON.stringify({
      projectPath: ".", sdkHome: "/jdk", mavenRepository,
      activeMavenProfiles: [], inactiveMavenProfiles: [],
    }));
    return () => {
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
    };
  };

  it.each(["edited and restored", "closed and reopened"])(
    "retires a Java LSP review before Preview when its target buffer was %s", async change => {
      testHarness.useRealEditor = true;
      const path = "src/Main.java";
      const text = "final class Main { private int answer() { return 42; } }";
      const position = { line: 1, column: text.indexOf("answer") + 1 };
      testHarness.savedEditorContents = { [path]: { filePath: path, content: text, language: "java" } };
      const { getCapabilities, preview } = testHarness.javaLspRefactoringAdapter;
      getCapabilities.mockResolvedValue({
        available: true, serverVersion: "0.8.0", changeVisibility: true,
        extractParameter: false, extractSuperclass: false, detail: null,
      });
      preview.mockImplementation(async ({ documents }: { documents: { path: string; version: number }[] }) => ({
        operation: "changeVisibility", providerVersion: "0.8.0", summary: "Make the method public",
        workspaceEdit: { documentChanges: [{
          kind: "edit", path, version: documents.find(document => document.path === path)?.version,
          edits: [{
            range: { start: { line: 0, character: text.indexOf("private") },
              end: { line: 0, character: text.indexOf("private") + "private".length } },
            newText: "public",
          }],
        }] },
      }));
      const restoreSettings = configureKotlinProject();
      try {
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        const editor = testHarness.editorViewModel;
        await act(async () => {
          await editor.openFile(path);
          editor.updateCursorPosition(path, position);
        });
        const command = () => testHarness.latestCommandPaletteCommands.find(
          (action: { id: string }) => action.id === "java.refactor.lsp-change-visibility",
        );
        await waitFor(() => expect(command()).toBeDefined());
        act(() => command().run());
        const firstPreview = await screen.findByRole("button", { name: "Preview changes" });
        await act(async () => {
          if (change === "closed and reopened") {
            await editor.closeFile(path);
            await editor.openFile(path);
            editor.updateCursorPosition(path, position);
          } else {
            editor.updateContent(path, text + " // temporary");
            editor.updateContent(path, text);
          }
        });
        fireEvent.click(firstPreview);
        expect(preview).not.toHaveBeenCalled();
        expect((await screen.findByRole("alert")).textContent).toContain("The selected Java buffer changed");

        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        act(() => command().run());
        fireEvent.click(await screen.findByRole("button", { name: "Preview changes" }));
        fireEvent.click(await screen.findByRole("button", { name: "Apply to editor buffers" }));
        expect(preview).toHaveBeenCalledOnce();
        expect(editor.activeFileContent).toBe(text.replace("private", "public"));
        expect(testHarness.savedEditorContents[path].content).toBe(text);
      } finally {
        restoreSettings();
      }
    },
  );

  it("offers RefactorKit editor assistance only from a usable immutable Java query catalog", async () => {
    testHarness.useRealEditor = true;
    const path = "src/Main.java";
    const content = "class Main { String text = Runner.pen; }";
    testHarness.savedEditorContents = { [path]: { filePath: path, content, language: "java" } };
    const method = { requiresProject: true, writesWorkspace: false, stability: "experimental" };
    const query = {
      ...method, name: "intelligence.query",
      features: { snapshotBound: true, typedRefusal: true, bounded: true,
        javaImmutableEditorOverlaySignatureHelp: true, javaImmutableEditorOverlayPublicStaticSourceMemberCompletion: true },
    };
    const open = { ...method, name: "project.open", requiresProject: false };
    const context = { ...method, name: "project.context", features: { immutableJavaEditorOverlays: true } };
    const catalog = [query, open, context];
    testHarness.externalJavaCapabilities.methods = catalog;

    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");
    const editor = testHarness.editorViewModel;
    await act(async () => {
      await editor.openFile(path);
      editor.updateCursorPosition(path, { line: 1, column: 38 });
    });
    const assistance = () => testHarness.latestCommandPaletteCommands
      .filter(({ id }: { id: string }) => id === "java.inspect-signature" || id === "java.complete-static-method")
      .map(({ id }: { id: string }) => id);
    const both = ["java.inspect-signature", "java.complete-static-method"];
    await waitFor(() => expect(assistance()).toEqual(both));

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "Java" }));
    await screen.findByTestId("RefactorKitDiscovery");
    const refresh = async (methods: RefactorKitMethodCapability[]) => {
      testHarness.refactorKitAdapter.getCapabilities.mockResolvedValueOnce({ ...testHarness.externalJavaCapabilities, methods });
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh RefactorKit" })));
    };
    for (const methods of [
      [query, open],
      [query, { ...open, writesWorkspace: true }, context],
      [query, open, open, context],
      [query, query, open, context],
      [{ ...query, stability: "unknown" }, open, context],
      ...(["snapshotBound", "typedRefusal", "bounded"] as const).map(feature =>
        [{ ...query, features: { ...query.features, [feature]: false } }, open, context]),
    ]) {
      await refresh(methods);
      expect(assistance()).toEqual([]);
    }
    await refresh([{ ...query, features: { ...query.features, javaImmutableEditorOverlaySignatureHelp: false } }, open, context]);
    expect(assistance()).toEqual(["java.complete-static-method"]);
    await refresh(catalog);
    expect(assistance()).toEqual(both);
  });

  it("uses the current Java Project repository to load Kotlin without synchronization", async () => {
    const repository = "/workspace-maven-cache";
    const restoreSettings = configureKotlinProject(repository);
    const { discoverKotlinCompiler, saveKotlinCompilerSettings } = await import("@ide/tauri-adapters");
    const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
    const query = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "query");
    try {
      vi.mocked(discoverKotlinCompiler).mockResolvedValueOnce({
        compilerJar: `${repository}/compiler.jar`,
        compilerClasspath: [`${repository}/stdlib.jar`],
        verifiedRepository: repository,
      });
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
      fireEvent.click(await screen.findByRole("tab", { name: "Java" }));

      const load = await screen.findByRole("button", { name: "Load from project Maven repository" });
      await waitFor(() => expect(load).toHaveProperty("disabled", false));
      fireEvent.click(load);
      await screen.findByText("Kotlin compiler found. Review the paths and save to use it.");
      expect(discoverKotlinCompiler).toHaveBeenCalledExactlyOnceWith(repository);
      expect(query).not.toHaveBeenCalled();
      expect(saveKotlinCompilerSettings).not.toHaveBeenCalled();
    } finally {
      query.mockRestore();
      restoreSettings();
    }
  });

  it.each([
    ["diagnostics", "compiler"], ["definition", "compiler"], ["structure", "compiler"],
    ["diagnostics", "jdk"], ["definition", "jdk"], ["structure", "jdk"],
    ["usages", "compiler"], ["usages", "jdk"],
    ["diagnostics", "both"], ["definition", "both"], ["structure", "both"], ["usages", "both"],
  ] as const)(
    "offers the settings recovery after a Kotlin %s %s refusal",
    async (operation, recovery) => {
      testHarness.useRealEditor = true;
      const script = recovery === "both";
      const path = script ? "Probe.kts" : "src/main/kotlin/Probe.kt";
      if (script) testHarness.externalJavaCapabilities.methods = [{
        name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
        features: { standaloneSavedDiagnostics: true, standaloneSavedDefinition: true, standaloneSavedOutline: true,
          standaloneSavedReferences: true },
      }];
      const content = "val answer = 42";
      testHarness.savedEditorContents = { [path]: { filePath: path, content, language: "kotlin" } };
      const restoreSettings = configureKotlinProject("/workspace-maven-cache");
      try {
        const ports = await import("@ide/tauri-adapters");
        const { KotlinCompilerSettingsRequiredError, KotlinProjectJdkRequiredError, KotlinScriptToolchainRequiredError } = await import("@ide/contracts");
        const read = operation === "diagnostics" ? ports.readKotlinDiagnostics
          : operation === "definition" ? ports.readKotlinDefinition
          : operation === "usages" ? ports.readKotlinReferences : ports.readKotlinStructure;
        const error = recovery === "jdk"
          ? new KotlinProjectJdkRequiredError("RefactorKit cannot analyze Kotlin with the selected JDK version.")
          : recovery === "both" ? new KotlinScriptToolchainRequiredError("Check both script toolchain settings.")
          : new KotlinCompilerSettingsRequiredError(operation === "definition"
            ? "Compiler artifact kotlin-stdlib-2.0.21.jar does not match the supported Kotlin toolchain."
            : "Configure the Kotlin compiler.");
        vi.mocked(read).mockRejectedValueOnce(error);
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        await act(async () => { await testHarness.editorViewModel.openFile(path); });

        if (operation === "diagnostics") {
          fireEvent.click(screen.getByRole("button", { name: script ? "Check saved Kotlin script" : "Check saved Kotlin" }));
        } else if (operation === "definition") {
          await act(() => testHarness.kotlinNavigation.definition(path, { line: 1, column: 5 }));
        } else if (operation === "usages") {
          await act(() => testHarness.kotlinNavigation.references(path, { line: 1, column: 5 }));
        } else {
          fireEvent.click(screen.getByRole("tab", { name: "Structure" }));
          fireEvent.click(screen.getByRole("button", { name: "Read Kotlin declarations" }));
        }
        await waitFor(() => expect(read).toHaveBeenCalledOnce());
        await screen.findByText(error.message);
        if (recovery === "jdk") {
          expect(screen.queryByRole("button", { name: "Open Kotlin compiler settings" })).toBeNull();
          fireEvent.click(screen.getByRole("button", { name: "Open Java Project" }));
          expect(await screen.findByRole("button", { name: "Synchronize project" })).toBeDefined();
          expect(screen.queryByRole("textbox", { name: "Compiler JAR" })).toBeNull();
        } else {
          if (script) expect(screen.getByRole("button", { name: "Open Java Project" })).toBeDefined();
          fireEvent.click(screen.getByRole("button", { name: "Open Kotlin compiler settings" }));
          const compilerJar = await screen.findByRole("textbox", { name: "Compiler JAR" });
          await waitFor(() => expect(document.activeElement).toBe(compilerJar));
          expect(screen.getByRole("button", { name: "Load from project Maven repository" })).toBeDefined();
        }
        expect(ports.saveKotlinCompilerSettings).not.toHaveBeenCalled();
      } finally {
        restoreSettings();
      }
    },
  );

  it("keeps Kotlin launch and editing commands independently bound to the active editor", async () => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Launcher.kt";
    const other = "src/main/java/Other.java";
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: "fun main() {}", language: "kotlin" },
      [other]: { filePath: other, content: "class Other {}", language: "java" },
    };
    const restoreSettings = configureKotlinProject();
    try {
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      const launch = { id: "ide.kotlin.run-main-from-file", label: "Run Kotlin main from this file…", run: vi.fn() };
      const edit = { id: "ide.kotlin.format-document", label: "Format Kotlin Document", run: vi.fn() };
      const command = (id: string) => testHarness.latestCommandPaletteCommands.find((item: { id: string }) => item.id === id);
      act(() => {
        testHarness.publishKotlinBufferCommands(path, [edit]);
        testHarness.publishKotlinBufferCommands(path, [launch], "launch");
      });
      expect(command(edit.id)).toBeDefined();
      const boundLaunch = command(launch.id);
      await boundLaunch.run();
      expect(launch.run).toHaveBeenCalledOnce();

      act(() => testHarness.publishKotlinBufferCommands(path, [], "launch"));
      expect(command(edit.id)).toBeDefined();
      expect(command(launch.id)).toBeUndefined();
      act(() => testHarness.publishKotlinBufferCommands(path, [launch], "launch"));
      await act(async () => { await testHarness.editorViewModel.openFile(other); });
      expect(command(launch.id)).toBeUndefined();
      await boundLaunch.run();
      expect(launch.run).toHaveBeenCalledOnce();
    } finally {
      restoreSettings();
    }
  });

  it("shows verified Kotlin usage excerpts and highlights for the saved source and the captured draft", async () => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Calls.kt";
    const java = "src/main/java/Other.java";
    const saved = "fun choose() = 7\r\nval previous = /* 😀 */ choose()";
    const draft = saved.replace("previous", "changed");
    const javaText = "class Other {\r\n  int run() { return /* <b>😀</b> */ CallsKt.choose(); }\r\n}";
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: saved, language: "kotlin" },
      [java]: { filePath: java, content: javaText, language: "java" },
    };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { kotlinDraftSameSourceSetReferences: true },
    }];
    const usage = (file: string, text: string) => {
      const character = text.split("\r\n")[1].indexOf("choose");
      return { path: file, range: { start: { line: 1, character }, end: { line: 1, character: character + 6 } } };
    };
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinReferences, readKotlinDraftReferences } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinReferences).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, total: 2, truncated: false, complete: false,
        references: [usage(path, saved), usage(java, javaText)], savedFiles: { [path]: saved, [java]: javaText },
      }));
      vi.mocked(readKotlinDraftReferences).mockImplementationOnce(async ({ requestId }, { version }) => ({
        kind: "references", requestId, path, version, total: 1, truncated: false, complete: false,
        references: [usage(path, draft)], savedFiles: {}, draftVersions: { [path]: version },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      testHarness.editorAdapter.readPreviewContent.mockClear();
      const run = () => testHarness.kotlinNavigation.references(path, { line: 1, column: 5 });
      const highlights = () => JSON.parse(screen.getByTestId("Editor").dataset.kotlinUsageHighlights!);
      const excerpt = (file: string, text: string) => {
        const column = usage(file, text).range.start.character + 1;
        const button = screen.getByRole("button", { name: `${file}:2:${column}` });
        const code = document.getElementById(button.getAttribute("aria-describedby")!);
        expect(code?.textContent).toBe(text.split("\r\n")[1]);
        expect(code?.querySelector("mark")?.textContent).toBe("choose");
        return code;
      };
      await act(run);
      excerpt(path, saved);
      expect(screen.queryByRole("combobox", { name: "Filter usages" })).toBeNull();
      expect(highlights()).toEqual([usage(path, saved).range]);
      fireEvent.click(screen.getByRole("tab", { name: "Files" }));
      expect(highlights()).toEqual([]);
      selectNavigationView("kotlin-usages");
      expect(highlights()).toEqual([usage(path, saved).range]);
      expect(excerpt(java, javaText)?.querySelector("b")).toBeNull();
      expect(testHarness.editorAdapter.readPreviewContent).not.toHaveBeenCalledWith(java);
      expect(editor.tabs.some((tab: { filePath: string }) => tab.filePath === java)).toBe(false);

      const javaResult = screen.getByRole("button", { name: `${java}:2:${usage(java, javaText).range.start.character + 1}` });
      const kotlinResult = screen.getByRole("button", { name: `${path}:2:${usage(path, saved).range.start.character + 1}` });
      fireEvent.keyDown(kotlinResult, { key: "F4", shiftKey: true });
      await waitFor(() => expect(screen.getByTestId("Editor").dataset.filePath).toBe(java));
      expect(highlights()).toEqual([usage(java, javaText).range]);
      await waitFor(() => expect(javaResult.getAttribute("aria-current")).toBe("location"));
      fireEvent.keyDown(javaResult, { key: "F4" });
      await waitFor(() => expect(screen.getByTestId("Editor").dataset.filePath).toBe(path));
      expect(highlights()).toEqual([usage(path, saved).range]);
      await waitFor(() => expect(kotlinResult.getAttribute("aria-current")).toBe("location"));
      expect(screen.getByText("1 of 2")).toBeDefined();
      expect(readKotlinReferences).toHaveBeenCalledOnce();

      act(() => editor.updateContent(path, draft));
      expect(highlights()).toEqual([]);
      expect(screen.queryByRole("button", { name: "Next Kotlin usage" })).toBeNull();
      expect(screen.queryByRole("button", { name: `${java}:2:${usage(java, javaText).range.start.character + 1}` })).toBeNull();
      await act(run);
      excerpt(path, draft);
      expect(highlights()).toEqual([usage(path, draft).range]);
      expect(screen.queryByText("1 of 2")).toBeNull();
      expect(screen.getByTestId("Editor").dataset.content).toBe(draft);
      expect(testHarness.savedEditorContents[path].content).toBe(saved);
    } finally {
      restoreSettings();
    }
  });

  it.each([false, true])("filters verified Kotlin property usages and navigation in the current result (draft=%s)", async draft => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Counter.kt";
    const saved = "private var amount = 0\nfun read() = amount\nfun write() { amount = 1 }\nfun add() { amount += 2 }";
    const text = draft ? saved.replace("+= 2", "+= 3") : saved;
    testHarness.savedEditorContents = { [path]: { filePath: path, content: saved, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { kotlinDraftSameSourceSetReferences: true },
    }];
    const references = (["read", "write", "read-write"] as const).map((accessKind, index) => {
      const line = index + 1;
      const character = text.split("\n")[line].indexOf("amount");
      return { path, accessKind, range: { start: { line, character }, end: { line, character: character + 6 } } };
    });
    const result = { path, total: references.length, truncated: false, complete: false as const, references };
    const { readKotlinReferences, readKotlinDraftReferences } = await import("@ide/tauri-adapters");
    const restoreSettings = configureKotlinProject();
    try {
      vi.mocked(readKotlinReferences).mockImplementation(async ({ requestId }) => ({
        ...result, requestId, savedFiles: { [path]: saved },
      }));
      vi.mocked(readKotlinDraftReferences).mockImplementation(async ({ requestId }, { version }) => ({
        ...result, requestId, kind: "references", version, savedFiles: {}, draftVersions: { [path]: version },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      if (draft) act(() => editor.updateContent(path, text));
      const run = () => testHarness.kotlinNavigation.references(path, { line: 1, column: 14 });
      await act(run);
      const highlights = () => JSON.parse(screen.getByTestId("Editor").dataset.kotlinUsageHighlights!);
      const filter = screen.getByRole("combobox", { name: "Filter usages" }) as HTMLSelectElement;
      const resultName = (index: number) => {
        const { line, character } = references[index].range.start;
        return `${path}:${line + 1}:${character + 1}`;
      };
      expect(filter.value).toBe("all");
      expect(highlights()).toEqual(references.map(reference => reference.range));
      expect(screen.queryByRole("option", { name: "Callable references" })).toBeNull();
      fireEvent.change(filter, { target: { value: "read" } });
      expect(highlights()).toEqual([references[0].range, references[2].range]);
      expect(screen.queryByRole("button", { name: resultName(1) })).toBeNull();
      expect(screen.getByText("Showing 2 of 3 returned usages.")).toBeTruthy();

      fireEvent.change(filter, { target: { value: "write" } });
      expect(highlights()).toEqual([references[1].range, references[2].range]);
      expect(screen.queryByRole("button", { name: resultName(0) })).toBeNull();
      fireEvent.keyDown(screen.getByRole("button", { name: resultName(1) }), { key: "F4" });
      await waitFor(() => expect(screen.getByTestId("Editor").dataset.revealLine).toBe("3"));
      fireEvent.keyDown(screen.getByRole("button", { name: resultName(1) }), { key: "F4" });
      await waitFor(() => expect(screen.getByTestId("Editor").dataset.revealLine).toBe("4"));
      expect(screen.getByText("2 of 2")).toBeTruthy();
      expect(readKotlinReferences).toHaveBeenCalledTimes(draft ? 0 : 1);
      expect(readKotlinDraftReferences).toHaveBeenCalledTimes(draft ? 1 : 0);

      await act(run);
      expect((screen.getByRole("combobox", { name: "Filter usages" }) as HTMLSelectElement).value).toBe("all");
      expect(highlights()).toEqual(references.map(reference => reference.range));
      expect(editor.tabs.find((tab: { filePath: string }) => tab.filePath === path)?.isDirty).toBe(draft);
      expect(testHarness.savedEditorContents[path].content).toBe(saved);
    } finally {
      vi.mocked(readKotlinReferences).mockReset();
      vi.mocked(readKotlinDraftReferences).mockReset();
      restoreSettings();
    }
  });

  it.each(["unchanged source", "changed source", "newer tab"] as const)(
    "guards opening a Kotlin debugger frame with %s",
    async scenario => {
      testHarness.useRealEditor = true;
      const origin = "src/main/java/Caller.java";
      const peer = "src/main/java/Peer.java";
      const target = "src/main/kotlin/Answer.kt";
      const saved = { filePath: target, content: "fun answer() {\n    println(42)\n}", language: "kotlin" };
      const { createHash, webcrypto } = await import("node:crypto");
      vi.stubGlobal("crypto", webcrypto);
      let finishOpen!: (source: typeof saved) => void;
      const pendingOpen = new Promise<typeof saved>(resolve => { finishOpen = resolve; });
      let reads = 0;
      testHarness.savedEditorContents = {
        [origin]: { filePath: origin, content: "class Caller {}", language: "java" },
        [peer]: { filePath: peer, content: "class Peer {}", language: "java" },
        [target]: () => ++reads === 1 ? saved : pendingOpen,
      };
      try {
        const { App } = await import("../App");
        const { rerender } = render(<App />);
        await screen.findByText("Workspace: Workspace One");
        const editor = testHarness.editorViewModel;
        await act(async () => {
          await editor.openFile(peer);
          await editor.openFile(origin);
        });
        testHarness.debuggerFrameSnapshot = {
          workspaceId: "workspace-one", generation: 1, sessionId: "debug-1",
          operation: "debug", state: "running", output: "", outputTruncated: false, exitCode: null,
          debuggerState: {
            ...debuggerState(),
            frameSource: {
              path: target, line: 2, contentSha256: createHash("sha256").update(saved.content).digest("hex"),
            },
          },
        } satisfies JavaExecutionSnapshot;
        rerender(<App />);
        await waitFor(() => expect(reads).toBe(2));
        if (scenario === "newer tab") {
          act(() => {
            editor.switchActiveFile(peer);
            editor.switchActiveFile(origin);
          });
        }
        await act(async () => {
          finishOpen(scenario === "changed source" ? { ...saved, content: "// added on disk\n" + saved.content } : saved);
        });
        const activeEditor = screen.getByTestId("Editor");
        if (scenario === "unchanged source") {
          expect(activeEditor.dataset).toMatchObject({ filePath: target, revealLine: "2" });
        } else {
          expect(activeEditor.dataset).toMatchObject({ filePath: origin, revealLine: "" });
          expect(editor.tabs.some((tab: { filePath: string }) => tab.filePath === target)).toBe(false);
        }
        const notice = screen.queryByLabelText("Debugger frame source status");
        if (scenario === "changed source") expect(notice?.textContent).toContain("before opening");
        else expect(notice).toBeNull();
      } finally {
        finishOpen(saved);
        delete testHarness.debuggerFrameSnapshot;
        vi.unstubAllGlobals();
      }
    },
  );

  it.each(["verification", "loading"] as const)("keeps the latest Kotlin usage click during %s", async (phase) => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Calls.kt";
    const first = "src/main/kotlin/First.kt";
    const second = "src/main/kotlin/Second.kt";
    const saved = (filePath: string) => ({ filePath, content: "fun choose() = 7", language: "kotlin" });
    const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } };
    const waitForRead = (filePath: string) => {
      let release!: () => void;
      const pending = new Promise<ReturnType<typeof saved>>(resolve => {
        release = () => resolve(saved(filePath));
      });
      return { release, pending };
    };
    const firstRead = waitForRead(first);
    const secondRead = waitForRead(second);
    let firstLoads = 0;
    let secondLoads = 0;
    const heldLoad = phase === "verification" ? 1 : 2;
    testHarness.savedEditorContents = {
      [path]: saved(path),
      [first]: () => ++firstLoads === heldLoad ? firstRead.pending : saved(first),
      [second]: () => ++secondLoads === 1 ? secondRead.pending : saved(second),
    };
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinReferences } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinReferences).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, total: 2, truncated: false, complete: false,
        references: [{ path: first, range }, { path: second, range }],
        savedFiles: { [first]: saved(first).content, [second]: saved(second).content },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      await act(() => testHarness.kotlinNavigation.references(path, { line: 1, column: 5 }));
      const activePath = () => screen.getByTestId("Editor").getAttribute("data-file-path");
      fireEvent.click(screen.getByRole("button", { name: `${first}:1:5` }));
      await waitFor(() => expect(firstLoads).toBe(heldLoad));
      fireEvent.click(screen.getByRole("button", { name: `${second}:1:5` }));
      await waitFor(() => expect(secondLoads).toBe(1));
      await act(async () => { firstRead.release(); });
      expect(activePath()).toBe(path);
      expect(testHarness.editorViewModel.tabs.some((tab: { filePath: string }) => tab.filePath === first)).toBe(false);
      await act(async () => { secondRead.release(); });
      await waitFor(() => expect(activePath()).toBe(second));
      expect(screen.getByTestId("Editor").getAttribute("data-reveal-column")).toBe("5");
      expect(screen.queryByText("The result file changed. Run Find Usages again.")).toBeNull();
    } finally {
      firstRead.release();
      secondRead.release();
      restoreSettings();
    }
  });

  it.each(["tab", "definition", "usage", "explorer", "history", "quick open"] as const)("keeps newer navigation by %s when a Kotlin destination is pending", async (action) => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Calls.kt";
    const uses = "src/main/kotlin/Uses.kt";
    const target = action === "explorer" ? "src/main.tsx" : "src/main/kotlin/Choose.kt";
    const saved = (filePath: string) => ({ filePath, content: "fun choose() = 7", language: "kotlin" });
    const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } };
    const heldPath = action === "usage" ? target : uses;
    const heldRead = action === "usage" ? 2 : 1;
    let reads = 0;
    let release!: () => void;
    const delayed = new Promise<ReturnType<typeof saved>>(resolve => {
      release = () => resolve(saved(heldPath));
    });
    let usageReads = 0;
    let releaseUsage!: () => void;
    const delayedUsage = new Promise<ReturnType<typeof saved>>(resolve => {
      releaseUsage = () => resolve(saved(uses));
    });
    testHarness.savedEditorContents = {
      [path]: saved(path), [uses]: saved(uses), [target]: saved(target),
    };
    if (action === "usage") {
      testHarness.savedEditorContents[uses] = () => ++usageReads === 1 ? delayedUsage : saved(uses);
    }
    testHarness.savedEditorContents[heldPath] = () => ++reads === heldRead ? delayed : saved(heldPath);
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDefinition, readKotlinReferences } = await import("@ide/tauri-adapters");
      if (action === "definition" || action === "usage") {
        vi.mocked(readKotlinDefinition).mockImplementationOnce(async ({ requestId }) => ({
          requestId, path, location: { path: target, range, savedText: saved(target).content },
        }));
      }
      vi.mocked(readKotlinReferences).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, total: 1, truncated: false, complete: false,
        references: [{ path: uses, range }], savedFiles: { [uses]: saved(uses).content },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      if (action === "tab" || action === "history") {
        await act(async () => { await testHarness.editorViewModel.openFile(target); });
      }
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      const cursor = { line: 1, column: 5 };
      await act(() => testHarness.kotlinNavigation.references(path, cursor));
      const openUsage = () => fireEvent.click(screen.getByRole("button", { name: `${uses}:1:5` }));
      const openDefinition = () => testHarness.kotlinNavigation.definition(path, cursor);
      const activePath = () => screen.getByTestId("Editor").getAttribute("data-file-path");
      let pendingDefinition: Promise<void> | undefined;
      if (action === "usage") act(() => { pendingDefinition = openDefinition(); });
      else openUsage();
      await waitFor(() => expect(reads).toBe(heldRead));

      if (action === "tab") act(() => testHarness.activateEditorTab(target));
      else if (action === "definition") await act(openDefinition);
      else if (action === "explorer") {
        fireEvent.click(screen.getByRole("tab", { name: "Files" }));
        fireEvent.click(screen.getByTestId("file-src-main"));
      }
      else if (action === "history") fireEvent.click(screen.getByRole("button", { name: "Navigate Back" }));
      else if (action === "quick open") {
        testHarness.fileTreeAdapter.searchFiles.mockResolvedValueOnce({
          workspaceGeneration: 1, files: [{ path: target, name: "Choose.kt" }], truncated: false, partial: false,
        });
        fireEvent.keyDown(window, { key: "p", ctrlKey: true });
        fireEvent.change(await screen.findByRole("combobox", { name: "Search workspace files" }), {
          target: { value: "Choose" },
        });
        fireEvent.click(await screen.findByRole("option", { name: /Choose\.kt/ }));
      } else {
        openUsage();
        await waitFor(() => expect(usageReads).toBe(1));
        await act(async () => { release(); await pendingDefinition; });
        expect(activePath()).toBe(path);
        await act(async () => { releaseUsage(); });
      }
      const latestPath = action === "usage" ? uses : target;
      await waitFor(() => expect(activePath()).toBe(latestPath));
      await act(async () => {
        release();
        await pendingDefinition;
      });
      expect(activePath()).toBe(latestPath);
      expect(testHarness.editorViewModel.tabs.some((tab: { filePath: string }) => tab.filePath === heldPath)).toBe(false);
      if (action === "explorer") selectNavigationView("kotlin-usages");
      expect(screen.getByRole("button", { name: `${uses}:1:5` })).toBeDefined();
    } finally {
      release();
      releaseUsage();
      restoreSettings();
    }
  });

  it("cancels a pending history load when opening a Kotlin usage", async () => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Calls.kt";
    const previous = "src/main/kotlin/Previous.kt";
    const target = "src/main/kotlin/Uses.kt";
    const saved = (filePath: string) => ({ filePath, content: "fun choose() = 7", language: "kotlin" });
    const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } };
    const deferRead = (filePath: string) => {
      let reads = 0;
      let release!: () => void;
      const pending = new Promise<ReturnType<typeof saved>>(resolve => {
        release = () => resolve(saved(filePath));
      });
      return { read: () => { reads++; return pending; }, reads: () => reads, release };
    };
    const historyRead = deferRead(previous);
    const usageRead = deferRead(target);
    testHarness.savedEditorContents = { [path]: saved(path), [previous]: saved(previous) };
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinReferences } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinReferences).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, total: 1, truncated: false, complete: false,
        references: [{ path: target, range }], savedFiles: { [target]: saved(target).content },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(previous); });
      await act(async () => { await editor.openFile(path); });
      await act(async () => { await editor.closeFile(previous); });
      testHarness.savedEditorContents[previous] = historyRead.read;
      testHarness.savedEditorContents[target] = () => usageRead.reads() === 0 ? usageRead.read() : saved(target);
      await act(() => testHarness.kotlinNavigation.references(path, { line: 1, column: 5 }));
      const activePath = () => screen.getByTestId("Editor").getAttribute("data-file-path");
      fireEvent.click(screen.getByRole("button", { name: "Navigate Back" }));
      await waitFor(() => expect(historyRead.reads()).toBe(1));
      fireEvent.click(screen.getByRole("button", { name: `${target}:1:5` }));
      await waitFor(() => expect(usageRead.reads()).toBe(1));

      await act(async () => { historyRead.release(); });
      expect(activePath()).toBe(path);
      expect(editor.tabs.some((tab: { filePath: string }) => tab.filePath === previous)).toBe(false);
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "Navigate Back" }).disabled).toBe(false);
      expect(screen.queryByText("This navigation location could not be opened. Your editor buffers were retained.")).toBeNull();
      await act(async () => { usageRead.release(); });
      await waitFor(() => expect(activePath()).toBe(target));
      expect(screen.getByTestId("Editor").getAttribute("data-reveal-column")).toBe("5");
      fireEvent.click(screen.getByRole("button", { name: "Navigate Back" }));
      await waitFor(() => expect(activePath()).toBe(path));
      fireEvent.click(screen.getByRole("button", { name: "Navigate Back" }));
      await waitFor(() => expect(activePath()).toBe(previous));
    } finally {
      historyRead.release();
      usageRead.release();
      restoreSettings();
    }
  });

  it.each([["completion", "compiler"], ["hover", "jdk"], ["hover", "both"]] as const)(
    "offers toolchain recovery for Kotlin %s without interrupting editing", async (kind, recovery) => {
      testHarness.useRealEditor = true;
      const script = recovery === "both";
      const path = script ? "Probe.kts" : "src/main/kotlin/Probe.kt";
      if (script) testHarness.externalJavaCapabilities.methods = [{
        name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
        features: { standaloneSavedHover: true, standaloneDraftHover: true },
      }];
      const text = "fun answer() = 42";
      testHarness.savedEditorContents = { [path]: { filePath: path, content: text, language: "kotlin" } };
      const restoreSettings = configureKotlinProject();
      try {
        const { readKotlinDraft } = await import("@ide/tauri-adapters");
        const { KotlinCompilerSettingsRequiredError, KotlinProjectJdkRequiredError, KotlinScriptToolchainRequiredError } = await import("@ide/contracts");
        const refusal = recovery === "compiler"
          ? new KotlinCompilerSettingsRequiredError("Choose a supported Kotlin compiler.")
          : script ? new KotlinScriptToolchainRequiredError("Check both script toolchain settings.")
          : new KotlinProjectJdkRequiredError("Choose a supported project JDK.");
        let rejectObsolete!: (error: Error) => void;
        vi.mocked(readKotlinDraft)
          .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectObsolete = reject; }))
          .mockRejectedValueOnce(refusal)
          .mockResolvedValueOnce(kind === "completion"
            ? { kind, path, version: 6, items: [], incomplete: false }
            : { kind, path, version: 6, text: "fun answer(): kotlin.Int" });
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        const editor = testHarness.editorViewModel;
        await act(async () => { await editor.openFile(path); });
        const assist = testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist;
        const run = (content: string, version: number) => assist(
          { kind, path, text: content, version, position: { line: 0, character: 5 } }, new AbortController().signal,
        );
        let obsolete!: ReturnType<typeof run>;
        act(() => { obsolete = run(text, 5); });
        await waitFor(() => expect(readKotlinDraft).toHaveBeenCalledOnce());
        const draft = text + "\n";
        act(() => editor.updateContent(path, draft));
        await act(async () => {
          rejectObsolete(refusal);
          await expect(obsolete).resolves.toBeNull();
        });
        expect(screen.queryByText(refusal.message)).toBeNull();

        await act(async () => { await expect(run(draft, 6)).resolves.toBeNull(); });
        expect(await screen.findByText(refusal.message)).toBeDefined();
        expect(screen.getByRole("button", {
          name: recovery === "compiler" ? "Open Kotlin compiler settings" : "Open Java Project",
        })).toBeDefined();
        if (script) expect(screen.getByRole("button", { name: "Open Kotlin compiler settings" })).toBeDefined();
        expect(screen.queryByRole("textbox", { name: "Compiler JAR" })).toBeNull();
        expect(screen.getByTestId("Editor").dataset.content).toBe(draft);

        await act(async () => { await expect(run(draft, 6)).resolves.toMatchObject({ kind, path }); });
        expect(screen.queryByText(refusal.message)).toBeNull();
      } finally {
        restoreSettings();
      }
    },
  );

  it.each([
    ["completion", false], ["completion", true], ["hover", false],
    ["signatureHelp", false], ["documentSymbols", false],
  ] as const)(
    "discards Kotlin %s when its saved source changes (draft=%s)", async (kind, dirty) => {
      testHarness.useRealEditor = true;
      const path = kind === "documentSymbols" ? "Probe.kts" : "src/main/kotlin/Probe.kt";
      const saved = { filePath: path, content: "fun answer() = 42", language: "kotlin" };
      const changed = { ...saved, content: "\n" + saved.content };
      testHarness.savedEditorContents = { [path]: saved };
      if (kind === "documentSymbols") {
        testHarness.externalJavaCapabilities.methods = [
          { name: "intelligence.cancel", requiresProject: false, writesWorkspace: false,
            features: { requestIdCancellation: true } },
          { name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
            features: { standaloneSavedOutline: true, cooperativeCancellation: true } },
        ];
      }
      const restoreSettings = configureKotlinProject();
      try {
        const { readKotlinDraft, readKotlinStructure } = await import("@ide/tauri-adapters");
        const draftResult = {
          completion: { kind: "completion" as const, items: [], incomplete: false },
          hover: { kind: "hover" as const, text: "fun answer(): kotlin.Int" },
          signatureHelp: { kind: "signatureHelp" as const, signatures: [], activeSignature: 0, activeParameter: 0 },
        };
        if (kind === "documentSymbols") {
          const outline = ({ requestId }: { requestId: string }) => ({ path, requestId, symbols: [], truncated: false });
          vi.mocked(readKotlinStructure).mockImplementationOnce(async request => outline(request))
            .mockImplementationOnce(async request => {
              testHarness.savedEditorContents[path] = changed;
              return outline(request);
            });
        } else {
          const result = { ...draftResult[kind], path, version: 5 };
          vi.mocked(readKotlinDraft).mockResolvedValueOnce(result).mockImplementationOnce(async () => {
            testHarness.savedEditorContents[path] = changed;
            return result;
          });
        }
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        await act(async () => { await testHarness.editorViewModel.openFile(path); });
        const text = dirty ? saved.content + "\n" : saved.content;
        if (dirty) act(() => testHarness.editorViewModel.updateContent(path, text));
        const assist = testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist;
        const buffer = { path, text, version: 5 };
        const run = () => assist(kind === "documentSymbols" ? { ...buffer, kind }
          : { ...buffer, kind, position: { line: 0, character: 4 } }, new AbortController().signal);
        const provider = kind === "documentSymbols" ? readKotlinStructure : readKotlinDraft;
        await act(async () => { await expect(run()).resolves.toMatchObject({ kind, path, version: 5 }); });
        await expect(run()).resolves.toBeNull();
        if (!dirty) await expect(run()).resolves.toBeNull();
        expect(provider).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId("Editor").dataset.content).toBe(text);
      } finally {
        restoreSettings();
      }
    },
  );

  it.each([
    ["format", "Formatting Kotlin…", false],
    ["organizeImports", "Organizing Kotlin imports…", true],
  ] as const)("shows pending Kotlin %s until the request finishes or is cancelled", async (kind, message, cancel) => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Probe.kt";
    const text = "package fixture\n\nimport java.time.Duration\n\nval answer=41\n";
    testHarness.savedEditorContents = { [path]: { filePath: path, content: text, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { kotlinDraftOrganizeImports: true },
    }];
    const restoreSettings = configureKotlinProject();
    const controller = new AbortController();
    let release = () => {};
    try {
      const { readKotlinDraft } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinDraft).mockImplementationOnce(() => new Promise(resolve => {
        release = () => resolve(kind === "format"
          ? { kind, path, version: 5, formattedText: text.replace("answer=41", "answer = 41") }
          : { kind, path, version: 5,
              edit: { range: { start: { line: 2, character: 0 }, end: { line: 2, character: 25 } }, newText: "" } });
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      const assist = testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist;
      let pending!: ReturnType<typeof assist>;
      act(() => { pending = assist({ kind, path, text, version: 5 }, controller.signal); });
      await waitFor(() => expect(readKotlinDraft).toHaveBeenCalledOnce());
      expect(screen.getByText(message).getAttribute("role")).toBe("status");
      expect(screen.getByTestId("Editor").dataset.content).toBe(text);
      if (cancel) {
        act(() => controller.abort());
        expect(screen.queryByText(message)).toBeNull();
      }
      await act(async () => {
        release();
        if (cancel) await expect(pending).resolves.toBeNull();
        else await expect(pending).resolves.toMatchObject({ kind, path, version: 5 });
      });
      expect(screen.queryByText(message)).toBeNull();
    } finally {
      release();
      restoreSettings();
    }
  });

  it("refuses Kotlin draft formatting when the file changed on disk before the request", async () => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Probe.kt";
    const saved = { filePath: path, content: "val answer = 42", language: "kotlin" };
    const draft = "val answer=41";
    testHarness.savedEditorContents = { [path]: saved };
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDraft } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinDraft).mockResolvedValueOnce({
        kind: "format", path, version: 5, formattedText: "val answer = 41",
      });
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      act(() => testHarness.editorViewModel.updateContent(path, draft));
      testHarness.savedEditorContents[path] = { ...saved, content: "val answer = 24" };
      const assist = testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist;
      const run = () => assist({ kind: "format", path, text: draft, version: 5 }, new AbortController().signal);
      await act(async () => { await expect(run()).resolves.toBeNull(); });
      expect(readKotlinDraft).not.toHaveBeenCalled();
      expect(screen.getByText(/The saved Kotlin source changed or could not be read/)).toBeDefined();
      expect(screen.getByTestId("Editor").dataset.content).toBe(draft);
      expect(testHarness.savedEditorContents[path].content).toBe("val answer = 24");

      testHarness.savedEditorContents[path] = saved;
      await act(async () => { await expect(run()).resolves.toMatchObject({ kind: "format", path, version: 5 }); });
      expect(readKotlinDraft).toHaveBeenCalledTimes(1);
    } finally {
      restoreSettings();
    }
  });

  it.each([
    ["kotlin", false, true],
    ["java", true, true],
    ["java", false, false],
  ] as const)("negotiates Kotlin import organization with a %s companion (mixed capability=%s)",
    async (language, mixed, available) => {
      testHarness.useRealEditor = true;
      const path = "src/main/kotlin/Probe.kt";
      const peer = language === "java" ? "src/main/java/Helper.java" : "src/main/kotlin/Helper.kt";
      const body = "package fixture\n\n";
      const saved = body + "val answer = 42\n";
      const draft = body + "import java.time.Duration\n\nval answer = 42\n";
      const peerSaved = body + (language === "java" ? "class Helper {}" : "class Helper");
      const peerDraft = peerSaved + "\n// Draft";
      testHarness.savedEditorContents = {
        [path]: { filePath: path, content: saved, language: "kotlin" },
        [peer]: { filePath: peer, content: peerSaved, language },
      };
      testHarness.externalJavaCapabilities.methods = [{
        name: "intelligence.query", requiresProject: true, writesWorkspace: false,
        features: { kotlinDraftOrganizeImports: true, kotlinDraftLocalJavaOverlayOrganizeImports: mixed },
      }];
      const restoreSettings = configureKotlinProject();
      try {
        const { readKotlinDraft } = await import("@ide/tauri-adapters");
        if (available) vi.mocked(readKotlinDraft).mockResolvedValueOnce({
          kind: "organizeImports", path, version: 5,
          edit: { range: { start: { line: 2, character: 0 }, end: { line: 3, character: 0 } }, newText: "" },
        });
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        const editor = testHarness.editorViewModel;
        await act(async () => {
          await editor.openFile(peer);
          editor.updateContent(peer, peerDraft);
          await editor.openFile(path);
          editor.updateContent(path, draft);
        });
        const assist = testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist;
        let result!: Awaited<ReturnType<typeof assist>>;
        await act(async () => {
          result = await assist({ kind: "organizeImports", path, text: draft, version: 5 }, new AbortController().signal);
        });
        if (available) {
          expect(readKotlinDraft).toHaveBeenCalledOnce();
          expect(vi.mocked(readKotlinDraft).mock.calls[0].slice(0, 3)).toMatchObject([
            { path, text: saved }, { kind: "organizeImports", text: draft },
            [{ path: peer, text: peerDraft, version: expect.any(Number) }],
          ]);
          if (result?.kind !== "organizeImports") throw new Error("Missing organized Kotlin imports");
          const { verifySavedInputs } = result;
          await expect(verifySavedInputs(() => true)).resolves.toBe(true);
          testHarness.savedEditorContents[peer].content += "\n// External change";
          await act(async () => expect(await verifySavedInputs(() => true)).toBe(false));
        } else {
          expect(readKotlinDraft).not.toHaveBeenCalled();
          expect(result).toBeNull();
        }
        expect(screen.getByTestId("Editor").dataset.content).toBe(draft);
        act(() => testHarness.activateEditorTab(peer));
        expect(screen.getByTestId("Editor").dataset.content).toBe(peerDraft);
      } finally {
        restoreSettings();
      }
    },
  );

  it("retires standalone Kotlin assistance when the selected JDK changes", async () => {
    testHarness.useRealEditor = true;
    const path = "Probe.kts";
    const text = "fun render(value: Int) = value\nval answer = render(42)";
    testHarness.savedEditorContents = { [path]: { filePath: path, content: text, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [{
      name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
      features: { standaloneSavedSignatureHelp: true },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDraft } = await import("@ide/tauri-adapters");
      const reply = {
        kind: "signatureHelp" as const, path, version: 5, activeSignature: 0, activeParameter: 0,
        signatures: [{ label: "render(value: Int): Int", parameters: [{ label: "value: Int" }] }],
      };
      let finish!: () => void;
      vi.mocked(readKotlinDraft)
        .mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(reply); }))
        .mockResolvedValueOnce(reply);
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      const revision = () => screen.getByTestId("Editor").dataset.kotlinAssistRevision;
      const initial = revision();
      expect(initial).toBeDefined();
      const run = () => (testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist)(
        { kind: "signatureHelp", path, text, version: 5, position: { line: 1, character: 20 } },
        new AbortController().signal,
      );
      let obsolete!: ReturnType<typeof run>;
      act(() => { obsolete = run(); });
      await waitFor(() => expect(readKotlinDraft).toHaveBeenCalledOnce());
      fireEvent.click(screen.getByRole("tab", { name: "Project" }));
      fireEvent.change(screen.getByLabelText("Project JDK home"), { target: { value: "/next-jdk" } });
      await act(async () => {
        finish();
        await expect(obsolete).resolves.toBeNull();
        await expect(run()).resolves.toEqual(reply);
      });
      expect(readKotlinDraft).toHaveBeenLastCalledWith(expect.objectContaining({ sdkHome: "/next-jdk" }),
        expect.objectContaining({ kind: "signatureHelp" }), [], true, undefined);
      expect(revision()).not.toBe(initial);
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: path, content: text });
    } finally {
      restoreSettings();
    }
  });

  it("withdraws Kotlin script assistance during a workspace write and rejects the earlier response", async () => {
    testHarness.useRealEditor = true;
    const path = "Probe.kts";
    const text = "fun render(value: Int) = value\nval answer = render(42)";
    const reply = { kind: "hover" as const, path, version: 5, text: "render(value: Int)" };
    testHarness.savedEditorContents = { [path]: { filePath: path, content: text, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [{ name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
      features: { standaloneSavedHover: true } }];
    const restoreSettings = configureKotlinProject();
    const { readKotlinDraft } = await import("@ide/tauri-adapters");
    const git = testHarness.gitWorkspaceAdapter;
    const main = { name: "main", head: "b".repeat(40) };
    const branch = { name: "alternate", head: "c".repeat(40) };
    const snapshot = { activation: 7, revision: "a".repeat(64), head: main.head, branch: main.name,
      localBranches: [main, branch], repositoryRoot: "/workspace/one", files: [], commits: [],
      authorName: "Fixture", authorEmail: "fixture@example.invalid", commitUnavailableReason: null };
    let finishWrite!: () => void;
    let finishHover: (() => void) | undefined;
    const write = new Promise<void>(resolve => { finishWrite = resolve; });
    try {
      git.inspect.mockResolvedValueOnce(snapshot);
      git.mutate.mockImplementationOnce(async () => {
        await write;
        return { ...snapshot, head: branch.head, branch: branch.name };
      });
      vi.mocked(readKotlinDraft).mockImplementationOnce(() => new Promise(resolve => {
        finishHover = () => resolve(reply);
      })).mockResolvedValueOnce(reply);
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      const revision = () => screen.getByTestId("Editor").dataset.kotlinAssistRevision;
      const beforeWrite = revision();
      const currentAssist = () => testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist;
      const run = (assist = currentAssist()) => assist(
        { kind: "hover", path, text, version: 5, position: { line: 1, character: 15 } }, new AbortController().signal);
      const assistBeforeWrite = currentAssist();
      let earlierHover!: ReturnType<typeof run>;
      act(() => { earlierHover = run(); });
      await waitFor(() => expect(readKotlinDraft).toHaveBeenCalledOnce());
      fireEvent.click(screen.getByRole("tab", { name: "Git" }));
      fireEvent.click(screen.getByRole("checkbox", { name: /I trust this repository/ }));
      fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
      fireEvent.click(await screen.findByRole("tab", { name: "Branches" }));
      fireEvent.change(await screen.findByRole("combobox", { name: "Target Git branch" }), { target: { value: branch.name } });
      fireEvent.click(screen.getByRole("button", { name: "Switch local branch" }));
      await waitFor(() => expect(git.mutate).toHaveBeenCalledOnce());

      expect(revision()).not.toBe(beforeWrite);
      expect(testHarness.kotlinDraftAssist).toBeUndefined();
      await expect(run(assistBeforeWrite)).resolves.toBeNull();
      expect(readKotlinDraft).toHaveBeenCalledOnce();
      await act(async () => { finishWrite(); });
      await screen.findByText(/Git operation completed. Status refreshed./);
      await act(async () => {
        finishHover?.();
        await expect(earlierHover).resolves.toBeNull();
        await expect(run()).resolves.toEqual(reply);
      });
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: path, content: text });
    } finally {
      await act(async () => { finishWrite(); finishHover?.(); });
      restoreSettings();
    }
  });

  it.each(["Probe.kt", "Probe.kts"] as const)("preserves pending Kotlin signature help for %s until its capability is withdrawn", async path => {
    testHarness.useRealEditor = true;
    const script = path.endsWith(".kts");
    const text = "val answer = render(42)";
    const kind = "signatureHelp" as const;
    const feature = script ? "standaloneSavedSignatureHelp" : "kotlinImmutableEditorOverlaySignatureHelp";
    testHarness.savedEditorContents = { [path]: { filePath: path, content: text, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [{
      name: script ? "kotlin.script.query" : "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { [feature]: true },
    }];
    if (!script) testHarness.externalJavaCapabilities.methods.push({
      name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
      features: { standaloneSavedSignatureHelp: true },
    });
    const original = structuredClone(testHarness.externalJavaCapabilities);
    const restoreSettings = configureKotlinProject();
    const reply = { kind, path, version: 5, activeSignature: 0, activeParameter: 0,
      signatures: [{ label: "render(value: Int): Int", parameters: [{ label: "value: Int" }] }] };
    const holdReply = () => {
      let finish!: () => void;
      const task = new Promise<typeof reply>(resolve => { finish = () => resolve(reply); });
      return { finish, task };
    };
    const equivalent = holdReply();
    const obsolete = holdReply();
    try {
      const { readKotlinDraft } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinDraft).mockReset()
        .mockReturnValueOnce(equivalent.task).mockReturnValueOnce(obsolete.task).mockResolvedValueOnce(reply);
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      const revision = () => screen.getByTestId("Editor").dataset.kotlinAssistRevision;
      const initial = revision();
      const editorAssist = testHarness.kotlinDraftAssist;
      const run = () => (testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist)(
        { kind, path, text, version: 5, position: { line: 0, character: 20 } }, new AbortController().signal,
      );
      let pending!: ReturnType<typeof run>;
      act(() => { pending = run(); });
      await waitFor(() => expect(readKotlinDraft).toHaveBeenCalledOnce());
      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
      fireEvent.click(screen.getByRole("tab", { name: "Java" }));
      await screen.findByTestId("RefactorKitDiscovery");
      const refresh = async (value: typeof original) => {
        testHarness.refactorKitAdapter.getCapabilities.mockResolvedValueOnce(value);
        await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh RefactorKit" })));
      };
      const equivalentCatalog = structuredClone(original);
      const scriptMethod = equivalentCatalog.methods.find((method: { name: string }) => method.name === "kotlin.script.query");
      scriptMethod.features.standaloneDraftHover = false;
      await refresh(equivalentCatalog);
      expect(revision()).toBe(initial);
      expect(testHarness.kotlinDraftAssist).toBe(editorAssist);
      await act(async () => { equivalent.finish(); await expect(pending).resolves.toEqual(reply); });
      act(() => { pending = run(); });
      await waitFor(() => expect(readKotlinDraft).toHaveBeenCalledTimes(2));
      const changed = structuredClone(original);
      changed.methods[0].features[feature] = false;
      await refresh(changed);
      expect(revision()).not.toBe(initial);
      await refresh(original);
      await act(async () => { obsolete.finish(); await expect(pending).resolves.toBeNull(); });
      await act(async () => { await expect(run()).resolves.toEqual(reply); });
      expect(readKotlinDraft).toHaveBeenCalledTimes(3);
    } finally {
      equivalent.finish();
      obsolete.finish();
      restoreSettings();
    }
  });

  it.each(["current", "draft destination", "superseded", "moved caret", "edited companion"] as const)(
    "queues a Kotlin definition during initial capability discovery with a %s request",
    async change => {
      testHarness.useRealEditor = true;
      const path = "src/main/kotlin/Calls.kt";
      const target = "src/main/kotlin/Target.kt";
      const content = "val first = answer()\nval second = answer()";
      const targetContent = "fun answer() = 42";
      const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } };
      const draftRange = { start: { line: 1, character: 4 }, end: { line: 1, character: 10 } };
      testHarness.savedEditorContents = {
        [path]: { filePath: path, content, language: "kotlin" },
        [target]: { filePath: target, content: targetContent, language: "kotlin" },
      };
      testHarness.externalJavaCapabilities.methods = [{
        name: "intelligence.query", requiresProject: true, writesWorkspace: false,
        features: { kotlinDraftSameSourceSetDefinition: true },
      }];
      let finishDiscovery!: () => void;
      const discovery = new Promise<typeof testHarness.externalJavaCapabilities>(resolve => {
        finishDiscovery = () => resolve(testHarness.externalJavaCapabilities);
      });
      const restoreSettings = configureKotlinProject();
      const { readKotlinDefinition, readKotlinDraftDefinition } = await import("@ide/tauri-adapters");
      try {
        testHarness.refactorKitAdapter.getCapabilities.mockReturnValueOnce(discovery);
        vi.mocked(readKotlinDefinition).mockReset().mockImplementation(async ({ requestId }) => ({
          requestId, path, location: { path: target, range, savedText: targetContent },
        }));
        vi.mocked(readKotlinDraftDefinition).mockReset().mockImplementation(async ({ requestId }, draft) => ({
          kind: "definition", requestId, path, version: draft.version,
          location: { path: target, range: draftRange, version: draft.companions?.[0]?.version },
        }));
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        const editor = testHarness.editorViewModel;
        if (change === "edited companion" || change === "draft destination") {
          await act(async () => { await editor.openFile(target); });
          if (change === "draft destination") act(() => { editor.updateContent(target, "\n" + targetContent); });
        }
        await act(async () => { await editor.openFile(path); });
        const first = { line: 1, column: 14 };
        const second = { line: 2, column: 15 };
        const run = (position = first) => testHarness.kotlinNavigation.definition(path, position);
        const pending: Promise<void>[] = [];
        act(() => { pending.push(run()); });
        expect(screen.getByText("Waiting for RefactorKit capability discovery…")).toBeTruthy();
        expect(readKotlinDefinition).not.toHaveBeenCalled();
        expect(readKotlinDraftDefinition).not.toHaveBeenCalled();
        if (change === "superseded") {
          act(() => { pending.push(run(second)); });
        } else if (change === "moved caret") {
          act(() => { editor.updateCursorPosition(path, second); editor.updateCursorPosition(path, first); });
        } else if (change === "edited companion") {
          act(() => { editor.updateContent(target, targetContent + "\n"); editor.updateContent(target, targetContent); });
        }
        await act(async () => { finishDiscovery(); await discovery; });
        await act(async () => { await Promise.all(pending); });
        if (change === "moved caret" || change === "edited companion") {
          expect(readKotlinDefinition).not.toHaveBeenCalled();
          expect(readKotlinDraftDefinition).not.toHaveBeenCalled();
          expect(screen.getByTestId("Editor").dataset.filePath).toBe(path);
        } else if (change === "draft destination") {
          expect(readKotlinDefinition).not.toHaveBeenCalled();
          expect(readKotlinDraftDefinition).toHaveBeenCalledOnce();
          expect(vi.mocked(readKotlinDraftDefinition).mock.calls[0]?.[1]).toMatchObject({
            position: { line: 0, character: 13 },
            companions: [{ path: target, text: "\n" + targetContent }],
          });
          expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: target, revealLine: "2", revealColumn: "5" });
          expect(screen.getByTestId("Editor").dataset.content).toBe("\n" + targetContent);
          expect(testHarness.savedEditorContents[target].content).toBe(targetContent);
        } else {
          expect(readKotlinDefinition).toHaveBeenCalledOnce();
          expect(vi.mocked(readKotlinDefinition).mock.calls[0]?.[1]).toEqual(change === "superseded"
            ? { line: 1, character: 14 } : { line: 0, character: 13 });
          expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: target, revealLine: "1", revealColumn: "5" });
        }
        expect(screen.queryByText("Waiting for RefactorKit capability discovery…")).toBeNull();
      } finally {
        finishDiscovery();
        vi.mocked(readKotlinDefinition).mockReset();
        vi.mocked(readKotlinDraftDefinition).mockReset();
        restoreSettings();
      }
    },
  );

  it.each(["saved", "draft", "moved caret", "definition supersedes usages"] as const)(
    "queues Kotlin Find Usages during initial capability discovery (%s)",
    async scenario => {
      testHarness.useRealEditor = true;
      const path = "src/main/kotlin/Probe.kt";
      const content = "fun answer() = 42\nval use = answer()";
      const text = scenario === "draft" ? "\n" + content : content;
      const position = { line: scenario === "draft" ? 2 : 1, column: 7 };
      const range = { start: { line: position.line, character: 10 }, end: { line: position.line, character: 16 } };
      testHarness.savedEditorContents = { [path]: { filePath: path, content, language: "kotlin" } };
      testHarness.externalJavaCapabilities.methods = [{
        name: "intelligence.query", requiresProject: true, writesWorkspace: false,
        features: { kotlinDraftSameSourceSetReferences: true },
      }];
      let finishDiscovery!: () => void;
      const discovery = new Promise<typeof testHarness.externalJavaCapabilities>(resolve => {
        finishDiscovery = () => resolve(testHarness.externalJavaCapabilities);
      });
      const restoreSettings = configureKotlinProject();
      const { readKotlinDefinition, readKotlinReferences, readKotlinDraftReferences } = await import("@ide/tauri-adapters");
      try {
        testHarness.refactorKitAdapter.getCapabilities.mockReturnValueOnce(discovery);
        const reply = (requestId: string) => ({
          requestId, path, total: 1, truncated: false, complete: false as const,
          references: [{ path, range }], savedFiles: { [path]: content },
        });
        vi.mocked(readKotlinReferences).mockReset().mockImplementation(async ({ requestId }) => reply(requestId));
        vi.mocked(readKotlinDraftReferences).mockReset().mockImplementation(async ({ requestId }, draft) => ({
          ...reply(requestId), kind: "references", version: draft.version,
          references: [{ path, range }], draftVersions: { [path]: draft.version },
        }));
        vi.mocked(readKotlinDefinition).mockReset().mockImplementation(async ({ requestId }) => ({
          requestId, path, location: { path, range },
        }));
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        const editor = testHarness.editorViewModel;
        await act(async () => { await editor.openFile(path); });
        if (scenario === "draft") act(() => { editor.updateContent(path, text); });
        let usages!: Promise<void>;
        let definition: Promise<void> | undefined;
        act(() => { usages = testHarness.kotlinNavigation.references(path, position); });
        const panel = screen.getByRole("region", { name: "Kotlin Usages" });
        expect(within(panel).getByRole("status").textContent).toBe("Waiting for RefactorKit capability discovery…");
        expect(readKotlinReferences).not.toHaveBeenCalled();
        expect(readKotlinDraftReferences).not.toHaveBeenCalled();
        if (scenario === "moved caret") {
          act(() => {
            editor.updateCursorPosition(path, { line: 2, column: 12 });
            editor.updateCursorPosition(path, position);
          });
        } else if (scenario === "definition supersedes usages") {
          act(() => { definition = testHarness.kotlinNavigation.definition(path, position); });
        }
        await act(async () => { finishDiscovery(); await discovery; });
        await act(async () => { await Promise.all([usages, definition]); });
        if (scenario === "saved" || scenario === "draft") {
          expect(screen.getByRole("button", { name: `${path}:${range.start.line + 1}:${range.start.character + 1}` })).toBeTruthy();
          if (scenario === "draft") {
            expect(readKotlinReferences).not.toHaveBeenCalled();
            expect(vi.mocked(readKotlinDraftReferences).mock.calls[0]?.[1]).toMatchObject({
              text, position: { line: 1, character: 6 },
            });
          } else {
            expect(readKotlinReferences).toHaveBeenCalledOnce();
          }
        } else {
          expect(readKotlinReferences).not.toHaveBeenCalled();
          expect(readKotlinDraftReferences).not.toHaveBeenCalled();
          expect(screen.queryByRole("region", { name: "Kotlin Usages" })).toBeNull();
          expect(readKotlinDefinition).toHaveBeenCalledTimes(scenario === "moved caret" ? 0 : 1);
        }
        expect(testHarness.savedEditorContents[path].content).toBe(content);
      } finally {
        finishDiscovery();
        vi.mocked(readKotlinDefinition).mockReset();
        vi.mocked(readKotlinReferences).mockReset();
        vi.mocked(readKotlinDraftReferences).mockReset();
        restoreSettings();
      }
    },
  );

  it.each([
    ["type-definition", "kotlinDraftExpressionTypeDefinition", "draft", "ready"],
    ["implementations", "kotlinSavedSnapshotImplementations", "saved", "ready"],
    ["type-hierarchy", "kotlinSavedSnapshotTypeHierarchy", "saved", "ready"],
    ["call-hierarchy", "kotlinSavedSnapshotCallHierarchy", "saved", "ready"],
    ["call-hierarchy", "kotlinSavedSnapshotCallHierarchy", "saved", "unsupported"],
  ] as const)("resolves the initial Kotlin %s command with a %s capability (%s, %s)",
    async (operation, feature, authority, result) => {
      testHarness.useRealEditor = true;
      const path = "src/main/kotlin/Probe.kt";
      const content = "interface Contract\nclass Implementation : Contract\nfun leaf() = 42\nfun caller() = leaf()\nval typed = Implementation()";
      const location = (name: string, line: number, character: number) => ({
        path, name, range: { start: { line, character }, end: { line, character: character + name.length } },
      });
      const implementation = location("Implementation", 1, 6);
      const contract = location("Contract", 0, 10);
      const caller = location("caller", 3, 4);
      const leaf = location("leaf", 2, 4);
      testHarness.savedEditorContents = { [path]: { filePath: path, content, language: "kotlin" } };
      testHarness.externalJavaCapabilities.methods = [{
        name: "intelligence.query", requiresProject: true, writesWorkspace: false,
        features: { snapshotBound: true, semanticLease: true, mixedJvmJavaContext: true, [feature]: result === "ready" },
      }];
      let finishDiscovery!: () => void;
      const discovery = new Promise<typeof testHarness.externalJavaCapabilities>(resolve => {
        finishDiscovery = () => resolve(testHarness.externalJavaCapabilities);
      });
      const restoreSettings = configureKotlinProject();
      const adapters = await import("@ide/tauri-adapters");
      const { readKotlinDraftTypeDefinition, readKotlinImplementations, readKotlinTypeHierarchy, readKotlinCallHierarchy } = adapters;
      const readers = {
        "type-definition": readKotlinDraftTypeDefinition, implementations: readKotlinImplementations,
        "type-hierarchy": readKotlinTypeHierarchy, "call-hierarchy": readKotlinCallHierarchy,
      };
      try {
        testHarness.refactorKitAdapter.getCapabilities.mockReturnValueOnce(discovery);
        const reply = (requestId: string) => ({ requestId, path, scopeComplete: true, savedFiles: { [path]: content } });
        vi.mocked(readKotlinDraftTypeDefinition).mockReset().mockImplementation(async ({ requestId }, { version }) => ({
          requestId, path, version, kind: "typeDefinition", location: {
            path, version, range: { start: { line: 2, character: 6 }, end: { line: 2, character: 20 } },
          },
        }));
        vi.mocked(readKotlinImplementations).mockReset().mockImplementation(async ({ requestId }) => ({
          ...reply(requestId), rootName: contract.name, implementations: [implementation],
        }));
        vi.mocked(readKotlinTypeHierarchy).mockReset().mockImplementation(async ({ requestId }) => ({
          ...reply(requestId), root: contract, supertypes: [], subtypes: [implementation],
        }));
        vi.mocked(readKotlinCallHierarchy).mockReset().mockImplementation(async ({ requestId }) => ({
          ...reply(requestId), root: caller, callers: [], callees: [{ ...leaf, callSites: [{ path, range: location("leaf", 3, 15).range }] }],
        }));
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        const editor = testHarness.editorViewModel;
        const command = () => testHarness.latestCommandPaletteCommands.find((item: { id: string }) =>
          item.id === `kotlin.${operation}`);
        await act(async () => { await editor.openFile(path); });
        act(() => {
          if (authority === "draft") editor.updateContent(path, "\n" + content);
          editor.updateCursorPosition(path, operation === "type-definition" ? { line: 6, column: 7 }
            : operation === "call-hierarchy" ? { line: 4, column: 6 } : { line: 1, column: 12 });
        });
        expect(command()).toBeDefined();
        let pending!: Promise<void>;
        act(() => { pending = command().run(); });
        expect(screen.getByText("Waiting for RefactorKit capability discovery…")).toBeTruthy();
        expect(readers[operation]).not.toHaveBeenCalled();
        await act(async () => { finishDiscovery(); await discovery; });
        await act(async () => { await pending; });
        if (result === "unsupported") {
          expect(command()).toBeUndefined();
          expect(readers[operation]).not.toHaveBeenCalled();
          expect(screen.getByText(/RefactorKit does not support Show Call Hierarchy/u)).toBeTruthy();
        } else {
          expect(readers[operation]).toHaveBeenCalledOnce();
          if (operation === "type-definition") {
            expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: path, revealLine: "3", revealColumn: "7" });
          } else {
            const name = operation === "call-hierarchy" ? "leaf" : "Implementation";
            expect(screen.getByRole("button", { name: new RegExp(name, "u") })).toBeTruthy();
          }
        }
        expect(screen.queryByText("Waiting for RefactorKit capability discovery…")).toBeNull();
      } finally {
        finishDiscovery();
        for (const read of Object.values(readers)) vi.mocked(read).mockReset();
        restoreSettings();
      }
    },
  );

  it.each([
    ["definition", "saved", "current"],
    ["usages", "draft", "unrelated project edit"],
    ["definition", "draft", "script edited then restored"],
    ["usages", "saved", "unsupported"],
  ] as const)("waits for standalone Kotlin %s during discovery (%s, %s)", async (operation, authority, change) => {
    testHarness.useRealEditor = true;
    const path = "Probe.kts";
    const peer = "src/main/kotlin/Other.kt";
    const content = "fun answer() = 42\nval use = answer()";
    const text = authority === "draft" ? "\n" + content : content;
    const definition = operation === "definition";
    const position = { line: authority === "draft" ? 3 : 2, column: 12 };
    const resultLine = definition ? (authority === "draft" ? 1 : 0) : position.line - 1;
    const resultColumn = definition ? 4 : 10;
    const range = { start: { line: resultLine, character: resultColumn }, end: { line: resultLine, character: resultColumn + 6 } };
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content, language: "kotlin" },
      [peer]: { filePath: peer, content: "val peer = 1", language: "kotlin" },
    };
    const feature = `standalone${authority === "draft" ? "Draft" : "Saved"}${definition ? "Definition" : "References"}`;
    testHarness.externalJavaCapabilities.methods = [{
      name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
      features: { [feature]: change !== "unsupported" },
    }];
    let finishDiscovery!: () => void;
    const discovery = new Promise<typeof testHarness.externalJavaCapabilities>(resolve => {
      finishDiscovery = () => resolve(testHarness.externalJavaCapabilities);
    });
    const restoreSettings = configureKotlinProject();
    const { readKotlinDefinition, readKotlinDraftDefinition, readKotlinReferences, readKotlinDraftReferences } = await import("@ide/tauri-adapters");
    try {
      testHarness.refactorKitAdapter.getCapabilities.mockReturnValueOnce(discovery);
      vi.mocked(readKotlinDefinition).mockReset().mockImplementation(async ({ requestId }) => ({
        requestId, path, location: { path, range },
      }));
      vi.mocked(readKotlinDraftDefinition).mockReset();
      vi.mocked(readKotlinReferences).mockReset();
      vi.mocked(readKotlinDraftReferences).mockReset().mockImplementation(async ({ requestId }, { version }) => ({
        kind: "references", requestId, path, version, references: [{ path, range }],
        total: 1, complete: false, truncated: false, savedFiles: {}, draftVersions: { [path]: version },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => {
        await editor.openFile(peer);
        await editor.openFile(path);
      });
      if (authority === "draft") act(() => { editor.updateContent(path, text); });
      const command = () => testHarness.kotlinNavigation[definition ? "definition" : "references"];
      expect(command()).toBeTypeOf("function");
      let pending!: Promise<void>;
      act(() => { pending = command()(path, position); });
      expect(screen.getByText("Waiting for RefactorKit capability discovery…")).toBeTruthy();
      if (change === "unrelated project edit") act(() => { editor.updateContent(peer, "val peer = 2"); });
      if (change === "script edited then restored") act(() => {
        editor.updateContent(path, text + "\n");
        editor.updateContent(path, text);
      });
      await act(async () => { finishDiscovery(); await discovery; });
      await act(async () => { await pending; });
      expect(readKotlinDefinition).toHaveBeenCalledTimes(change === "current" ? 1 : 0);
      expect(readKotlinDraftDefinition).not.toHaveBeenCalled();
      expect(readKotlinReferences).not.toHaveBeenCalled();
      expect(readKotlinDraftReferences).toHaveBeenCalledTimes(change === "unrelated project edit" ? 1 : 0);
      if (change === "current") {
        expect(screen.getByTestId("Editor").dataset).toMatchObject({ revealLine: "1", revealColumn: "5" });
      } else if (change === "unrelated project edit") {
        expect(vi.mocked(readKotlinDraftReferences).mock.calls[0]?.[1]).toMatchObject({
          text, position: { line: 2, character: 11 }, companions: [],
        });
        expect(screen.getByRole("button", { name: "Probe.kts:3:11" })).toBeTruthy();
      } else if (change === "unsupported") {
        expect(command()).toBeUndefined();
        expect(screen.getByText("RefactorKit does not support Find Usages for this saved Kotlin script.")).toBeTruthy();
      } else {
        expect(screen.getByTestId("Editor").dataset.revealLine).toBe("");
      }
      expect(screen.queryByText("Waiting for RefactorKit capability discovery…")).toBeNull();
      expect(testHarness.savedEditorContents[path].content).toBe(content);
    } finally {
      finishDiscovery();
      for (const read of [readKotlinDefinition, readKotlinDraftDefinition, readKotlinReferences, readKotlinDraftReferences])
        vi.mocked(read).mockReset();
      restoreSettings();
    }
  });

  it.each(["build.gradle.kts", "Tool.main.kts"] as const)("does not queue standalone navigation for %s", async path => {
    testHarness.useRealEditor = true;
    testHarness.savedEditorContents = { [path]: { filePath: path, content: "val probe = 1", language: "kotlin" } };
    let finishDiscovery!: () => void;
    const discovery = new Promise<typeof testHarness.externalJavaCapabilities>(resolve => {
      finishDiscovery = () => resolve(testHarness.externalJavaCapabilities);
    });
    const restoreSettings = configureKotlinProject();
    try {
      await import("@ide/tauri-adapters");
      testHarness.refactorKitAdapter.getCapabilities.mockReturnValueOnce(discovery);
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      expect(testHarness.kotlinNavigation.definition).toBeUndefined();
      expect(testHarness.kotlinNavigation.references).toBeUndefined();
      await act(async () => { finishDiscovery(); await discovery; });
    } finally {
      finishDiscovery();
      restoreSettings();
    }
  });

  it.each(["definition script", "definition project", "usages pending", "usages displayed"] as const)(
    "retires Kotlin %s after the runtime capability changes",
    async operation => {
      testHarness.useRealEditor = true;
      const definition = operation.startsWith("definition");
      const script = operation === "definition script";
      const displayed = operation === "usages displayed";
      const path = script ? "Probe.kts" : "src/main/kotlin/Probe.kt";
      const content = "fun answer() = 42\nval use = answer()";
      const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } };
      testHarness.savedEditorContents = { [path]: { filePath: path, content, language: "kotlin" } };
      const feature = script ? "standaloneSavedDefinition" : definition ? "definitionAtPosition" : "referencesAtPosition";
      testHarness.externalJavaCapabilities.methods = [
        { name: script ? "kotlin.script.query" : "intelligence.query", requiresProject: true, writesWorkspace: false,
          features: { [feature]: true, cooperativeCancellation: true, semanticLease: !script, snapshotBound: !script,
            mixedJvmReferences: !definition, mixedJvmReferenceContentHashes: !definition } },
        { name: "intelligence.cancel", requiresProject: false, writesWorkspace: false, features: { requestIdCancellation: true } },
      ];
      const original = structuredClone(testHarness.externalJavaCapabilities);
      const restoreSettings = configureKotlinProject();
      let finish!: () => void;
      try {
        const { readKotlinDefinition, readKotlinReferences } = await import("@ide/tauri-adapters");
        const definitionReply = (requestId: string) => ({ requestId, path, location: { path, range } });
        const referencesReply = (requestId: string): import("@ide/contracts").KotlinReferencesResult => ({
          requestId, path, total: 1, truncated: false, complete: false,
          references: [{ path, range }], savedFiles: { [path]: content } });
        if (definition) vi.mocked(readKotlinDefinition).mockReset()
          .mockImplementationOnce(({ requestId }) => new Promise(resolve => { finish = () => resolve(definitionReply(requestId)); }))
          .mockImplementationOnce(async ({ requestId }) => definitionReply(requestId));
        else vi.mocked(readKotlinReferences).mockReset()
          .mockImplementationOnce(({ requestId }) => new Promise(resolve => { finish = () => resolve(referencesReply(requestId)); }))
          .mockImplementationOnce(async ({ requestId }) => referencesReply(requestId));
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        await act(async () => { await testHarness.editorViewModel.openFile(path); });
        fireEvent.click(screen.getByRole("button", { name: "Settings" }));
        fireEvent.click(screen.getByRole("tab", { name: "Java" }));
        await screen.findByTestId("RefactorKitDiscovery");
        const refresh = async (value: typeof original) => {
          testHarness.refactorKitAdapter.getCapabilities.mockResolvedValueOnce(value);
          await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh RefactorKit" })));
        };
        const run = () => testHarness.kotlinNavigation[definition ? "definition" : "references"](path, { line: 2, column: 11 });
        let pending!: Promise<void>;
        act(() => { pending = run(); });
        const read = definition ? readKotlinDefinition : readKotlinReferences;
        await waitFor(() => expect(read).toHaveBeenCalledOnce());
        const signal = vi.mocked(read).mock.calls[0][2];
        expect(signal).toBeDefined();
        const resultName = `${path}:1:5`;
        if (displayed) {
          await act(async () => { finish(); await pending; });
          expect(screen.getByRole("button", { name: resultName })).toBeDefined();
        }
        await refresh(structuredClone(original));
        expect(signal?.aborted).toBe(false);
        const changed = structuredClone(original);
        changed.methods[0].features[feature] = false;
        await refresh(changed);
        if (!displayed) expect(signal?.aborted).toBe(true);
        expect(screen.queryByRole("button", { name: resultName })).toBeNull();
        expect(screen.queryByText("Resolving Kotlin definition…")).toBeNull();
        await refresh(original);
        await act(async () => { finish(); await pending; });
        expect(screen.getByTestId("Editor").dataset.revealLine).not.toBe("1");
        expect(screen.queryByRole("button", { name: resultName })).toBeNull();
        await act(run);
        if (definition) expect(screen.getByTestId("Editor").dataset).toMatchObject({ revealLine: "1", revealColumn: "5" });
        else expect(screen.getByRole("button", { name: resultName })).toBeDefined();
      } finally {
        finish?.();
        restoreSettings();
      }
    },
  );

  it("retires visible Kotlin assistance after detecting an external change in a project source", async () => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Probe.kt";
    const peer = "src/main/java/Helper.java";
    const source = "val answer = Helper.render(42)";
    const peerSource = "class Helper {}";
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: source, language: "kotlin" },
      [peer]: { filePath: peer, content: peerSource, language: "java" },
    };
    const changed = new Set<string>();
    const inspect = vi.fn(async (_authority: unknown, filePath: string) => ({
      filePath, status: changed.has(filePath) ? "changed" : "unchanged",
    }));
    await import("@ide/tauri-adapters");
    testHarness.editorAdapter.inspectDiskStatus = inspect;
    const restoreSettings = configureKotlinProject();
    try {
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(peer); });
      await act(async () => { await editor.openFile(path); });
      await waitFor(() => expect(inspect).toHaveBeenCalledWith(expect.anything(), path));
      const revision = () => screen.getByTestId("Editor").dataset.kotlinAssistRevision;
      const initial = revision();
      inspect.mockClear();
      changed.add(peer);
      testHarness.savedEditorContents[peer].content += "\n// External change";
      fireEvent.focus(window);
      await waitFor(() => expect(revision()).not.toBe(initial));
      expect(inspect).toHaveBeenCalledWith(expect.anything(), peer);
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: path, content: source });
    } finally {
      delete testHarness.editorAdapter.inspectDiskStatus;
      restoreSettings();
    }
  });

  it.each(["kotlin", "java"] as const)("retires visible Kotlin assistance when a %s companion changes", async language => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Probe.kt";
    const peer = language === "java" ? "src/main/java/Helper.java" : "src/main/kotlin/Helper.kt";
    const script = "Standalone.kts";
    const text = "val answer = Helper.render(42)";
    const savedPeer = language === "java" ? "class Helper {}" : "object Helper";
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: text, language: "kotlin" },
      [peer]: { filePath: peer, content: savedPeer, language },
      [script]: { filePath: script, content: "val probe = 1", language: "kotlin" },
    };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: {
        kotlinImmutableEditorOverlaySignatureHelp: true,
        kotlinDraftSameSourceSetOverlaySignatureHelp: true,
        kotlinDraftLocalJavaOverlaySignatureHelp: language === "java",
      },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => {
        await editor.openFile(peer);
        await editor.openFile(script);
        await editor.openFile(path);
      });
      const revision = () => screen.getByTestId("Editor").dataset.kotlinAssistRevision;
      const initial = revision();
      expect(initial).toBeDefined();
      act(() => editor.updateContent(script, "val probe = 2"));
      expect(revision()).toBe(initial);
      act(() => editor.updateContent(peer, savedPeer + "\n// First draft"));
      const firstDraft = revision();
      expect(firstDraft).not.toBe(initial);
      act(() => editor.updateContent(peer, savedPeer + "\n// Second draft"));
      expect(revision()).not.toBe(firstDraft);
      act(() => editor.updateContent(peer, savedPeer));
      expect(revision()).toBe(initial);
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: path, content: text });
    } finally {
      restoreSettings();
    }
  });

  it.each(["ready", "restored build edit", "left search", "unsupported"] as const)(
    "queues Go to Kotlin Symbol in Project after project evaluation (%s)", async scenario => {
      testHarness.useRealEditor = true;
      const build = "pom.xml";
      const descriptor = "<project/>";
      const path = "app/src/main/kotlin/Answer.kt";
      const text = "val answer = 42";
      const { createHash, webcrypto } = await import("node:crypto");
      vi.stubGlobal("crypto", webcrypto);
      testHarness.savedEditorContents = {
        [build]: { filePath: build, content: descriptor, language: "xml" },
        [path]: { filePath: path, content: text, language: "kotlin" },
      };
      testHarness.externalJavaCapabilities.methods = [{
        name: "kotlin.symbols", requiresProject: true, writesWorkspace: false,
        features: { evaluatedWorkspaceSymbols: scenario !== "unsupported", compilerBacked: true,
          exactUtf16Range: true, semanticLease: true },
      }];
      let finishDiscovery!: () => void;
      const discovery = new Promise<typeof testHarness.externalJavaCapabilities>(resolve => {
        finishDiscovery = () => resolve(testHarness.externalJavaCapabilities);
      });
      const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
      const query = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "query").mockImplementation(async request =>
        javaProjectContextResponse(request));
      const watch = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "watch").mockResolvedValue(async () => {});
      const restoreSettings = configureKotlinProject();
      const { searchKotlinWorkspaceSymbols } = await import("@ide/tauri-adapters");
      try {
        testHarness.refactorKitAdapter.getCapabilities.mockReturnValueOnce(discovery);
        vi.mocked(searchKotlinWorkspaceSymbols).mockReset().mockImplementation(async ({ requestId }) => ({
          requestId, complete: true, total: 1, truncated: false, unownedFiles: 0, omittedSourceSets: [],
          symbols: [{
            id: "answer", kind: "property", name: "answer", contentSha256: createHash("sha256").update(text).digest("hex"),
            location: { path, range: { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } } },
            sourceSet: { buildModelProviderId: "maven-effective-v1", moduleId: "app", sourceSetId: "main", sourceSetKind: "main" },
          }],
        }));
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        const command = () => testHarness.latestCommandPaletteCommands.find((item: { id: string }) =>
          item.id === "kotlin.project-symbols");
        expect(command()).toBeUndefined();
        fireEvent.click(screen.getByRole("tab", { name: "Project" }));
        fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
        await screen.findByText("Effective Java project context synchronized.");
        const editor = testHarness.editorViewModel;
        await act(async () => { await editor.openFile(build); });
        expect(command()).toBeDefined();
        let pending!: Promise<void>;
        act(() => { pending = command().run(); });
        const panel = screen.getByRole("region", { name: "Kotlin Project Symbols" });
        expect(within(panel).getByRole("status").textContent).toBe("Waiting for RefactorKit capability discovery…");
        expect(within(panel).queryByRole("searchbox")).toBeNull();
        expect(searchKotlinWorkspaceSymbols).not.toHaveBeenCalled();
        if (scenario === "restored build edit") act(() => {
          editor.updateContent(build, "<project>changed</project>");
          editor.updateContent(build, descriptor);
        });
        if (scenario === "left search") fireEvent.click(screen.getByRole("tab", { name: "Files" }));
        await act(async () => { finishDiscovery(); await discovery; });
        await act(async () => { await pending; });
        expect(screen.queryByText("Waiting for RefactorKit capability discovery…")).toBeNull();
        expect(searchKotlinWorkspaceSymbols).not.toHaveBeenCalled();
        if (scenario === "ready") {
          const input = screen.getByRole("searchbox", { name: "Kotlin symbol name" });
          expect(document.activeElement).toBe(input);
          const user = userEvent.setup();
          await user.keyboard("answer{Enter}");
          const match = await screen.findByRole("button", { name: /answer.*app.*Answer\.kt/ });
          await user.keyboard("{ArrowDown}");
          expect(document.activeElement).toBe(match);
          await user.keyboard("{Enter}");
          await waitFor(() => expect(screen.getByTestId("Editor").dataset).toMatchObject({
            filePath: path, revealLine: "1", revealColumn: "5",
          }));
        } else if (scenario === "unsupported") {
          expect(command()).toBeUndefined();
          expect(screen.getByRole("alert").textContent).toBe("RefactorKit does not support Kotlin project symbol search.");
        } else {
          expect(screen.queryByRole("searchbox", { name: "Kotlin symbol name" })).toBeNull();
          expect(testHarness.latestPanelLayoutProps.activeActivity).not.toBe("kotlin-project-symbols");
        }
        expect(testHarness.savedEditorContents[build].content).toBe(descriptor);
      } finally {
        finishDiscovery();
        vi.mocked(searchKotlinWorkspaceSymbols).mockReset();
        query.mockRestore();
        watch.mockRestore();
        restoreSettings();
      }
    },
  );

  it.each([
    ["project panel", "pending"], ["project panel", "displayed"],
    ["Search Everywhere", "pending"], ["Search Everywhere", "displayed"],
  ] as const)("retires %s Kotlin project symbols while %s after a build edit is restored", async (surface, phase) => {
    testHarness.useRealEditor = true;
    const build = "pom.xml";
    const descriptor = "<project/>";
    const path = "app/src/main/kotlin/Answer.kt";
    const text = "val answer = 42";
    const { createHash, webcrypto } = await import("node:crypto");
    vi.stubGlobal("crypto", webcrypto);
    testHarness.savedEditorContents = {
      [build]: { filePath: build, content: descriptor, language: "xml" },
      [path]: { filePath: path, content: text, language: "kotlin" },
    };
    testHarness.externalJavaCapabilities.methods = [{
      name: "kotlin.symbols", requiresProject: true, writesWorkspace: false,
      features: { evaluatedWorkspaceSymbols: true, compilerBacked: true, exactUtf16Range: true, semanticLease: true },
    }];
    const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
    const query = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "query").mockImplementation(async request =>
      javaProjectContextResponse(request));
    const watch = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "watch").mockResolvedValue(async () => {});
    const restoreSettings = configureKotlinProject();
    let finish!: () => void;
    try {
      const { searchKotlinWorkspaceSymbols } = await import("@ide/tauri-adapters");
      const reply = (requestId: string): import("@ide/contracts").KotlinWorkspaceSymbolResult => ({
        requestId, complete: true, total: 1, truncated: false, unownedFiles: 0, omittedSourceSets: [],
        symbols: [{
          id: "answer", kind: "property", name: "answer", contentSha256: createHash("sha256").update(text).digest("hex"),
          location: { path, range: { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } } },
          sourceSet: { buildModelProviderId: "maven-effective-v1", moduleId: "app", sourceSetId: "main", sourceSetKind: "main" },
        }],
      });
      vi.mocked(searchKotlinWorkspaceSymbols)
        .mockImplementationOnce(({ requestId }) => new Promise(resolve => { finish = () => resolve(reply(requestId)); }))
        .mockImplementationOnce(async ({ requestId }) => reply(requestId));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      fireEvent.click(screen.getByRole("tab", { name: "Project" }));
      fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
      await screen.findByText("Effective Java project context synchronized.");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(build); });
      const panel = surface === "project panel";
      if (panel) selectNavigationView("kotlin-project-symbols");
      else fireEvent.click(screen.getByRole("button", { name: "Search" }));
      const start = () => {
        const input = panel ? screen.getByRole("searchbox", { name: "Kotlin symbol name" })
          : screen.getByRole("combobox", { name: /Java and Kotlin symbols/ });
        fireEvent.change(input, { target: { value: "answer" } });
        const container = panel ? screen.getByRole("region", { name: "Kotlin Project Symbols" }) : screen.getByRole("dialog");
        fireEvent.click(within(container).getByRole("button", { name: panel ? "Search" : "Search Kotlin Symbols" }));
      };
      start();
      await waitFor(() => expect(searchKotlinWorkspaceSymbols).toHaveBeenCalledOnce());
      const signal = vi.mocked(searchKotlinWorkspaceSymbols).mock.calls[0][1];
      const resultRole = panel ? "button" : "option";
      const resultName = panel ? /answer.*app.*Answer\.kt/ : /Kotlin symbol: answer/;
      if (phase === "displayed") {
        await act(async () => finish());
        expect(await screen.findByRole(resultRole, { name: resultName })).toBeDefined();
      }
      act(() => {
        editor.updateContent(build, "<project>changed</project>");
        editor.updateContent(build, descriptor);
      });
      expect(signal.aborted).toBe(true);
      if (phase === "pending") await act(async () => finish());
      expect(screen.queryByRole(resultRole, { name: resultName })).toBeNull();
      start();
      fireEvent.click(await screen.findByRole(resultRole, { name: resultName }));
      await waitFor(() => expect(screen.getByTestId("Editor").dataset).toMatchObject({
        filePath: path, revealLine: "1", revealColumn: "5",
      }));
      expect(testHarness.savedEditorContents[build].content).toBe(descriptor);
    } finally {
      finish?.();
      query.mockRestore();
      watch.mockRestore();
      restoreSettings();
    }
  });

  it("withdraws a Kotlin import edit if its companion's saved file changes before application", async () => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Probe.kt";
    const peer = "src/main/kotlin/Types.kt";
    const text = "val answer: MissingType? = null";
    const savedPeer = "package peer\n";
    const draftPeer = savedPeer + "class MissingType";
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: text, language: "kotlin" },
      [peer]: { filePath: peer, content: savedPeer, language: "kotlin" },
    };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { kotlinDraftSameSourceSetOverlayAddMissingImport: true },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDraft } = await import("@ide/tauri-adapters");
      const position = { line: 0, character: 0 };
      vi.mocked(readKotlinDraft).mockResolvedValueOnce({
        kind: "quickFix", path, version: 5, qualifiedName: "peer.MissingType",
        edit: { range: { start: position, end: position }, newText: "import peer.MissingType\n\n" },
      });
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => {
        await editor.openFile(peer);
        editor.updateContent(peer, draftPeer);
        await editor.openFile(path);
      });
      const assist = testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist;
      let result!: Awaited<ReturnType<typeof assist>>;
      await act(async () => {
        result = await assist({ kind: "quickFix", path, text, version: 5, position: { line: 0, character: 13 } },
          new AbortController().signal);
      });
      if (result?.kind !== "quickFix") throw new Error("Missing Kotlin import edit");
      const { verifySavedInputs } = result;
      await expect(verifySavedInputs(() => true)).resolves.toBe(true);
      testHarness.savedEditorContents[peer].content += "// external change";
      await act(async () => expect(await verifySavedInputs(() => true)).toBe(false));
      expect(screen.getByText(/A saved file used by this Kotlin draft changed/)).toBeDefined();
      expect(screen.getByTestId("Editor").dataset.content).toBe(text);
      act(() => testHarness.activateEditorTab(peer));
      expect(screen.getByTestId("Editor").dataset.content).toBe(draftPeer);
    } finally {
      restoreSettings();
    }
  });

  it.each(["source", "style"] as const)("refuses a Kotlin draft edit when its saved %s changes after the provider replies", async input => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Probe.kt";
    const saved = { filePath: path, content: "val answer = 42", language: "kotlin" };
    const draft = "val answer=42";
    testHarness.savedEditorContents = { [path]: saved };
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDraft, readKotlinStyleRevisions } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinDraft).mockResolvedValueOnce({
        kind: "format", path, version: 5, formattedText: saved.content,
      });
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      act(() => testHarness.editorViewModel.updateContent(path, draft));
      const { loadContent, readPreviewContent } = testHarness.editorAdapter;
      loadContent.mockClear();
      readPreviewContent.mockClear();
      const assist = testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist;
      let response!: Awaited<ReturnType<typeof assist>>;
      await act(async () => {
        response = await assist({ kind: "format", path, text: draft, version: 5 }, new AbortController().signal);
      });
      if (response?.kind !== "format") throw new Error("Missing Kotlin format result");
      const { verifySavedInputs } = response;
      expect(readKotlinDraft).toHaveBeenCalledWith(
        expect.objectContaining({ path, text: saved.content }),
        expect.objectContaining({ kind: "format", text: draft }),
        [], undefined, expect.any(AbortSignal),
      );
      await expect(verifySavedInputs(() => true)).resolves.toBe(true);
      expect(readKotlinStyleRevisions).toHaveBeenLastCalledWith("workspace-one", 1,
        ["src/main/kotlin/.editorconfig", "src/main/.editorconfig", "src/.editorconfig", ".editorconfig"]);

      if (input === "source") testHarness.savedEditorContents[path] = { ...saved, content: "val answer = 24" };
      else vi.mocked(readKotlinStyleRevisions).mockImplementationOnce(async (_id, _generation, paths) =>
        paths.map(path => path === ".editorconfig" ? "a".repeat(64) : null));
      await act(async () => expect(await verifySavedInputs(() => true)).toBe(false));
      expect(screen.getByText(input === "source"
        ? /The saved Kotlin source changed or could not be read/
        : /A saved \.editorconfig changed or could not be read/)).toBeDefined();
      expect(screen.getByTestId("Editor").dataset.content).toBe(draft);
      expect(readPreviewContent.mock.calls).toEqual([[path], [path], [path]]);
      expect(loadContent).not.toHaveBeenCalled();
    } finally {
      restoreSettings();
    }
  });

  it.each(["format", "organizeImports", "quickFix"] as const)(
    "retires a Kotlin %s edit if the active tab changes during final verification", async kind => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Probe.kt";
    const peer = "src/main/kotlin/Peer.kt";
    const saved = { filePath: path, content: "val answer = MissingType", language: "kotlin" };
    const text = "val answer=MissingType";
    testHarness.savedEditorContents = { [path]: saved,
      [peer]: { filePath: peer, content: "fun peer() = 0", language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { kotlinDraftOrganizeImports: true },
    }];
    const restoreSettings = configureKotlinProject();
    let release!: () => void;
    const delayedRead = new Promise<typeof saved>(resolve => { release = () => resolve(saved); });
    try {
      const { readKotlinDraft } = await import("@ide/tauri-adapters");
      const position = { line: 0, character: 11 };
      const insertion = { line: 0, character: 0 };
      const base = { path, version: 5 };
      const edit = { range: { start: insertion, end: insertion }, newText: "import pkg.MissingType\n" };
      vi.mocked(readKotlinDraft).mockResolvedValueOnce(kind === "format"
        ? { ...base, kind, formattedText: saved.content }
        : kind === "quickFix" ? { ...base, kind, qualifiedName: "pkg.MissingType", edit }
        : { ...base, kind, edit });
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => {
        await editor.openFile(peer);
        await editor.openFile(path);
      });
      act(() => editor.updateContent(path, text));
      const assist = testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist;
      let proposal!: Awaited<ReturnType<typeof assist>>;
      await act(async () => {
        proposal = await assist(kind === "quickFix" ? { kind, path, text, version: 5, position }
          : { kind, path, text, version: 5 }, new AbortController().signal);
      });
      if (proposal?.kind !== kind || !("verifySavedInputs" in proposal))
        throw new Error(`Missing Kotlin ${kind} edit`);
      const { verifySavedInputs } = proposal;
      await expect(verifySavedInputs(() => true)).resolves.toBe(true);
      let verifying = false;
      testHarness.savedEditorContents[path] = () => { verifying = true; return delayedRead; };
      const pending = verifySavedInputs(() => true);
      await waitFor(() => expect(verifying).toBe(true));
      act(() => {
        editor.switchActiveFile(peer);
        editor.switchActiveFile(path);
      });
      release();
      await expect(pending).resolves.toBe(false);
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: path, content: text });
    } finally {
      release();
      restoreSettings();
    }
  });

  it("undoes a Kotlin return type change from an affected Java caller", async () => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Scores.kt";
    const caller = "src/main/java/Caller.java";
    const peer = "src/main/java/Peer.java";
    const before = "fun score(): Int = 42";
    const after = "fun score(): Long = 42L";
    const callerBefore = "class Caller { int value() { return ScoresKt.score(); } }";
    const callerAfter = "class Caller { int value() { return Math.toIntExact(ScoresKt.score()); } }";
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: before, language: "kotlin" },
      [caller]: { filePath: caller, content: callerBefore, language: "java" },
      [peer]: { filePath: peer, content: "class Peer {}", language: "java" },
    };
    testHarness.externalJavaCapabilities.methods = [{ name: "refactor.preview", requiresProject: true, writesWorkspace: false,
      features: { kotlinSavedChangeIntToLongReturnType: true, kotlinSavedChangeIntToLongReturnTypeLeaseRebind: true } }];
    const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
    const query = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "query").mockImplementation(async request =>
      javaProjectContextResponse(request));
    const watch = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "watch").mockResolvedValue(async () => {});
    const { applyKotlinEdit, previewKotlinChangeReturnType, rollbackKotlinEdit } = await import("@ide/tauri-adapters");
    testHarness.editorAdapter.inspectContent = async (file: string) => ({ ...testHarness.savedEditorContents[file] });
    testHarness.editorAdapter.acceptDiskSnapshot = vi.fn();
    const restoreSettings = configureKotlinProject();
    const dialog = HTMLDialogElement.prototype;
    const dialogMethods = Object.getOwnPropertyDescriptors(dialog);
    Object.defineProperties(dialog, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
    const transaction = { path, transactionId: "transaction-return-type", warnings: [], changedFiles: [
      { path, change: "edit" as const, primary: true }, { path: caller, change: "edit" as const, primary: false },
    ] };
    try {
      vi.mocked(previewKotlinChangeReturnType).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, operation: "changeSignature.changeReturnType", planId: "plan-return-type",
        diff: "Widen score and adapt Caller.value", warnings: [], canApply: true, affectedFiles: [path, caller],
        snapshotHash: "a".repeat(64), contextHash: "b".repeat(64), toolchainProjectionHash: "c".repeat(64),
      }));
      vi.mocked(applyKotlinEdit).mockImplementationOnce(async () => {
        testHarness.savedEditorContents[path].content = after;
        testHarness.savedEditorContents[caller].content = callerAfter;
        return transaction;
      });
      vi.mocked(rollbackKotlinEdit).mockImplementationOnce(async () => {
        testHarness.savedEditorContents[path].content = before;
        testHarness.savedEditorContents[caller].content = callerBefore;
        return transaction;
      });
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      fireEvent.click(screen.getByRole("tab", { name: "Project" }));
      fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
      await screen.findByText("Effective Java project context synchronized.");
      const editor = testHarness.editorViewModel;
      await act(async () => {
        await editor.openFile(caller);
        await editor.openFile(path);
        editor.updateCursorPosition(path, { line: 1, column: 7 });
      });
      fireEvent.click(screen.getByRole("button", { name: "Review Kotlin Return Type" }));
      fireEvent.click(screen.getByRole("button", { name: "Preview" }));
      fireEvent.click(await screen.findByRole("button", { name: "Apply" }));
      const undoLabel = "Undo Kotlin Return Type Change";
      await screen.findByRole("button", { name: undoLabel });
      await act(async () => { await editor.openFile(peer); });
      expect(screen.queryByRole("button", { name: undoLabel })).toBeNull();
      act(() => editor.switchActiveFile(caller));
      const undo = screen.getByRole<HTMLButtonElement>("button", { name: undoLabel });
      expect(screen.getByTestId("Editor").dataset.content).toBe(callerAfter);
      act(() => editor.updateContent(caller, callerAfter + "\n// An unsaved edit"));
      expect(undo.disabled).toBe(true);
      expect(rollbackKotlinEdit).not.toHaveBeenCalled();
      act(() => editor.updateContent(caller, callerAfter));
      fireEvent.click(undo);
      await screen.findByText("Kotlin return type change undone.");
      expect(rollbackKotlinEdit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path, text: after }),
        expect.anything(), transaction.transactionId);
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: caller, content: callerBefore });
      expect(testHarness.savedEditorContents[path].content).toBe(before);
    } finally {
      cleanup();
      Object.defineProperties(dialog, dialogMethods);
      if (!dialogMethods.showModal) Reflect.deleteProperty(dialog, "showModal");
      if (!dialogMethods.close) Reflect.deleteProperty(dialog, "close");
      delete testHarness.editorAdapter.inspectContent;
      delete testHarness.editorAdapter.acceptDiskSnapshot;
      query.mockRestore();
      watch.mockRestore();
      restoreSettings();
    }
  });

  it.each(["ready", "restored caret", "restored edit", "restored build edit", "unsupported"] as const)(
    "waits for capability discovery before opening an F2 Kotlin review (%s)", async scenario => {
      testHarness.useRealEditor = true;
      const path = "src/main/kotlin/Probe.kt";
      const text = "fun answer() = 42\nfun other() = 0";
      const position = { line: 1, column: 7 };
      const descriptor = "pom.xml";
      const build = "<project/>";
      testHarness.savedEditorContents = {
        [path]: { filePath: path, content: text, language: "kotlin" },
        [descriptor]: { filePath: descriptor, content: build, language: "xml" },
      };
      testHarness.externalJavaCapabilities.methods = scenario === "unsupported" ? [] : [
        { name: "refactor.preview", requiresProject: true, writesWorkspace: false,
          features: { kotlinSavedPrivateCursorRename: true, kotlinSavedPrivateRenameLeaseRebind: true } },
        { name: "refactor.apply", requiresProject: true, writesWorkspace: true,
          features: { kotlinSavedPrivateRenameVerifiedApply: true } },
      ];
      let finishDiscovery!: () => void;
      const discovery = new Promise<typeof testHarness.externalJavaCapabilities>(resolve => {
        finishDiscovery = () => resolve(testHarness.externalJavaCapabilities);
      });
      const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
      const query = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "query").mockImplementation(async request =>
        javaProjectContextResponse(request));
      const watch = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "watch").mockResolvedValue(async () => {});
      const { previewKotlinRename, applyKotlinEdit } = await import("@ide/tauri-adapters");
      const restoreSettings = configureKotlinProject();
      const dialog = HTMLDialogElement.prototype;
      const dialogMethods = Object.getOwnPropertyDescriptors(dialog);
      Object.defineProperties(dialog, {
        showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
        close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
      });
      let unmount: (() => void) | undefined;
      try {
        testHarness.refactorKitAdapter.getCapabilities.mockReturnValueOnce(discovery);
        vi.mocked(previewKotlinRename).mockReset().mockImplementation(async ({ requestId }) => ({
          requestId, path, operation: "renameSymbol", newName: "result", occurrences: 1,
          planId: "plan", diff: "Rename answer to result", warnings: [], canApply: true,
          snapshotHash: "a".repeat(64), contextHash: "b".repeat(64), toolchainProjectionHash: "c".repeat(64),
        }));
        const { App } = await import("../App");
        ({ unmount } = render(<App />));
        await screen.findByText("Workspace: Workspace One");
        const editor = testHarness.editorViewModel;
        await act(async () => {
          if (scenario === "restored build edit") await editor.openFile(descriptor);
          await editor.openFile(path);
        });
        expect(testHarness.kotlinNavigation.rename).toBeUndefined();
        fireEvent.click(screen.getByRole("tab", { name: "Project" }));
        fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
        await screen.findByText("Effective Java project context synchronized.");
        expect(testHarness.kotlinNavigation.rename).toBeTypeOf("function");
        let pending!: Promise<void>;
        act(() => { pending = testHarness.kotlinNavigation.rename(path, position); });
        expect(screen.getByText("Waiting for RefactorKit capability discovery…")).toBeTruthy();
        expect(screen.queryByRole("textbox", { name: "New name" })).toBeNull();
        expect(previewKotlinRename).not.toHaveBeenCalled();
        if (scenario === "restored caret") act(() => {
          editor.updateCursorPosition(path, { line: 2, column: 5 });
          editor.updateCursorPosition(path, position);
        });
        if (scenario === "restored edit") act(() => {
          editor.updateContent(path, "// temporary\n" + text);
          editor.updateContent(path, text);
        });
        if (scenario === "restored build edit") act(() => {
          editor.updateContent(descriptor, "<project><name>changed</name></project>");
          editor.updateContent(descriptor, build);
        });
        await act(async () => { finishDiscovery(); await discovery; });
        await act(async () => { await pending; });
        expect(screen.queryByText("Waiting for RefactorKit capability discovery…")).toBeNull();
        expect(previewKotlinRename).not.toHaveBeenCalled();
        if (scenario === "ready") {
          fireEvent.change(screen.getByRole("textbox", { name: "New name" }), { target: { value: "result" } });
          fireEvent.click(screen.getByRole("button", { name: "Preview" }));
          await screen.findByRole("button", { name: "Apply" });
          expect(previewKotlinRename).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ path, text }), expect.anything(), { line: 0, character: 6 }, "result", false,
          );
        } else {
          expect(screen.queryByRole("textbox", { name: "New name" })).toBeNull();
          if (scenario === "unsupported") expect(screen.getByText("RefactorKit does not support Kotlin rename.")).toBeTruthy();
        }
        expect(applyKotlinEdit).not.toHaveBeenCalled();
        expect(testHarness.savedEditorContents[path].content).toBe(text);
      } finally {
        finishDiscovery();
        unmount?.();
        Object.defineProperties(dialog, dialogMethods);
        if (!dialogMethods.showModal) Reflect.deleteProperty(dialog, "showModal");
        if (!dialogMethods.close) Reflect.deleteProperty(dialog, "close");
        vi.mocked(previewKotlinRename).mockReset();
        query.mockRestore();
        watch.mockRestore();
        restoreSettings();
      }
    },
  );

  it.each([
    ["extractMethod", "kotlinSavedExtractMethodIntExpression", "Review Kotlin Extract Method", "ready"],
    ["extractVariable", "kotlinSavedExtractVariableLocalInitializer", "Review Kotlin Extract Variable", "ready"],
    ["inlineMethod", "kotlinSavedInlineMethodIntExpression", "Review Kotlin Inline Method", "ready"],
    ["inlineVariable", "kotlinSavedInlineVariableLocalInitializer", "Review Kotlin Inline Variable", "ready"],
    ["extractMethod", "kotlinSavedExtractMethodIntExpression", "Review Kotlin Extract Method", "selection changed"],
    ["inlineVariable", "kotlinSavedInlineVariableLocalInitializer", "Review Kotlin Inline Variable", "caret restored"],
    ["moveDeclaration", "kotlinSavedTopLevelFunctionMove", "Review Kotlin Move", "ready"],
    ["safeDelete", "kotlinSavedPrivateFunctionSafeDelete", "Review Kotlin Safe Delete", "caret restored"],
    ["organizeImports", "kotlinSavedOrganizeImports", "Review Kotlin Imports", "ready"],
    ["formatFile", "kotlinSavedFormatDocument", "Review Kotlin Formatting", "ready"],
  ] as const)("waits for capability discovery before the %s review (%s, %s, %s)", async (operation, capability, title, scenario) => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Probe.kt";
    const text = "fun answer() = 40 + 2";
    const range = { start: { line: 0, character: 15 }, end: { line: 0, character: 21 } };
    const position = { line: 1, column: 8 };
    testHarness.savedEditorContents = { [path]: { filePath: path, content: text, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [{
      name: "refactor.preview", requiresProject: true, writesWorkspace: false,
      features: { [capability]: true, [`${capability}LeaseRebind`]: true },
    }];
    let finishDiscovery!: () => void;
    const discovery = new Promise<typeof testHarness.externalJavaCapabilities>(resolve => {
      finishDiscovery = () => resolve(testHarness.externalJavaCapabilities);
    });
    const { applyKotlinEdit } = await import("@ide/tauri-adapters");
    const restoreSettings = configureKotlinProject();
    const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
    const query = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "query").mockImplementation(async request =>
      javaProjectContextResponse(request));
    const watch = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "watch").mockResolvedValue(async () => {});
    const dialog = HTMLDialogElement.prototype;
    const dialogMethods = Object.getOwnPropertyDescriptors(dialog);
    Object.defineProperties(dialog, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
    let unmount: (() => void) | undefined;
    try {
      testHarness.refactorKitAdapter.getCapabilities.mockReturnValueOnce(discovery);
      const { App } = await import("../App");
      ({ unmount } = render(<App />));
      await screen.findByText("Workspace: Workspace One");
      fireEvent.click(screen.getByRole("tab", { name: "Project" }));
      fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
      await screen.findByText("Effective Java project context synchronized.");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      act(() => editor.updateCursorPosition(path, position));
      const selection = new AbortController();
      let pending!: Promise<void>;
      if (operation === "formatFile") fireEvent.click(screen.getByRole("button", { name: title }));
      else act(() => {
        if (operation === "extractMethod" || operation === "extractVariable")
          pending = testHarness.kotlinNavigation[operation](path, range, text, selection.signal);
        else if (operation === "inlineMethod" || operation === "inlineVariable")
          pending = testHarness.kotlinNavigation[operation](path, position, text);
        else {
          const command = testHarness.latestCommandPaletteCommands.find(
            (item: { id: string }) => item.id === `kotlin.refactor.${operation}`,
          );
          expect(command).toBeDefined();
          pending = command.run();
        }
      });
      expect(screen.getByText("Waiting for RefactorKit capability discovery…")).toBeTruthy();
      expect(screen.queryByRole("dialog", { name: title })).toBeNull();
      if (scenario === "selection changed") await act(async () => { selection.abort(); await pending; });
      if (scenario === "caret restored") act(() => {
        editor.updateCursorPosition(path, { line: 1, column: 4 });
        editor.updateCursorPosition(path, position);
      });
      await act(async () => { finishDiscovery(); await discovery; });
      await act(async () => { await pending; });
      expect(screen.queryByText("Waiting for RefactorKit capability discovery…")).toBeNull();
      if (scenario === "ready") {
        expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
        expect(screen.getByRole("button", { name: "Preview" })).toBeTruthy();
      } else {
        expect(screen.queryByRole("dialog", { name: title })).toBeNull();
      }
      expect(applyKotlinEdit).not.toHaveBeenCalled();
      expect(testHarness.savedEditorContents[path].content).toBe(text);
    } finally {
      finishDiscovery();
      unmount?.();
      Object.defineProperties(dialog, dialogMethods);
      if (!dialogMethods.showModal) Reflect.deleteProperty(dialog, "showModal");
      if (!dialogMethods.close) Reflect.deleteProperty(dialog, "close");
      query.mockRestore();
      watch.mockRestore();
      restoreSettings();
    }
  });

  it.each([
    ["source edit", "Preview"], ["source edit", "Apply"],
    ["companion edit", "pending Preview"], ["companion edit", "Apply"],
    ["tab switch", "Preview"], ["tab switch", "Apply"], ["tab switch", "pending Preview"],
    ["preview capability loss", "pending Preview"], ["Apply capability loss", "Apply"],
  ] as const)("retires a Kotlin rename review after a temporary %s before %s", async (change, phase) => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Probe.kt";
    const peer = "src/main/kotlin/Other.kt";
    const text = "fun answer() = 42";
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: text, language: "kotlin" },
      [peer]: { filePath: peer, content: "fun other() = 0", language: "kotlin" },
    };
    testHarness.externalJavaCapabilities.methods = [
      { name: "refactor.preview", requiresProject: true, writesWorkspace: false,
        features: { kotlinSavedPrivateCursorRename: true, kotlinSavedPrivateRenameLeaseRebind: true } },
      { name: "refactor.apply", requiresProject: true, writesWorkspace: true,
        features: { kotlinSavedPrivateRenameVerifiedApply: true } },
    ];
    const dialog = HTMLDialogElement.prototype;
    const dialogMethods = Object.getOwnPropertyDescriptors(dialog);
    Object.defineProperties(dialog, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
    const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
    const query = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "query").mockImplementation(async request =>
      javaProjectContextResponse(request));
    const watch = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "watch").mockResolvedValue(async () => {});
    const { previewKotlinRename, applyKotlinEdit } = await import("@ide/tauri-adapters");
    const restoreSettings = configureKotlinProject();
    let unmount: (() => void) | undefined;
    let finishPreview: (() => void) | undefined;
    try {
      const { App } = await import("../App");
      ({ unmount } = render(<App />));
      await screen.findByText("Workspace: Workspace One");
      fireEvent.click(screen.getByRole("tab", { name: "Project" }));
      fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
      await screen.findByText("Effective Java project context synchronized.");
      const editor = testHarness.editorViewModel;
      await act(async () => {
        await editor.openFile(peer);
        await editor.openFile(path);
      });
      const rename = () => act(() => testHarness.kotlinNavigation.rename(path, { line: 1, column: 5 }));
      const startPreview = (delay = false) => {
        const reply: typeof previewKotlinRename = async ({ requestId }) => ({
          requestId, path, operation: "renameSymbol", newName: "result", occurrences: 1,
          planId: "plan", diff: "Rename answer to result", warnings: [], canApply: true,
          snapshotHash: "a".repeat(64), contextHash: "b".repeat(64), toolchainProjectionHash: "c".repeat(64),
        });
        vi.mocked(previewKotlinRename).mockImplementationOnce(delay ? (...args) => new Promise(resolve => {
          finishPreview = () => resolve(reply(...args));
        }) : reply);
        fireEvent.change(screen.getByRole("textbox", { name: "New name" }), { target: { value: "result" } });
        fireEvent.click(screen.getByRole("button", { name: "Preview" }));
      };
      const preview = async () => {
        startPreview();
        return screen.findByRole("button", { name: "Apply" });
      };
      rename();
      const obsolete = phase === "Apply" ? await preview() : screen.getByRole("button", { name: "Preview" });
      if (phase === "pending Preview") {
        startPreview(true);
        await waitFor(() => expect(finishPreview).toBeTypeOf("function"));
      }
      if (change === "source edit") {
        act(() => {
          editor.updateContent(path, "// temporarily edited\n" + text);
          editor.updateContent(path, text);
        });
      } else if (change === "companion edit") {
        act(() => {
          const saved = testHarness.savedEditorContents[peer].content;
          editor.updateContent(peer, "// temporarily edited\n" + saved);
          editor.updateContent(peer, saved);
        });
        expect(obsolete.isConnected).toBe(false);
      } else if (change === "tab switch") {
        act(() => {
          editor.switchActiveFile(peer);
          editor.switchActiveFile(path);
        });
      } else {
        const capabilities = structuredClone(testHarness.externalJavaCapabilities);
        const refresh = async (value: typeof capabilities) => {
          testHarness.refactorKitAdapter.getCapabilities.mockResolvedValueOnce(value);
          await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh RefactorKit" })));
        };
        fireEvent.click(screen.getByRole("button", { name: "Settings" }));
        fireEvent.click(screen.getByRole("tab", { name: "Java" }));
        await screen.findByTestId("RefactorKitDiscovery");
        await refresh(structuredClone(capabilities));
        expect(screen.getByRole("dialog", { name: "Review Kotlin Rename" })).toBeDefined();
        const changed = structuredClone(capabilities);
        const method = change === "preview capability loss" ? "refactor.preview" : "refactor.apply";
        const previousRename = testHarness.kotlinNavigation.rename;
        changed.methods.find((item: { name: string }) => item.name === method).features = {};
        await refresh(changed);
        expect(screen.queryByRole("dialog", { name: "Review Kotlin Rename" })).toBeNull();
        if (change === "preview capability loss") {
          act(() => previousRename(path, { line: 1, column: 5 }));
          expect(screen.queryByRole("dialog", { name: "Review Kotlin Rename" })).toBeNull();
        }
        await refresh(capabilities);
      }
      if (phase === "pending Preview") await act(async () => finishPreview?.());
      expect(obsolete.isConnected).toBe(false);
      expect(screen.queryByRole("dialog", { name: "Review Kotlin Rename" })).toBeNull();
      if (change === "companion edit")
        expect(screen.getByText("Editor buffers changed after the review started. Reopen the Kotlin review.")).toBeTruthy();
      expect(previewKotlinRename).toHaveBeenCalledTimes(phase === "Preview" ? 0 : 1);
      expect(applyKotlinEdit).not.toHaveBeenCalled();

      rename();
      expect((await preview()).isConnected).toBe(true);
      expect(previewKotlinRename).toHaveBeenCalledTimes(phase === "Preview" ? 1 : 2);
      expect(testHarness.savedEditorContents[path].content).toBe(text);
    } finally {
      finishPreview?.();
      unmount?.();
      query.mockRestore();
      watch.mockRestore();
      restoreSettings();
      Object.defineProperties(dialog, dialogMethods);
      if (!dialogMethods.showModal) Reflect.deleteProperty(dialog, "showModal");
      if (!dialogMethods.close) Reflect.deleteProperty(dialog, "close");
    }
  });

  it.each(["ready", "reader unavailable", "caret restored"] as const)(
    "guards parameter lookup during discovery and before Preview (%s)", async scenario => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Order.kt";
    const peerPath = "src/main/kotlin/Peer.kt";
    const peer = "fun peer() = 42";
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: "private fun score(left: Int, right: Int): Int = left - right", language: "kotlin" },
      [peerPath]: { filePath: peerPath, content: peer, language: "kotlin" },
    };
    testHarness.externalJavaCapabilities.methods = [
      { name: "refactor.preview", requiresProject: true, writesWorkspace: false,
        features: { kotlinSavedReorderIntParameters: true, kotlinSavedReorderIntParametersLeaseRebind: true } },
      { name: "kotlin.changeSignatureParameters", requiresProject: true, writesWorkspace: false,
        features: { declaredParameterOrder: true, savedCursor: true, semanticLease: true } },
    ];
    if (scenario === "reader unavailable")
      testHarness.externalJavaCapabilities.methods = testHarness.externalJavaCapabilities.methods.filter(
        (method: { name: string }) => method.name !== "kotlin.changeSignatureParameters",
      );
    const dialog = HTMLDialogElement.prototype;
    const dialogMethods = Object.getOwnPropertyDescriptors(dialog);
    Object.defineProperties(dialog, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
    const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
    const query = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "query").mockImplementation(async request =>
      javaProjectContextResponse(request));
    const watch = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "watch").mockResolvedValue(async () => {});
    const { readKotlinChangeSignatureParameters, previewKotlinReorderParameters } = await import("@ide/tauri-adapters");
    const readParameters = vi.mocked(readKotlinChangeSignatureParameters);
    const previewOrder = vi.mocked(previewKotlinReorderParameters);
    readParameters.mockImplementation(async ({ requestId }) => ({
      requestId, path, functionName: "score",
      parameters: [{ name: "left", type: "kotlin.Int" }, { name: "right", type: "kotlin.Int" }],
    }));
    previewOrder.mockImplementation(async ({ requestId }, _context, _position, order) => ({
      requestId, path, order, operation: "changeSignature.reorderParameters",
      planId: "plan", diff: "Reorder score parameters", warnings: [], canApply: true,
      snapshotHash: "a".repeat(64), contextHash: "b".repeat(64), toolchainProjectionHash: "c".repeat(64),
    }));
    let finishDiscovery!: () => void;
    const discovery = new Promise<typeof testHarness.externalJavaCapabilities>(resolve => {
      finishDiscovery = () => resolve(testHarness.externalJavaCapabilities);
    });
    const restoreSettings = configureKotlinProject();
    let unmount: (() => void) | undefined;
    try {
      testHarness.refactorKitAdapter.getCapabilities.mockReturnValueOnce(discovery);
      const { App } = await import("../App");
      ({ unmount } = render(<App />));
      await screen.findByText("Workspace: Workspace One");
      fireEvent.click(screen.getByRole("tab", { name: "Project" }));
      fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
      await screen.findByText("Effective Java project context synchronized.");
      const editor = testHarness.editorViewModel;
      await act(async () => {
        await editor.openFile(peerPath);
        await editor.openFile(path);
      });
      act(() => editor.updateCursorPosition(path, { line: 1, column: 15 }));
      const requestReview = () => {
        const command = testHarness.latestCommandPaletteCommands.find(
          (item: { id: string }) => item.id === "kotlin.refactor.changeSignature.reorderParameters");
        expect(command).toBeDefined();
        act(() => { void command.run(); });
      };
      const swap = async () => fireEvent.click(await screen.findByRole("button", { name: "Swap parameters" }));
      requestReview();
      expect(screen.getByText("Waiting for RefactorKit capability discovery…")).toBeTruthy();
      expect(readParameters).not.toHaveBeenCalled();
      expect(previewOrder).not.toHaveBeenCalled();
      if (scenario === "caret restored") act(() => {
        editor.updateCursorPosition(path, { line: 1, column: 20 });
        editor.updateCursorPosition(path, { line: 1, column: 15 });
      });
      await act(async () => { finishDiscovery(); await discovery; });
      if (scenario !== "ready") {
        expect(screen.queryByRole("dialog", { name: "Review Kotlin Parameter Order" })).toBeNull();
        expect(readParameters).not.toHaveBeenCalled();
        expect(previewOrder).not.toHaveBeenCalled();
        if (scenario === "reader unavailable")
          expect(screen.getByText("RefactorKit does not support Kotlin parameter reorder.")).toBeTruthy();
        return;
      }
      await swap();
      expect(readParameters).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ path }), expect.anything(), { line: 0, character: 14 }, "changeSignature.reorderParameters",
      );
      act(() => {
        editor.updateContent(peerPath, "// temporary edit\n" + peer);
        editor.updateContent(peerPath, peer);
      });
      expect(screen.queryByRole("dialog", { name: "Review Kotlin Parameter Order" })).toBeNull();
      expect(screen.getByText("Editor buffers changed after the review started. Reopen the Kotlin review.")).toBeTruthy();
      expect(previewOrder).not.toHaveBeenCalled();

      requestReview();
      await swap();
      fireEvent.click(screen.getByRole("button", { name: "Preview" }));
      expect(await screen.findByRole("button", { name: "Apply" })).toBeDefined();
      expect(readParameters).toHaveBeenCalledTimes(2);
      expect(previewOrder).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ path }), expect.anything(), { line: 0, character: 14 }, ["right", "left"]);
    } finally {
      finishDiscovery();
      unmount?.();
      readParameters.mockReset();
      previewOrder.mockReset();
      query.mockRestore();
      watch.mockRestore();
      restoreSettings();
      Object.defineProperties(dialog, dialogMethods);
      if (!dialogMethods.showModal) Reflect.deleteProperty(dialog, "showModal");
      if (!dialogMethods.close) Reflect.deleteProperty(dialog, "close");
    }
  });

  it("retires Kotlin assistance and reviews when the build changes and restores review after synchronization", async () => {
    testHarness.useRealEditor = true;
    const path = "app/src/main/kotlin/Probe.kt";
    const script = "Standalone.kts";
    const text = "val answer=calculate(21)";
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: text, language: "kotlin" },
      [script]: { filePath: script, content: text, language: "kotlin" },
    };
    testHarness.externalJavaCapabilities.methods = [
      { name: "refactor.preview", requiresProject: true, writesWorkspace: false,
        features: { kotlinSavedPrivateCursorRename: true, kotlinSavedPrivateRenameLeaseRebind: true,
          kotlinSavedOrganizeImports: true, kotlinSavedFormatDocument: true } },
      { name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
        features: { standaloneSavedSignatureHelp: true } },
    ];
    const dialog = HTMLDialogElement.prototype;
    const dialogMethods = Object.getOwnPropertyDescriptors(dialog);
    Object.defineProperties(dialog, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
    const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
    const prototype = TauriJavaProjectContextAdapter.prototype;
    const query = vi.spyOn(prototype, "query").mockImplementation(async request => javaProjectContextResponse(request));
    let changeProject!: () => void;
    const watch = vi.spyOn(prototype, "watch").mockImplementation(async (authority, projectPath, watchId, listener) => {
      changeProject = () => listener({ ...authority, projectPath, watchId, status: "changed", changeKind: "buildConfiguration" });
      return async () => {};
    });
    const restoreSettings = configureKotlinProject();
    let finish!: () => void;
    try {
      const { readKotlinDraft, previewKotlinRename, applyKotlinEdit } = await import("@ide/tauri-adapters");
      vi.mocked(previewKotlinRename).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, operation: "renameSymbol", newName: "result", occurrences: 1,
        planId: "plan", diff: "Rename answer to result", warnings: [], canApply: true,
        snapshotHash: "a".repeat(64), contextHash: "b".repeat(64), toolchainProjectionHash: "c".repeat(64),
      }));
      vi.mocked(readKotlinDraft).mockResolvedValueOnce({
        kind: "format", path, version: 5, formattedText: "val answer = calculate(21)",
      });
      vi.mocked(readKotlinDraft).mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({
          kind: "signatureHelp", path, version: 5, signatures: [],
          activeSignature: 0, activeParameter: 0,
        });
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      fireEvent.click(screen.getByRole("tab", { name: "Project" }));
      fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
      await screen.findByText("Effective Java project context synchronized.");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      const assist = testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist;
      const buffer = { path, text, version: 5 };
      let format!: Awaited<ReturnType<typeof assist>>;
      await act(async () => { format = await assist({ ...buffer, kind: "format" }, new AbortController().signal); });
      if (format?.kind !== "format") throw new Error("Missing Kotlin format result");
      expect(format.isCurrent()).toBe(true);
      const requestRename = testHarness.kotlinNavigation.rename;
      const imports = screen.getByRole("button", { name: "Review Kotlin Imports" });
      const formatting = screen.getByRole("button", { name: "Review Kotlin Formatting" });
      expect(imports.hasAttribute("disabled")).toBe(false);
      expect(formatting.hasAttribute("disabled")).toBe(false);
      act(() => requestRename(path, { line: 1, column: 5 }));
      fireEvent.change(screen.getByRole("textbox", { name: "New name" }), { target: { value: "result" } });
      fireEvent.click(screen.getByRole("button", { name: "Preview" }));
      const apply = await screen.findByRole("button", { name: "Apply" });
      const pending = assist({ ...buffer, kind: "signatureHelp", position: { line: 0, character: 21 } },
        new AbortController().signal);
      await waitFor(() => expect(readKotlinDraft).toHaveBeenCalledTimes(2));
      act(changeProject);
      expect(apply.isConnected).toBe(false);
      expect(testHarness.kotlinNavigation.rename).toBeUndefined();
      expect(imports.hasAttribute("disabled")).toBe(true);
      expect(formatting.hasAttribute("disabled")).toBe(true);
      act(() => requestRename(path, { line: 1, column: 5 }));
      expect(screen.queryByRole("button", { name: "Preview" })).toBeNull();
      expect(previewKotlinRename).toHaveBeenCalledOnce();
      expect(applyKotlinEdit).not.toHaveBeenCalled();
      expect(format.isCurrent()).toBe(false);
      await expect(format.verifySavedInputs(() => true)).resolves.toBe(false);
      finish();
      await expect(pending).resolves.toBeNull();
      expect(screen.getByTestId("Editor").dataset.content).toBe(text);

      vi.mocked(readKotlinDraft).mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({
          kind: "signatureHelp", path: script, version: 5, signatures: [],
          activeSignature: 0, activeParameter: 0,
        });
      }));
      await act(async () => { await testHarness.editorViewModel.openFile(script); });
      const scriptAssist = testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist;
      const scriptQuery = scriptAssist({ ...buffer, path: script, kind: "signatureHelp", position: { line: 0, character: 21 } },
        new AbortController().signal);
      await waitFor(() => expect(readKotlinDraft).toHaveBeenCalledTimes(3));
      fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
      await screen.findByText("Effective Java project context synchronized.");
      expect(testHarness.kotlinDraftAssist).toBe(scriptAssist);
      await act(async () => {
        finish();
        await expect(scriptQuery).resolves.toMatchObject({ kind: "signatureHelp", path: script });
      });
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      expect(screen.getByRole("button", { name: "Review Kotlin Imports" }).hasAttribute("disabled")).toBe(false);
      expect(screen.getByRole("button", { name: "Review Kotlin Formatting" }).hasAttribute("disabled")).toBe(false);
      act(() => testHarness.kotlinNavigation.rename(path, { line: 1, column: 5 }));
      fireEvent.change(screen.getByRole("textbox", { name: "New name" }), { target: { value: "result" } });
      expect(screen.getByRole("button", { name: "Preview" }).hasAttribute("disabled")).toBe(false);
    } finally {
      finish?.();
      cleanup();
      for (const method of ["showModal", "close"]) {
        if (dialogMethods[method]) Object.defineProperty(dialog, method, dialogMethods[method]);
        else Reflect.deleteProperty(dialog, method);
      }
      query.mockRestore();
      watch.mockRestore();
      restoreSettings();
    }
  });

  it.each([
    ["kt", "hover"], ["kt", "completion"], ["kt", "signatureHelp"],
    ["kts", "hover"], ["kts", "completion"], ["kts", "signatureHelp"],
  ] as const)("gives F12 priority over an active %s %s request", async (extension, kind) => {
    testHarness.useRealEditor = true;
    const path = `Probe.${extension}`;
    const text = "val answer = choose()";
    testHarness.savedEditorContents = { [path]: { filePath: path, content: text, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [
      { name: "intelligence.cancel", requiresProject: false, writesWorkspace: false,
        features: { requestIdCancellation: true } },
      { name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
        features: { standaloneSavedHover: true, standaloneSavedCompletion: true, standaloneSavedSignatureHelp: true,
          standaloneSavedDefinition: true, cooperativeCancellation: true } },
    ];
    const restoreSettings = configureKotlinProject();
    let finish!: () => void;
    try {
      const { readKotlinDraft, readKotlinDefinition } = await import("@ide/tauri-adapters");
      const superseded = {
        hover: { kind: "hover" as const, text: "obsolete hover" },
        completion: { kind: "completion" as const, items: [], incomplete: false },
        signatureHelp: { kind: "signatureHelp" as const, signatures: [], activeSignature: 0, activeParameter: 0 },
      }[kind];
      vi.mocked(readKotlinDraft).mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ ...superseded, path, version: 5 });
      }));
      vi.mocked(readKotlinDefinition).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, location: {
          path, range: { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } },
        },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      const assist = testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist;
      const assistance = assist({ kind, path, version: 5, text, position: { line: 0, character: 14 } },
        new AbortController().signal);
      await waitFor(() => expect(readKotlinDraft).toHaveBeenCalledOnce());
      const cursorSignal = vi.mocked(readKotlinDraft).mock.calls[0][4];
      let definition!: Promise<void>;
      act(() => { definition = testHarness.kotlinNavigation.definition(path, { line: 1, column: 14 }); });
      await waitFor(() => expect(cursorSignal?.aborted).toBe(true));
      expect(readKotlinDefinition).not.toHaveBeenCalled();
      await act(async () => { finish(); await definition; });
      await expect(assistance).resolves.toBeNull();
      expect(readKotlinDraft).toHaveBeenCalledOnce();
      expect(readKotlinDefinition).toHaveBeenCalledOnce();
      expect(screen.getByTestId("Editor").dataset.revealColumn).toBe("5");
    } finally {
      finish?.();
      restoreSettings();
    }
  });

  it.each([
    ["project", "Probe.kt", "Check saved Kotlin"],
    ["saved script", "Probe.kts", "Check saved Kotlin script"],
    ["draft", "Probe.kts", "Check Kotlin script draft"],
    ["Gradle", "build.gradle.kts", "Check Gradle script syntax"],
    ["edited and restored", "Probe.kt", "Check saved Kotlin"],
    ["unsupported", "Probe.kts", "Check saved Kotlin script"],
  ] as const)("waits for capability discovery before a manual Kotlin check (%s)", async (scenario, path, label) => {
    testHarness.useRealEditor = true;
    const content = "val answer = missing()";
    const draftText = "\n" + content;
    testHarness.savedEditorContents = { [path]: { filePath: path, content, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [{
      name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
      features: {
        standaloneSavedDiagnostics: scenario === "saved script",
        standaloneDraftDiagnostics: scenario === "draft",
        gradleDslSavedSyntaxDiagnostics: scenario === "Gradle",
      },
    }];
    let finishDiscovery!: () => void;
    const discovery = new Promise<typeof testHarness.externalJavaCapabilities>(resolve => {
      finishDiscovery = () => resolve(testHarness.externalJavaCapabilities);
    });
    const restoreSettings = configureKotlinProject();
    const { readKotlinDiagnostics, readKotlinDraftDiagnostics } = await import("@ide/tauri-adapters");
    try {
      testHarness.refactorKitAdapter.getCapabilities.mockReturnValueOnce(discovery);
      const diagnostics = [{ severity: "error" as const, message: "Unresolved name after discovery",
        range: { start: { line: 0, character: 13 }, end: { line: 0, character: 20 } } }];
      vi.mocked(readKotlinDiagnostics).mockReset().mockImplementation(async ({ requestId }) => ({
        requestId, path, otherDiagnostics: 0, diagnostics,
        ...(scenario === "Gradle" ? { analysisMode: "syntax-only" as const } : {}),
      }));
      vi.mocked(readKotlinDraftDiagnostics).mockReset().mockImplementation(async ({ requestId }, draft) => ({
        kind: "diagnostics", requestId, path, version: draft.version, total: 1, truncated: false, diagnostics,
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      if (scenario === "draft") act(() => { editor.updateContent(path, draftText); });
      const command = testHarness.latestCommandPaletteCommands.find((item: { id: string }) =>
        item.id === "kotlin.check-diagnostics");
      expect(command?.label).toBe(label);
      if (scenario === "project") act(() => { void command.run(); });
      else fireEvent.click(screen.getByRole("button", { name: label }));
      expect(screen.getByText("Waiting for RefactorKit capability discovery…")).toBeTruthy();
      expect(readKotlinDiagnostics).not.toHaveBeenCalled();
      expect(readKotlinDraftDiagnostics).not.toHaveBeenCalled();
      if (scenario === "edited and restored") act(() => {
        editor.updateContent(path, draftText);
        editor.updateContent(path, content);
      });
      await act(async () => { finishDiscovery(); await discovery; });
      expect(screen.queryByText("Waiting for RefactorKit capability discovery…")).toBeNull();
      if (scenario === "edited and restored" || scenario === "unsupported") {
        expect(readKotlinDiagnostics).not.toHaveBeenCalled();
        expect(readKotlinDraftDiagnostics).not.toHaveBeenCalled();
        if (scenario === "unsupported") expect(screen.getByText(
          "The current runtime does not support diagnostics for this Kotlin document.",
        )).toBeTruthy();
      } else {
        await screen.findByText(scenario === "Gradle"
          ? "1 Gradle script syntax diagnostic in Problems."
          : "1 Kotlin diagnostic in Problems.");
        if (scenario === "draft") {
          expect(readKotlinDraftDiagnostics).toHaveBeenCalledOnce();
          expect(vi.mocked(readKotlinDraftDiagnostics).mock.calls[0]?.[1]).toMatchObject({ text: draftText });
          expect(readKotlinDiagnostics).not.toHaveBeenCalled();
        } else {
          expect(readKotlinDiagnostics).toHaveBeenCalledOnce();
          expect(vi.mocked(readKotlinDiagnostics).mock.calls[0]?.[0]).toMatchObject({ path, text: content });
        }
      }
      expect(testHarness.savedEditorContents[path].content).toBe(content);
    } finally {
      finishDiscovery();
      vi.mocked(readKotlinDiagnostics).mockReset();
      vi.mocked(readKotlinDraftDiagnostics).mockReset();
      restoreSettings();
    }
  });

  it.each([
    ["F12", "Probe.kts"],
    ["F12 during manual check", "Probe.kts"],
    ["manual check", "Probe.kts"],
    ["manual check", "build.gradle.kts"],
  ] as const)("gives %s priority over a pending diagnostic check in %s", async (priority, path) => {
    testHarness.useRealEditor = true;
    const gradleDsl = path.endsWith(".gradle.kts");
    const content = "val answer = missing()";
    testHarness.savedEditorContents = { [path]: { filePath: path, content, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [
      { name: "intelligence.cancel", requiresProject: false, writesWorkspace: false,
        features: { requestIdCancellation: true } },
      { name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
        features: {
          [gradleDsl ? "gradleDslSavedSyntaxDiagnostics" : "standaloneSavedDiagnostics"]: true,
          standaloneSavedDefinition: true, cooperativeCancellation: true,
        } },
    ];
    const restoreSettings = configureKotlinProject();
    let finishFirstCheck!: () => void;
    try {
      const { readKotlinDiagnostics, readKotlinDefinition } = await import("@ide/tauri-adapters");
      const reply = (requestId: string) => ({
        requestId, path, otherDiagnostics: 0,
        ...(gradleDsl ? { analysisMode: "syntax-only" as const } : {}),
        diagnostics: [{
          message: "Unresolved script name", severity: "error" as const,
          range: { start: { line: 0, character: 13 }, end: { line: 0, character: 20 } },
        }],
      });
      vi.mocked(readKotlinDiagnostics)
        .mockImplementationOnce(({ requestId }) => new Promise(resolve => {
          finishFirstCheck = () => resolve(reply(requestId));
        }))
        .mockImplementationOnce(async ({ requestId }) => reply(requestId));
      const navigate = priority.startsWith("F12");
      const manual = priority === "F12 during manual check";
      if (navigate) {
        vi.mocked(readKotlinDefinition).mockImplementationOnce(async ({ requestId }) => ({
          requestId, path, location: {
            path, range: { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } },
          },
        }));
      }
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      const checkButton = screen.getByRole<HTMLButtonElement>("button", { name: gradleDsl ? "Check Gradle script syntax" : "Check saved Kotlin script" });
      if (manual) fireEvent.click(checkButton);
      await waitFor(() => expect(readKotlinDiagnostics).toHaveBeenCalledOnce(), { timeout: 3_000 });
      const firstSignal = vi.mocked(readKotlinDiagnostics).mock.calls[0][1];
      expect(checkButton.disabled).toBe(manual);
      let definition: Promise<void> | undefined;
      if (navigate) {
        act(() => { definition = testHarness.kotlinNavigation.definition(path, { line: 1, column: 14 }); });
      } else {
        fireEvent.click(checkButton);
        expect(checkButton.disabled).toBe(true);
      }
      expect(firstSignal?.aborted).toBe(true);
      expect(readKotlinDefinition).not.toHaveBeenCalled();
      expect(readKotlinDiagnostics).toHaveBeenCalledOnce();
      await act(async () => { finishFirstCheck(); await definition; });
      await screen.findByText(gradleDsl ? "1 Gradle script syntax diagnostic in Problems."
        : "1 Kotlin diagnostic in Problems.", {}, { timeout: 3_000 });
      expect(readKotlinDiagnostics).toHaveBeenCalledTimes(2);
      expect(readKotlinDiagnostics).toHaveBeenLastCalledWith(
        expect.objectContaining({ path, text: content }), expect.any(AbortSignal),
      );
      expect(screen.getByTestId("Editor").dataset).toMatchObject({
        content, diagnosticsCount: "1", revealColumn: navigate ? "5" : "",
      });
      expect(checkButton.disabled).toBe(false);
    } finally {
      finishFirstCheck?.();
      restoreSettings();
    }
  });

  it.each([
    ["Probe.kt", "Check Kotlin draft", "intelligence.query", "kotlinImmutableEditorOverlayDiagnostics"],
    ["Probe.kts", "Check Kotlin script draft", "kotlin.script.query", "standaloneDraftDiagnostics"],
    ["build.gradle.kts", "Check Gradle script syntax", "kotlin.script.query", "gradleDslDraftSyntaxDiagnostics"],
  ] as const)("checks %s drafts manually on a runtime without cooperative cancellation", async (path, label, name, feature) => {
    testHarness.useRealEditor = true;
    const saved = "val answer = 42";
    const draft = "val answer = missing()";
    testHarness.savedEditorContents = { [path]: { filePath: path, content: saved, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [{
      name, requiresProject: true, writesWorkspace: false,
      features: { [feature]: true, snapshotBound: true, semanticLease: true },
    }];
    const { readKotlinDraftDiagnostics } = await import("@ide/tauri-adapters");
    const restoreSettings = configureKotlinProject();
    try {
      vi.mocked(readKotlinDraftDiagnostics).mockImplementationOnce(async ({ requestId }, { version }) => ({
        kind: "diagnostics", requestId, path, version, diagnostics: [], total: 0, truncated: false,
        ...(path.endsWith(".gradle.kts") ? { analysisMode: "syntax-only" as const } : {}),
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });

      vi.useFakeTimers();
      act(() => editor.updateContent(path, draft));
      await act(() => vi.advanceTimersByTimeAsync(701));
      expect(readKotlinDraftDiagnostics).not.toHaveBeenCalled();
      const check = screen.getByRole<HTMLButtonElement>("button", { name: label });
      expect(check.disabled).toBe(false);
      await act(async () => { fireEvent.click(check); });
      expect(readKotlinDraftDiagnostics).toHaveBeenCalledOnce();
      expect(readKotlinDraftDiagnostics).toHaveBeenCalledWith(
        expect.objectContaining({ path, text: saved }), expect.objectContaining({ text: draft }),
      );
      expect(screen.getByText(path.endsWith(".gradle.kts")
        ? "No syntax diagnostics for this Gradle script draft."
        : "No diagnostics for this draft.")).toBeTruthy();
      expect(screen.getByTestId("Editor").dataset.content).toBe(draft);
      expect(testHarness.savedEditorContents[path].content).toBe(saved);
    } finally {
      vi.mocked(readKotlinDraftDiagnostics).mockReset();
      vi.useRealTimers();
      restoreSettings();
    }
  });

  it.each(["main", "test"] as const)("uses the supported diagnostics route for Kotlin %s with a MAIN-only runtime", async sourceSet => {
    testHarness.useRealEditor = true;
    const root = `app/src/${sourceSet}/kotlin`;
    const path = `${root}/Probe.kt`;
    const content = "val answer = 42";
    testHarness.savedEditorContents = { [path]: { filePath: path, content, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [
      { name: "intelligence.cancel", requiresProject: false, writesWorkspace: false,
        features: { requestIdCancellation: true } },
      { name: "intelligence.query", requiresProject: true, writesWorkspace: false,
        features: { kotlinImmutableEditorOverlayDiagnostics: true, snapshotBound: true, semanticLease: true } },
    ];
    const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
    const query = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "query").mockImplementation(async request => {
      const response = javaProjectContextResponse(request);
      const owner = response.context.modules[0].sourceSets[0];
      owner.id = `maven-custom-${sourceSet}`;
      owner.kind = "custom";
      owner.sourceRoots = [root];
      owner.analysisSourceRoots = [root];
      owner.compileClasspath = [];
      owner.runtimeClasspath = [];
      owner.sourceRootEvidence = [{ path: root, origin: "build-plugin", providerId: "maven-effective-v1",
        pluginId: "org.jetbrains.kotlin:kotlin-maven-plugin", availability: "complete", descriptorPath: "app/pom.xml",
        profileId: null, executionId: sourceSet, goal: sourceSet === "main" ? "compile" : "test-compile", phase: null }];
      return response;
    });
    const watch = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "watch").mockResolvedValue(async () => {});
    const restoreSettings = configureKotlinProject();
    const { readKotlinDraftDiagnostics, readKotlinDiagnostics } = await import("@ide/tauri-adapters");
    try {
      vi.mocked(readKotlinDiagnostics).mockImplementation(async request => ({ path, requestId: request.requestId,
        diagnostics: [], otherDiagnostics: 0 }));
      vi.mocked(readKotlinDraftDiagnostics).mockImplementation(async (request, draft) => ({ kind: "diagnostics",
        path, requestId: request.requestId, diagnostics: [], version: draft.version, total: 0, truncated: false }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      fireEvent.click(screen.getByRole("tab", { name: "Project" }));
      fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
      await screen.findByText("Effective Java project context synchronized.");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      const check = screen.getByRole("button", { name: "Check saved Kotlin" });
      if (sourceSet === "main") {
        await screen.findByText("No diagnostics for this saved file.", {}, { timeout: 3_000 });
        fireEvent.click(check);
        await waitFor(() => expect(readKotlinDraftDiagnostics).toHaveBeenCalledTimes(2));
        expect(readKotlinDraftDiagnostics).toHaveBeenLastCalledWith(expect.objectContaining({ path, text: content }),
          { text: content, version: expect.any(Number), companions: [] }, expect.any(AbortSignal));
        expect(readKotlinDiagnostics).not.toHaveBeenCalled();
      } else {
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 800)); });
        expect(readKotlinDraftDiagnostics).not.toHaveBeenCalled();
        expect(readKotlinDiagnostics).not.toHaveBeenCalled();
        fireEvent.click(check);
        await screen.findByText("No diagnostics for this saved file.");
        expect(readKotlinDiagnostics).toHaveBeenCalledOnce();
        expect(readKotlinDraftDiagnostics).not.toHaveBeenCalled();
        act(() => testHarness.editorViewModel.updateContent(path, "val answer = 43"));
        expect(screen.queryByRole("button", { name: "Check Kotlin draft" })).toBeNull();
        expect((screen.getByRole("button", { name: "Check saved Kotlin" }) as HTMLButtonElement).disabled).toBe(true);
      }
    } finally {
      vi.mocked(readKotlinDraftDiagnostics).mockReset();
      vi.mocked(readKotlinDiagnostics).mockReset();
      query.mockRestore();
      watch.mockRestore();
      restoreSettings();
    }
  });

  it("cancels the explicit Kotlin check and resumes after a delayed save and context refresh", async () => {
    testHarness.useRealEditor = true;
    const path = "app/src/main/kotlin/Probe.kt";
    const broken = "val answer = missing()";
    const corrected = "val answer = 42";
    testHarness.savedEditorContents = { [path]: { filePath: path, content: broken, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [
      { name: "intelligence.cancel", requiresProject: false, writesWorkspace: false,
        features: { requestIdCancellation: true } },
      { name: "intelligence.query", requiresProject: true, writesWorkspace: false,
        features: { kotlinImmutableEditorOverlayDiagnostics: true, kotlinTestDraftDiagnostics: true,
          snapshotBound: true, semanticLease: true } },
    ];
    const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
    const prototype = TauriJavaProjectContextAdapter.prototype;
    let finishSave: (() => void) | undefined;
    let finishRefresh: (() => void) | undefined;
    let announceSourceChange: (() => void) | undefined;
    const query = vi.spyOn(prototype, "query")
      .mockImplementationOnce(async request => javaProjectContextResponse(request))
      .mockImplementationOnce(request => new Promise(resolve => {
        finishRefresh = () => {
          const response = javaProjectContextResponse(request);
          response.context.snapshotHash = "f".repeat(64);
          resolve(response);
        };
      }));
    const watch = vi.spyOn(prototype, "watch").mockImplementation(async (authority, projectPath, watchId, listener) => {
      announceSourceChange = () => listener({ ...authority, projectPath, watchId, status: "changed", changeKind: "source" });
      return async () => {};
    });
    const restoreSettings = configureKotlinProject();
    const { readKotlinDraftDiagnostics, readKotlinDiagnostics } = await import("@ide/tauri-adapters");
    let finishCheck: (() => void) | undefined;
    try {
      vi.mocked(readKotlinDraftDiagnostics).mockImplementation(async (request, draft) => {
        const diagnostics = draft.text === broken ? [{
          message: "Unresolved Kotlin name", severity: "error" as const,
          range: { start: { line: 0, character: 13 }, end: { line: 0, character: 20 } },
        }] : [];
        return { requestId: request.requestId, path, kind: "diagnostics", version: draft.version,
          diagnostics, total: diagnostics.length, truncated: false };
      });
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      fireEvent.click(screen.getByRole("tab", { name: "Project" }));
      fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
      await screen.findByText("Effective Java project context synchronized.");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      await screen.findByText("1 Kotlin diagnostic in Problems.", {}, { timeout: 3_000 });
      expect(screen.getByTestId("Editor").dataset.diagnosticsCount).toBe("1");
      expect(readKotlinDraftDiagnostics).toHaveBeenCalledOnce();

      vi.mocked(readKotlinDraftDiagnostics).mockImplementationOnce((request, draft) => new Promise(resolve => {
        finishCheck = () => resolve({
          kind: "diagnostics", path, requestId: request.requestId, version: draft.version,
          diagnostics: [], total: 0, truncated: false,
        });
      }));
      fireEvent.click(screen.getByRole("button", { name: "Check saved Kotlin" }));
      await waitFor(() => expect(readKotlinDraftDiagnostics).toHaveBeenCalledTimes(2));
      const manualSignal = vi.mocked(readKotlinDraftDiagnostics).mock.calls[1][2];
      expect(manualSignal?.aborted).toBe(false);
      act(() => editor.updateContent(path, corrected));
      expect(manualSignal?.aborted).toBe(true);
      expect(screen.getByTestId("Editor").dataset.diagnosticsCount).toBe("0");
      testHarness.editorAdapter.saveContent.mockImplementationOnce(() => {
        return new Promise(resolve => {
          testHarness.savedEditorContents[path].content = corrected;
          finishSave = () => resolve([]);
        });
      });
      let save!: Promise<void>;
      act(() => {
        save = editor.saveFile(path);
        announceSourceChange?.();
      });
      expect(screen.getByText("Source files changed. Refreshing project context…")).toBeTruthy();
      await screen.findByText("Waiting for editor saves before refreshing project context…");
      expect(query).toHaveBeenCalledOnce();
      await act(async () => { finishSave?.(); await save; });
      await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
      expect(readKotlinDraftDiagnostics).toHaveBeenCalledTimes(2);
      expect(screen.queryByText("No diagnostics for this saved file.")).toBeNull();
      await act(async () => { finishRefresh?.(); finishCheck?.(); });

      await screen.findByText("No diagnostics for this saved file.", {}, { timeout: 3_000 });
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ content: corrected, diagnosticsCount: "0" });
      expect(readKotlinDraftDiagnostics).toHaveBeenCalledTimes(3);
      expect(readKotlinDraftDiagnostics).toHaveBeenLastCalledWith(expect.objectContaining({ path, text: corrected }),
        { text: corrected, version: expect.any(Number), companions: [] }, expect.any(AbortSignal));
      expect(readKotlinDiagnostics).not.toHaveBeenCalled();
    } finally {
      finishCheck?.();
      finishSave?.();
      finishRefresh?.();
      vi.mocked(readKotlinDraftDiagnostics).mockReset();
      query.mockRestore();
      watch.mockRestore();
      restoreSettings();
    }
  });

  it("keeps Problems across equivalent discovery and retires only diagnostics from the changed analysis", async () => {
    testHarness.useRealEditor = true;
    const project = "src/main/kotlin/Probe.kt";
    const script = "Probe.kts";
    const content = "val answer = missing()";
    testHarness.savedEditorContents = {
      [project]: { filePath: project, content, language: "kotlin" },
      [script]: { filePath: script, content, language: "kotlin" },
    };
    testHarness.externalJavaCapabilities.methods = [
      { name: "kotlin.diagnostics", requiresProject: true, writesWorkspace: false,
        features: { compilerBacked: true, semanticLease: true, processAttestation: true } },
      { name: "kotlin.script.query", requiresProject: true, writesWorkspace: false, features: { standaloneSavedDiagnostics: true } },
    ];
    const original = testHarness.externalJavaCapabilities;
    const restoreSettings = configureKotlinProject();
    const { readKotlinDiagnostics } = await import("@ide/tauri-adapters");
    let finishRead: (() => void) | undefined;
    try {
      const message = (path: string) => path === script ? "Unresolved script name" : "Unresolved project name";
      vi.mocked(readKotlinDiagnostics).mockImplementation(async ({ requestId, path }) => ({
        requestId, path, otherDiagnostics: 0,
        diagnostics: [{ message: message(path), severity: "error",
          range: { start: { line: 0, character: 13 }, end: { line: 0, character: 20 } } }],
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      const open = async (path: string) => { await act(async () => { await editor.openFile(path); }); };
      const check = (path: string) => fireEvent.click(screen.getByRole("button", {
        name: path === script ? "Check saved Kotlin script" : "Check saved Kotlin",
      }));
      const problem = (path: string) => ({ name: new RegExp(message(path)) });
      await open(project);
      check(project);
      await screen.findByText("1 Kotlin diagnostic in Problems.");
      fireEvent.click(screen.getByRole("tab", { name: /Problems/ }));
      await screen.findByRole("treeitem", problem(project));
      await open(script);
      check(script);
      await screen.findByRole("treeitem", problem(script));
      expect(screen.getByRole("treeitem", problem(project))).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
      fireEvent.click(screen.getByRole("tab", { name: "Java" }));
      await screen.findByTestId("RefactorKitDiscovery");
      expect(screen.getByRole("treeitem", problem(project))).toBeDefined();
      const refresh = async (catalog: typeof original, status = testHarness.refactorKitStatus) => {
        testHarness.refactorKitAdapter.getCapabilities.mockResolvedValueOnce(catalog);
        testHarness.refactorKitAdapter.getStatus.mockResolvedValueOnce(status);
        await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh RefactorKit" })));
      };
      await refresh(structuredClone(original));
      expect(screen.getByRole("treeitem", problem(project))).toBeDefined();
      expect(screen.getByRole("treeitem", problem(script))).toBeDefined();
      expect(readKotlinDiagnostics).toHaveBeenCalledTimes(2);

      const changed = structuredClone(original);
      changed.methods[1].features.standaloneSavedDiagnostics = false;
      await refresh(changed);
      expect(screen.getByRole("treeitem", problem(project))).toBeDefined();
      expect(screen.queryByRole("treeitem", problem(script))).toBeNull();
      expect(screen.getByTestId("Editor").dataset.diagnosticsCount).toBe("0");
      await refresh(original);
      expect(screen.queryByRole("treeitem", problem(script))).toBeNull();
      check(script);
      await screen.findByRole("treeitem", problem(script));

      const savedProject = testHarness.savedEditorContents[project];
      const readSaved = vi.fn(() => new Promise(resolve => { finishRead = () => resolve(savedProject); }));
      testHarness.savedEditorContents[project] = readSaved;
      fireEvent.click(screen.getByRole("treeitem", problem(project)));
      await waitFor(() => expect(readSaved).toHaveBeenCalledOnce());
      await refresh(original, { ...testHarness.refactorKitStatus, version: "2.0.0" });
      expect(screen.queryByRole("treeitem", problem(project))).toBeNull();
      expect(screen.queryByRole("treeitem", problem(script))).toBeNull();
      testHarness.savedEditorContents[project] = savedProject;
      await act(async () => finishRead?.());
      expect(screen.getByTestId("Editor").dataset.filePath).toBe(script);
      await open(project);
      check(project);
      await screen.findByText("1 Kotlin diagnostic in Problems.");
      fireEvent.click(screen.getByRole("tab", { name: /Problems/ }));
      fireEvent.click(await screen.findByRole("treeitem", problem(project)));
      await waitFor(() => expect(screen.getByTestId("Editor").dataset).toMatchObject({
        filePath: project, content, diagnosticsCount: "1", revealLine: "1", revealColumn: "14",
      }));
    } finally {
      finishRead?.();
      vi.mocked(readKotlinDiagnostics).mockReset();
      restoreSettings();
    }
  });

  it("withdraws a Kotlin problem when the file on disk no longer matches", async () => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Probe.kt";
    const content = "val answer = missing()";
    const saved = { filePath: path, content, language: "kotlin" };
    testHarness.savedEditorContents = { [path]: saved };
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDiagnostics } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinDiagnostics).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, otherDiagnostics: 0,
        diagnostics: [{
          message: "Unresolved Kotlin name", severity: "error",
          range: { start: { line: 0, character: 13 }, end: { line: 0, character: 20 } },
        }],
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      fireEvent.click(screen.getByRole("button", { name: "Check saved Kotlin" }));
      await screen.findByText("1 Kotlin diagnostic in Problems.");
      fireEvent.click(screen.getByRole("tab", { name: /Problems/ }));
      const problem = screen.getByRole("treeitem", { name: /Unresolved Kotlin name/ });
      fireEvent.click(problem);
      const editor = screen.getByTestId("Editor");
      await waitFor(() => expect(editor.dataset.revealColumn).toBe("14"));

      testHarness.savedEditorContents[path] = { ...saved, content: "\n" + content };
      fireEvent.click(problem);
      await waitFor(() => expect(screen.queryByRole("treeitem", { name: /Unresolved Kotlin name/ })).toBeNull());
      expect(screen.getByRole("alert").textContent).toContain("The saved Kotlin source changed on disk");
      expect(editor.dataset.content).toBe(content);
      expect(editor.dataset.diagnosticsCount).toBe("0");
    } finally {
      restoreSettings();
    }
  });

  it.each(["saved file", "draft"] as const)(
    "keeps the active editor when a Kotlin diagnostic target changes during opening from a %s", async mode => {
    testHarness.useRealEditor = true;
    const draft = mode === "draft";
    const path = draft ? "Probe.kts" : "src/main/kotlin/Probe.kt";
    const other = "src/main/kotlin/Other.kt";
    const saved = "val answer = missing()";
    const content = draft ? "/* draft */ " + saved : saved;
    const start = content.indexOf("missing");
    const diagnostics = [{ message: "Unresolved Kotlin name", severity: "error" as const,
      range: { start: { line: 0, character: start }, end: { line: 0, character: start + 7 } } }];
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: saved, language: "kotlin" },
      [other]: { filePath: other, content: "fun other() = 0", language: "kotlin" },
    };
    if (draft) testHarness.externalJavaCapabilities.methods = [{
      name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
      features: { standaloneSavedDiagnostics: true, standaloneDraftDiagnostics: true },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDiagnostics, readKotlinDraftDiagnostics } = await import("@ide/tauri-adapters");
      const checkSource = async () => {
        if (draft) {
          vi.mocked(readKotlinDraftDiagnostics).mockImplementationOnce(async ({ requestId }, { version }) => ({
            requestId, path, kind: "diagnostics", version, total: 1, truncated: false, diagnostics,
          }));
        } else {
          vi.mocked(readKotlinDiagnostics).mockImplementationOnce(async ({ requestId }) => ({
            requestId, path, otherDiagnostics: 0, diagnostics,
          }));
        }
        const check = screen.getByRole<HTMLButtonElement>("button", { name: draft ? "Check Kotlin script draft" : "Check saved Kotlin" });
        expect(check.disabled).toBe(false);
        await act(async () => fireEvent.click(check));
        await screen.findByText("1 Kotlin diagnostic in Problems.");
        act(() => testHarness.activateEditorTab(other));
      };
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel as import("@ide/web-core").EditorViewModel;
      await act(async () => {
        await editor.openFile(other);
        await editor.openFile(path);
      });
      if (draft) act(() => editor.updateContent(path, content));
      await checkSource();
      fireEvent.click(screen.getByRole("tab", { name: /Problems/ }));
      const open = editor.openFile.bind(editor);
      const opening = vi.spyOn(editor, "openFile").mockImplementationOnce(async (...args) => {
        editor.updateContent(path, "\n" + content);
        return open(...args);
      });
      await act(async () => fireEvent.click(screen.getByRole("treeitem", { name: /Unresolved Kotlin name/ })));
      expect(opening).toHaveBeenCalledOnce();
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: other, revealRequestId: "" });
      expect(editor.tabs.find(tab => tab.filePath === path)?.isDirty).toBe(true);
      expect(testHarness.savedEditorContents[path].content).toBe(saved);
      expect(screen.queryByRole("treeitem", { name: /Unresolved Kotlin name/ })).toBeNull();
      act(() => {
        editor.updateContent(path, content);
        testHarness.activateEditorTab(path);
      });
      await checkSource();
      fireEvent.click(screen.getByRole("tab", { name: /Problems/ }));
      await act(async () => fireEvent.click(screen.getByRole("treeitem", { name: /Unresolved Kotlin name/ })));
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: path, revealLine: "1", revealColumn: String(start + 1) });
    } finally {
      restoreSettings();
    }
  });

  it("keeps a newer F12 destination while a Kotlin outline click verifies the saved file", async () => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Probe.kt";
    const saved = { filePath: path, content: "fun first() = second()\nfun second() = 42", language: "kotlin" };
    const first = { start: { line: 0, character: 4 }, end: { line: 0, character: 9 } };
    const second = { start: { line: 1, character: 4 }, end: { line: 1, character: 10 } };
    testHarness.savedEditorContents = { [path]: saved };
    let release!: () => void;
    const delayedRead = new Promise<typeof saved>(resolve => { release = () => resolve(saved); });
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDefinition, readKotlinStructure } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinStructure).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, truncated: false, symbols: [{ name: "first", kind: "function", range: first }],
      }));
      vi.mocked(readKotlinDefinition).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, location: { path, range: second },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      fireEvent.click(screen.getByRole("tab", { name: "Structure" }));
      fireEvent.click(screen.getByRole("button", { name: "Read Kotlin declarations" }));
      const symbol = await screen.findByRole("button", { name: "Open function first" });
      let reads = 0;
      testHarness.savedEditorContents[path] = () => ++reads === 1 ? delayedRead : saved;
      fireEvent.click(symbol);
      await waitFor(() => expect(reads).toBe(1));
      await act(() => testHarness.kotlinNavigation.definition(path, { line: 1, column: 15 }));
      const editor = screen.getByTestId("Editor");
      expect(editor.dataset.revealLine).toBe("2");
      await act(async () => { release(); });
      expect(editor.dataset.revealLine).toBe("2");
    } finally {
      release();
      restoreSettings();
    }
  });

  it.each(["saved", "cross-file", "mixed"] as const)("rechecks a clean Kotlin source before revealing a %s definition", async (mode) => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Calls.kt";
    const java = "src/main/java/Input.java";
    const target = mode === "cross-file" ? "src/main/kotlin/Choose.kt" : path;
    const javaText = "class Input {}";
    const saved = "fun choose() = 7\nval answer = choose()";
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: saved, language: "kotlin" },
      [java]: { filePath: java, content: javaText, language: "java" },
    };
    if (target !== path) testHarness.savedEditorContents[target] = { filePath: target, content: saved, language: "kotlin" };
    if (mode === "mixed") {
      testHarness.externalJavaCapabilities.methods = [{
        name: "intelligence.query", requiresProject: true, writesWorkspace: false,
        features: { kotlinDraftLocalJavaOverlayDefinition: true },
      }];
    }
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDefinition, readKotlinDraftDefinition } = await import("@ide/tauri-adapters");
      const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } };
      let finish!: () => void;
      const delay = <Result,>(result: Result) => new Promise<Result>(resolve => {
        finish = () => resolve(result);
      });
      if (mode === "mixed") {
        const reply = (requestId: string, version: number) => ({
          kind: "definition" as const, requestId, path, version, location: { path, range, version },
        });
        vi.mocked(readKotlinDraftDefinition)
          .mockImplementationOnce(({ requestId }, { version }) => delay(reply(requestId, version)))
          .mockImplementationOnce(async ({ requestId }, { version }) => reply(requestId, version));
      } else {
        const reply = (requestId: string) => ({
          requestId, path, location: { path: target, range, ...(target !== path ? { savedText: saved } : {}) },
        });
        vi.mocked(readKotlinDefinition)
          .mockImplementationOnce(({ requestId }) => delay(reply(requestId)))
          .mockImplementationOnce(async ({ requestId }) => reply(requestId));
      }
      const definition = mode === "mixed" ? readKotlinDraftDefinition : readKotlinDefinition;
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => {
        if (mode === "mixed") {
          await editor.openFile(java);
          editor.updateContent(java, javaText + "\n");
        }
        await editor.openFile(path);
      });

      const run = () => testHarness.kotlinNavigation.definition(path, { line: 2, column: 15 });
      let pending: Promise<void>;
      act(() => { pending = run(); });
      await waitFor(() => expect(definition).toHaveBeenCalledOnce());
      testHarness.savedEditorContents[path].content = "\n" + saved;
      await act(async () => { finish(); await pending; });
      expect(screen.getByTestId("Editor").getAttribute("data-content")).toBe(saved);
      expect(screen.getByTestId("Editor").getAttribute("data-file-path")).toBe(path);
      expect(screen.getByTestId("Editor").getAttribute("data-reveal-request-id")).toBe("");
      expect(screen.getByText("The saved Kotlin source changed. Reload the file before trying again.")).toBeTruthy();

      testHarness.savedEditorContents[path].content = saved;
      await act(run);
      expect(screen.getByTestId("Editor").getAttribute("data-file-path")).toBe(target);
      expect(screen.getByTestId("Editor").getAttribute("data-reveal-column")).toBe("5");
    } finally {
      restoreSettings();
    }
  });

  it.each(["build input", "Git"] as const)("retires Kotlin usages and cancels F12 after a %s change", async (change) => {
    testHarness.useRealEditor = true;
    const path = "app/src/main/kotlin/Calls.kt";
    const target = "app/src/main/kotlin/Target.kt";
    const targetText = "fun choose() = 7";
    const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } };
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: "val answer = choose()", language: "kotlin" },
      [target]: { filePath: target, content: targetText, language: "kotlin" },
    };
    testHarness.externalJavaCapabilities.methods = [
      { name: "intelligence.cancel", requiresProject: false, writesWorkspace: false,
        features: { requestIdCancellation: true } },
    ];
    const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
    const prototype = TauriJavaProjectContextAdapter.prototype;
    const query = vi.spyOn(prototype, "query").mockImplementation(async request => javaProjectContextResponse(request));
    let changeProject!: () => void;
    const watch = vi.spyOn(prototype, "watch").mockImplementation(async (authority, projectPath, watchId, listener) => {
      changeProject = () => listener({ ...authority, projectPath, watchId, status: "changed", changeKind: "buildConfiguration" });
      return async () => {};
    });
    const restoreSettings = configureKotlinProject();
    let finish!: () => void;
    try {
      const { readKotlinDefinition, readKotlinReferences } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinReferences).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, total: 1, truncated: false, complete: false,
        references: [{ path: target, range }], savedFiles: { [target]: targetText },
      }));
      const definition = vi.mocked(readKotlinDefinition);
      definition.mockImplementationOnce(({ requestId }) => new Promise(resolve => {
        finish = () => resolve({ requestId, path, location: { path: target, range, savedText: targetText } });
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      fireEvent.click(screen.getByRole("tab", { name: "Project" }));
      fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
      await screen.findByText("Effective Java project context synchronized.");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      const position = { line: 1, column: 15 };
      await act(() => testHarness.kotlinNavigation.references(path, position));
      const usage = screen.getByRole("button", { name: `${target}:1:5` });
      let pending!: Promise<void>;
      act(() => { pending = testHarness.kotlinNavigation.definition(path, position); });
      await waitFor(() => expect(definition).toHaveBeenCalledOnce());
      const signal = definition.mock.calls[0][2];
      expect(signal?.aborted).toBe(false);
      if (change === "Git") {
        const git = testHarness.gitWorkspaceAdapter;
        const main = { name: "main", head: "b".repeat(40) };
        const targetBranch = { name: "alternate", head: "c".repeat(40) };
        const snapshot = {
          activation: 7, revision: "a".repeat(64), head: main.head, branch: main.name,
          localBranches: [main, targetBranch], repositoryRoot: "/workspace/one", files: [], commits: [],
          authorName: "Fixture", authorEmail: "fixture@example.invalid", commitUnavailableReason: null,
        };
        git.inspect.mockResolvedValueOnce(snapshot);
        let finishGit!: () => void;
        const gitWrite = new Promise<void>(resolve => { finishGit = resolve; });
        git.mutate.mockImplementationOnce(async () => {
          await gitWrite;
          return { ...snapshot, head: targetBranch.head, branch: targetBranch.name };
        });
        fireEvent.click(screen.getByRole("tab", { name: "Git" }));
        fireEvent.click(screen.getByRole("checkbox", { name: /I trust this repository/ }));
        fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
        fireEvent.click(await screen.findByRole("tab", { name: "Branches" }));
        fireEvent.change(await screen.findByRole("combobox", { name: "Target Git branch" }), {
          target: { value: targetBranch.name },
        });
        fireEvent.click(screen.getByRole("button", { name: "Switch local branch" }));
        fireEvent.click(screen.getByRole("button", { name: "Open Java Project" }));
        const synchronize = screen.getByRole("button", { name: "Synchronize project" });
        expect(synchronize.hasAttribute("disabled")).toBe(true);
        fireEvent.click(synchronize);
        expect(query).toHaveBeenCalledOnce();
        fireEvent.click(screen.getByRole("tab", { name: "Git" }));
        await act(async () => { finishGit(); });
        await screen.findByText(/Git operation completed. Status refreshed./);
        expect(git.mutate).toHaveBeenCalledOnce();
      } else {
        act(changeProject);
      }
      expect(signal?.aborted).toBe(true);
      expect(usage.isConnected).toBe(false);
      expect(screen.queryByText("Resolving Kotlin definition…")).toBeNull();
      await act(async () => { finish(); await pending; });
      expect(screen.getByTestId("Editor").dataset.filePath).toBe(path);
      expect(editor.tabs.some((tab: { filePath: string }) => tab.filePath === target)).toBe(false);

      await act(() => testHarness.kotlinNavigation.definition(path, position));
      await act(() => testHarness.kotlinNavigation.references(path, position));
      expect(definition).toHaveBeenCalledOnce();
      expect(readKotlinReferences).toHaveBeenCalledOnce();
      expect(screen.getAllByText(change === "Git"
        ? /The Git operation may have changed project inputs. Synchronize the project in Java Project/
        : /Project build inputs changed on disk. Synchronize the project in Java Project/))
        .not.toHaveLength(0);

      fireEvent.click(screen.getByRole("tab", { name: "Files" }));
      expect(screen.queryByRole("button", { name: "Synchronize project" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Open Java Project" }));
      fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
      await screen.findByText("Effective Java project context synchronized.");
      expect(screen.queryByRole("button", { name: "Open Java Project" })).toBeNull();
      definition.mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, location: { path: target, range, savedText: targetText },
      }));
      await act(() => testHarness.kotlinNavigation.definition(path, position));
      expect(definition).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("Editor").dataset.filePath).toBe(target);
    } finally {
      finish?.();
      query.mockRestore();
      watch.mockRestore();
      restoreSettings();
    }
  });

  it.each(["reply", "open"] as const)("retires saved Kotlin usages after the query source changes on disk before %s", async (phase) => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Calls.kt";
    const target = "src/main/kotlin/Uses.kt";
    const text = "fun choose() = 7";
    const saved = "val answer = choose()";
    const label = `${target}:1:14`;
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: text, language: "kotlin" },
      [target]: { filePath: target, content: saved, language: "kotlin" },
    };
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinReferences } = await import("@ide/tauri-adapters");
      const references = vi.mocked(readKotlinReferences);
      let finish!: () => void;
      references.mockImplementationOnce(({ requestId }) => new Promise(resolve => {
        finish = () => resolve({
          requestId, path, total: 1, truncated: false, complete: false,
          references: [{ path: target, range: { start: { line: 0, character: 13 }, end: { line: 0, character: 19 } } }],
          savedFiles: { [target]: saved },
        });
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });

      let pending: Promise<void>;
      act(() => { pending = testHarness.kotlinNavigation.references(path, { line: 1, column: 5 }); });
      await waitFor(() => expect(references).toHaveBeenCalledOnce());
      const changeSource = () => { testHarness.savedEditorContents[path].content = "fun changed() = 7"; };
      if (phase === "reply") changeSource();
      await act(async () => { finish(); await pending; });
      if (phase === "open") {
        const usage = screen.getByRole("button", { name: label });
        changeSource();
        fireEvent.click(usage);
      }
      await screen.findByText(/The saved Kotlin source changed/);
      expect(screen.queryByRole("button", { name: label })).toBeNull();
      expect(screen.getByTestId("Editor").getAttribute("data-file-path")).toBe(path);
      expect(screen.getByTestId("Editor").getAttribute("data-content")).toBe(text);
    } finally {
      restoreSettings();
    }
  });

  it.each(["F12 during verification", "F12 during opening", "F12 after build input changes",
    "Open build script after a disk change during opening",
    "Find Usages after build input changes", "Find Usages when opening an outdated result",
    "F12 with declarative Gradle metadata", "Find Usages with declarative Gradle metadata"] as const)(
    "checks Gradle navigation authority for %s", async phase => {
    testHarness.useRealEditor = true;
    const path = "app/build.gradle.kts";
    const target = "library/build.gradle.kts";
    const source = 'dependencies { implementation(project(":library")) }';
    const targetText = "plugins { java }";
    const { createHash, webcrypto } = await import("node:crypto");
    vi.stubGlobal("crypto", webcrypto);
    const digest = (text: string) => createHash("sha256").update(text).digest("hex");
    const start = source.indexOf(":library");
    const range = { start: { line: 0, character: start }, end: { line: 0, character: start + 8 } };
    const targetFile = { filePath: target, content: targetText, language: "kotlin" };
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: source, language: "kotlin" },
      [target]: targetFile,
    };
    testHarness.externalJavaCapabilities.methods = [{
      name: "project.context.v7", requiresProject: true, writesWorkspace: false,
      features: { gradleKotlinBuildScriptDependencies: true },
    }];
    const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
    let declarative = phase.endsWith("with declarative Gradle metadata");
    const query = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "query").mockImplementation(async request => {
      if (declarative) return javaProjectContextResponse(request, "partial");
      const result = javaProjectContextResponse(request);
      const providerId = "gradle-effective-v1";
      const sourceSets = phase.startsWith("Open build script") ? result.context.modules[0]!.sourceSets : [];
      result.context.schemaVersion = "java-project-context-v7";
      result.context.providers[0]!.providerId = providerId;
      result.context.modules = [
        { providerId, id: ":app", name: "app", root: "app", buildRoot: ".", projectPath: ":app", sourceSets: [],
          gradleKotlinBuildScript: { path, contentSha256: digest(source),
            projectDependencies: [{ configuration: "implementation", targetModuleId: ":library", range }] } },
        { providerId, id: ":library", name: "library", root: "library", buildRoot: ".", projectPath: ":library", sourceSets,
          gradleKotlinBuildScript: { path: target, contentSha256: digest(targetText) } },
      ];
      return result;
    });
    let changeProject!: () => void;
    const watch = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "watch")
      .mockImplementation(async (authority, projectPath, watchId, listener) => {
        changeProject = () => listener({ ...authority, projectPath, watchId, status: "changed", changeKind: "buildConfiguration" });
        return async () => {};
      });
    const restoreSettings = configureKotlinProject();
    let release!: (file?: typeof targetFile) => void;
    const delayedRead = new Promise<typeof targetFile>(resolve => { release = (file = targetFile) => resolve(file); });
    try {
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      const position = { line: 1, column: start + 1 };
      const definition = () => testHarness.kotlinNavigation.definition(path, position);
      const usages = () => testHarness.kotlinNavigation.references(path, position);
      const findUsages = phase.startsWith("Find Usages");
      const recoveryNotice = () => findUsages ? screen.getByRole("region", { name: "Kotlin Usages" })
        : screen.getByRole("status", { name: "Kotlin Go to Definition" });
      if (phase.endsWith("after build input changes")) {
        await act(findUsages ? usages : definition);
        expect(recoveryNotice().textContent).toContain("Evaluate Gradle before");
        expect(query).not.toHaveBeenCalled();
        fireEvent.click(within(recoveryNotice()).getByRole("button", { name: "Open Java Project" }));
      } else {
        fireEvent.click(screen.getByRole("tab", { name: "Project" }));
      }
      fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
      if (declarative) {
        await screen.findByText(/Partial project context\. Effective import/);
        await act(findUsages ? usages : definition);
        const notice = recoveryNotice();
        expect(notice.textContent).toContain("Evaluate Gradle before");
        fireEvent.click(within(notice).getByRole("button", { name: "Open Java Project" }));
        expect(query).toHaveBeenCalledOnce();
        declarative = false;
        fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
      }
      await screen.findByText("Effective Java project context synchronized.");
      let reads = 0;
      if (phase.startsWith("Open build script")) {
        testHarness.savedEditorContents[target] = () => ++reads === 2 ? delayedRead : targetFile;
        const open = screen.getByRole("button", { name: "Open build script" });
        fireEvent.click(open);
        await waitFor(() => expect(reads).toBe(2));
        await act(async () => { release({ ...targetFile, content: targetText + "\n// External edit" }); });
        expect(editor.tabs.map((tab: { filePath: string }) => tab.filePath)).toEqual([path]);
        expect(screen.getByTestId("Editor").dataset.filePath).toBe(path);
        expect(screen.getByTestId("java-project-navigation-status").textContent).toContain("Synchronize Java Project");
        fireEvent.click(open);
        await waitFor(() => expect(screen.getByTestId("Editor").dataset).toMatchObject({
          filePath: target, content: targetText, revealLine: "1",
        }));
        expect(screen.queryByTestId("java-project-navigation-status")).toBeNull();
        return;
      }
      const usageLabel = `${path}:1:${start + 1}`;
      if (phase.endsWith("with declarative Gradle metadata")) {
        await act(findUsages ? usages : definition);
        if (findUsages) expect(screen.getByRole("button", { name: usageLabel })).toBeTruthy();
        else expect(screen.getByTestId("Editor").dataset.filePath).toBe(target);
        return;
      }
      if (phase === "Find Usages when opening an outdated result") {
        await act(usages);
        const usage = screen.getByRole("button", { name: usageLabel });
        const highlights = () => JSON.parse(screen.getByTestId("Editor").dataset.kotlinUsageHighlights!);
        expect(highlights()).toEqual([range]);
        testHarness.savedEditorContents[target] = { ...targetFile, content: targetText + "\n// Changed outside the IDE" };
        fireEvent.click(usage);
        await screen.findByText("Gradle build inputs changed. Evaluate Gradle before finding project usages.");
        const panel = screen.getByRole("region", { name: "Kotlin Usages" });
        expect(within(panel).queryByRole("button", { name: usageLabel })).toBeNull();
        expect(highlights()).toEqual([]);
        fireEvent.click(within(panel).getByRole("button", { name: "Open Java Project" }));
        expect(screen.getByRole("button", { name: "Synchronize project" })).toBeTruthy();
        expect(screen.getByTestId("Editor").dataset.filePath).toBe(path);
        return;
      }
      if (phase.endsWith("after build input changes")) {
        testHarness.savedEditorContents[target] = () => { reads++; return targetFile; };
        act(changeProject);
        await act(findUsages ? usages : definition);
        const notice = recoveryNotice();
        expect(notice.textContent).toContain("Project build inputs changed on disk.");
        expect(reads).toBe(0);
        fireEvent.click(within(notice).getByRole("button", { name: "Open Java Project" }));
        fireEvent.click(screen.getByRole("button", { name: "Synchronize project" }));
        await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
        await screen.findByText("Effective Java project context synchronized.");
        if (findUsages) {
          await act(usages);
          expect(screen.getByText("1 verified Gradle project usage. Results are partial.")).toBeTruthy();
          fireEvent.click(screen.getByRole("button", { name: usageLabel }));
          await waitFor(() => expect(screen.getByTestId("Editor").dataset)
            .toMatchObject({ filePath: path, revealLine: "1", revealColumn: String(start + 1) }));
          return;
        }
      } else {
        const heldRead = phase === "F12 during verification" ? 1 : 2;
        testHarness.savedEditorContents[target] = () => ++reads === heldRead ? delayedRead : targetFile;
        let pending!: Promise<void>;
        act(() => { pending = definition(); });
        await waitFor(() => expect(reads).toBe(heldRead));
        act(() => {
          editor.updateCursorPosition(path, { line: 1, column: 1 });
          editor.updateCursorPosition(path, position);
        });
        await act(async () => { release(); await pending; });
      }
      expect(editor.tabs.map((tab: { filePath: string }) => tab.filePath)).toEqual([path]);
      await act(definition);
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: target, revealLine: "1", revealColumn: "1" });
    } finally {
      release();
      query.mockRestore();
      watch.mockRestore();
      restoreSettings();
    }
  });

  it.each(["project destination", "saved script verification", "script draft capture"] as const)(
    "retires Kotlin F12 when the caret moves and returns during %s", async phase => {
    testHarness.useRealEditor = true;
    const project = phase === "project destination";
    const draft = phase === "script draft capture";
    const path = project ? "src/main/kotlin/Calls.kt" : "Probe.kts";
    const target = project ? "src/main/kotlin/Target.kt" : path;
    const declaration = "fun choose() = 7";
    const saved = "val answer = choose()";
    const text = project ? saved : declaration + "\n" + saved;
    const original = { filePath: path, content: text, language: "kotlin" };
    const destination = project ? { ...original, filePath: target, content: declaration } : original;
    const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } };
    testHarness.savedEditorContents = { [path]: original, [target]: destination };
    if (!project) testHarness.externalJavaCapabilities.methods = [{
      name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
      features: { standaloneSavedDefinition: true, standaloneDraftDefinition: true },
    }];
    const restoreSettings = configureKotlinProject();
    let release!: () => void;
    const delayedRead = new Promise<typeof destination>(resolve => { release = () => resolve(destination); });
    try {
      const { readKotlinDefinition, readKotlinDraftDefinition } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinDefinition).mockImplementation(async ({ requestId }) => ({
        requestId, path, location: { path: target, range, ...(project ? { savedText: declaration } : {}) },
      }));
      vi.mocked(readKotlinDraftDefinition).mockImplementation(async ({ requestId }, { version }) => ({
        requestId, path, kind: "definition", version, location: { path, range, version },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      if (draft) act(() => editor.updateContent(path, text + "\n"));
      let reads = 0;
      const heldRead = project ? 2 : 1;
      testHarness.savedEditorContents[target] = () => ++reads === heldRead ? delayedRead : destination;
      const position = { line: project ? 1 : 2, column: 15 };
      const definition = () => testHarness.kotlinNavigation.definition(path, position);
      let pending!: Promise<void>;
      act(() => { pending = definition(); });
      await waitFor(() => expect(reads).toBe(heldRead));
      expect(screen.getByText("Resolving Kotlin definition…")).toBeTruthy();
      act(() => {
        editor.updateCursorPosition(path, { line: 1, column: 1 });
        editor.updateCursorPosition(path, position);
      });
      expect(screen.queryByText("Resolving Kotlin definition…")).toBeNull();
      await act(async () => { release(); await pending; });
      expect(editor.tabs.map((tab: { filePath: string }) => tab.filePath)).toEqual([path]);
      expect(screen.getByTestId("Editor").dataset.revealRequestId).toBe("");
      if (draft) expect(readKotlinDraftDefinition).not.toHaveBeenCalled();
      await act(definition);
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: target, revealLine: "1", revealColumn: "5" });
    } finally {
      release();
      restoreSettings();
    }
  });

  it.each([false, true])("handles a Kotlin compiler refusal when a Java test source is verified (%s)", async javaSource => {
    testHarness.useRealEditor = true;
    const path = javaSource ? "app/src/test/java/pkg/ProbeTest.java" : "app/src/test/kotlin/ProbeTest.kt";
    const savedText = javaSource ? "package pkg;\nclass ProbeTest {}" : "package pkg\nclass ProbeTest { fun passes() {} }";
    const range = { start: { line: 1, character: 22 }, end: { line: 1, character: 28 } };
    testHarness.savedEditorContents = { [path]: { filePath: path, content: savedText, language: javaSource ? "java" : "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [{
      name: "kotlin.testSource", requiresProject: true, writesWorkspace: false,
      features: { savedJvmTestIdentity: true },
    }];
    const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
    const query = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "query").mockImplementation(async request => {
      const result = javaProjectContextResponse(request);
      result.context.schemaVersion = "java-project-context-v3";
      const module = result.context.modules[0]!;
      module.sourceSets = [{ ...module.sourceSets[0]!, id: "test", kind: "test",
        sourceRoots: ["app/src/test/kotlin"], outputDirectories: ["app/target/test-classes"] }];
      return result;
    });
    const restoreSettings = configureKotlinProject();
    const workspaceSymbols = vi.fn(async () => ({
      ok: true as const, requestId: "java-symbols",
      result: { provider: "jdt-ls", providerVersion: null, workspaceId: "workspace-one", generation: 3,
        isTruncated: false, symbols: [{ name: "ProbeTest", kind: "class" as const, containerName: "pkg", path, range }] },
    }));
    const language = await import("../features/java/useJavaLanguageController");
    const originalLanguage = language.useJavaLanguageController;
    const javaLanguage = javaSource ? vi.spyOn(language, "useJavaLanguageController").mockImplementation(options => ({
      ...originalLanguage(options),
      status: { ...testHarness.languageServiceStatus, state: "ready",
        capabilities: { ...testHarness.languageServiceStatus.capabilities, workspaceSymbols: true } },
      searchWorkspaceSymbols: workspaceSymbols,
    })) : undefined;
    const { readKotlinTestSource } = await import("@ide/tauri-adapters");
    try {
      const { KotlinCompilerSettingsRequiredError } = await import("@ide/contracts");
      const refusal = new KotlinCompilerSettingsRequiredError("Configure the Kotlin compiler.");
      vi.mocked(readKotlinTestSource).mockRejectedValueOnce(refusal);
      if (!javaSource) vi.mocked(readKotlinTestSource).mockImplementationOnce(async ({ requestId }) => ({
        requestId, status: "ready", location: { path, range, savedText },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      fireEvent.click(screen.getByRole("tab", { name: "Run" }));
      const openSource = testHarness.openReportedJavaTestSource as import("../features/java-execution/useJavaTestSourceAction").OpenJavaTestSource;
      const open = () => openSource({ className: "pkg.ProbeTest", name: "passes" },
        { projectPath: "app", buildTool: "maven" }, () => true);
      if (!javaSource) {
        await act(async () => { await expect(open()).rejects.toBe(refusal); });
        expect(testHarness.editorViewModel.tabs.some((tab: { filePath: string }) => tab.filePath === path)).toBe(false);
      }
      await act(open);
      if (javaSource) expect(workspaceSymbols).toHaveBeenCalledOnce();
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: path, revealLine: "2", revealColumn: "23" });
    } finally {
      vi.mocked(readKotlinTestSource).mockReset();
      javaLanguage?.mockRestore();
      query.mockRestore();
      restoreSettings();
    }
  });

  it.each(["declaration", "parameterized declaration", "failure location", "runtime", "tab selection"] as const)(
    "guards opening a Kotlin test source against a change to the %s", async destination => {
    testHarness.useRealEditor = true;
    const origin = "app/src/main/kotlin/Runner.kt";
    const peer = "app/src/main/kotlin/Peer.kt";
    const path = "app/src/test/kotlin/ProbeTest.kt";
    const parameterized = destination === "parameterized declaration";
    const savedText = `package pkg\nclass ProbeTest { fun passes(${parameterized ? "input: Int" : ""}) {\n    check(false)\n} }`;
    const range = { start: { line: 1, character: 22 }, end: { line: 1, character: 28 } };
    const failed = destination === "failure location";
    const { createHash, webcrypto } = await import("node:crypto");
    if (failed) vi.stubGlobal("crypto", webcrypto);
    const digest = createHash("sha256").update(savedText).digest("hex");
    const existing = { filePath: path, content: savedText, language: "kotlin" };
    const replaceRuntime = destination === "runtime";
    const switchTabs = destination === "tab selection";
    let release!: () => void;
    const heldRead = new Promise<typeof existing>(resolve => { release = () => resolve(existing); });
    let destinationReads = 0;
    testHarness.savedEditorContents = {
      [origin]: { filePath: origin, content: "fun run() = 0", language: "kotlin" },
      [peer]: { filePath: peer, content: "fun peer() = 0", language: "kotlin" },
      [path]: () => {
        destinationReads++;
        if (switchTabs || (replaceRuntime && destinationReads === 2)) return heldRead;
        return destinationReads === 1 ? existing : { ...existing, content: "\n" + savedText };
      },
    };
    testHarness.externalJavaCapabilities.methods = [
      { name: "kotlin.testSource", requiresProject: true, writesWorkspace: false,
        features: { savedJvmTestIdentity: true, ...(parameterized ? { savedJvmJupiterValueSourceTestIdentity: true } : {}) } },
    ];
    const { TauriJavaProjectContextAdapter } = await import("@ide/tauri-adapters/java-project-context-tauri");
    const query = vi.spyOn(TauriJavaProjectContextAdapter.prototype, "query").mockImplementation(async request => {
      const result = javaProjectContextResponse(request);
      result.context.schemaVersion = "java-project-context-v3";
      const module = result.context.modules[0]!;
      module.sourceSets = [{ ...module.sourceSets[0]!, id: "test", kind: "test",
        sourceRoots: ["app/src/test/kotlin"], outputDirectories: ["app/target/test-classes"] }];
      return result;
    });
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinTestSource } = await import("@ide/tauri-adapters");
      const reply: typeof readKotlinTestSource = async ({ requestId }) => ({
        requestId, status: "ready", location: { path, range, savedText },
      });
      vi.mocked(readKotlinTestSource).mockImplementationOnce(reply).mockImplementationOnce(reply);
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => {
        if (switchTabs) await testHarness.editorViewModel.openFile(peer);
        await testHarness.editorViewModel.openFile(origin);
      });
      fireEvent.click(screen.getByRole("tab", { name: "Run" }));
      const open = () => (testHarness.openReportedJavaTestSource as
        import("../features/java-execution/useJavaTestSourceAction").OpenJavaTestSource)({
        className: "pkg.ProbeTest", name: failed ? "ordinary test display label" : "passes",
        ...(parameterized ? { methodSource: { className: "pkg.ProbeTest", methodName: "passes", methodDescriptor: "(I)V" } } : {}),
        ...(failed ? {
          state: "failed", detail: "    at pkg.ProbeTest.passes(ProbeTest.kt:3)",
          methodSource: { className: "pkg.ProbeTest", methodName: "passes" },
        } : {}),
      }, {
        projectPath: "app", buildTool: "maven", kotlinSourceDigests: { [path]: digest },
      }, () => true);

      if (switchTabs) {
        let pending!: Promise<void>;
        act(() => { pending = open(); });
        await waitFor(() => expect(destinationReads).toBe(1));
        act(() => {
          testHarness.activateEditorTab(peer);
          testHarness.activateEditorTab(origin);
        });
        await act(async () => { release(); await pending; });
        expect(destinationReads).toBe(1);
      } else if (replaceRuntime) {
        let pending!: Promise<void>;
        act(() => { pending = open(); });
        await waitFor(() => expect(destinationReads).toBe(2));
        fireEvent.click(screen.getByRole("button", { name: "Settings" }));
        fireEvent.click(screen.getByRole("tab", { name: "Java" }));
        await screen.findByTestId("RefactorKitDiscovery");
        const status = structuredClone(testHarness.refactorKitStatus);
        const catalog = structuredClone(testHarness.externalJavaCapabilities);
        const refresh = async (version: string, methodAvailable: boolean) => {
          const capabilities = structuredClone(catalog);
          if (!methodAvailable) capabilities.methods = [];
          testHarness.refactorKitAdapter.getCapabilities.mockReset().mockResolvedValue(capabilities);
          testHarness.refactorKitAdapter.getStatus.mockReset().mockResolvedValue({ ...status, version });
          await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh RefactorKit" })));
          await screen.findByText(`RefactorKit ${version}`);
        };
        await refresh("2.0.0", false);
        await refresh(status.version, true);
        fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
        await act(async () => { release(); await pending; });
      } else {
        await act(async () => {
          await expect(open()).rejects.toThrow("The Kotlin test source changed.");
        });
      }
      if (!switchTabs) expect(destinationReads).toBe(2);
      expect(testHarness.editorViewModel.tabs.map((tab: { filePath: string }) => tab.filePath))
        .toEqual(switchTabs ? [peer, origin] : [origin]);
      expect(screen.getByTestId("Editor").getAttribute("data-file-path")).toBe(origin);

      testHarness.savedEditorContents[path] = existing;
      await act(open);
      if (failed || parameterized) expect(readKotlinTestSource).toHaveBeenLastCalledWith(expect.objectContaining({
        className: "pkg.ProbeTest", methodName: "passes", methodDescriptor: parameterized ? "(I)V" : undefined,
      }));
      expect(screen.getByTestId("Editor").dataset).toMatchObject({
        filePath: path, revealLine: failed ? "3" : "2", revealColumn: failed ? "1" : "23",
      });
    } finally {
      release();
      if (replaceRuntime) {
        testHarness.refactorKitAdapter.getCapabilities.mockReset();
        testHarness.refactorKitAdapter.getStatus.mockReset();
      }
      query.mockRestore();
      restoreSettings();
    }
  });

  it.each(["edited", "edited and restored"] as const)(
    "keeps the active editor when a Kotlin usage in a companion draft is %s during opening", async change => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Calls.kt";
    const target = "src/main/kotlin/Uses.kt";
    const text = "fun choose() = 7";
    const saved = "val answer = choose()";
    const draft = "\n" + saved;
    const targetFile = { filePath: target, content: saved, language: "kotlin" };
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: text, language: "kotlin" }, [target]: targetFile,
    };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { kotlinDraftSameSourceSetReferences: true },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDraftReferences } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinDraftReferences).mockImplementation(async ({ requestId }, { version, companions }) => ({
        kind: "references", requestId, path, version, total: 1, truncated: false, complete: false,
        references: [{ path: target, range: { start: { line: 1, character: 13 }, end: { line: 1, character: 19 } } }],
        savedFiles: {}, draftVersions: { [target]: companions![0].version },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel as import("@ide/web-core").EditorViewModel;
      await act(async () => {
        await editor.openFile(target);
        editor.updateContent(target, draft);
        await editor.openFile(path);
      });
      const references = () => testHarness.kotlinNavigation.references(path, { line: 1, column: 5 });
      await act(references);
      const open = editor.openFile.bind(editor);
      const opening = vi.spyOn(editor, "openFile").mockImplementationOnce(async (...args) => {
        editor.updateContent(target, draft + "\n// continue editing");
        if (change === "edited and restored") editor.updateContent(target, draft);
        return open(...args);
      });
      const link = () => screen.getByRole("button", { name: `${target}:2:14` });
      await act(async () => fireEvent.click(link()));
      expect(opening).toHaveBeenCalledOnce();
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: path, revealRequestId: "" });
      expect(editor.tabs.find(tab => tab.filePath === target)?.isDirty).toBe(true);
      await act(references);
      await act(async () => fireEvent.click(link()));
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: target, revealLine: "2", revealColumn: "14" });
      expect(screen.getByTestId("Editor").dataset.content).toBe(change === "edited" ? draft + "\n// continue editing" : draft);
      expect(testHarness.savedEditorContents[target].content).toBe(saved);
    } finally {
      restoreSettings();
    }
  });

  it.each(["path", "contents", "path during loading", "contents during loading"] as const)(
    "retires saved Kotlin usages when the destination %s changes", async (change) => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Calls.kt";
    const target = "src/main/kotlin/Uses.kt";
    const text = "fun choose() = 7";
    const saved = "val answer = choose()";
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: text, language: "kotlin" },
      [target]: { filePath: target, content: saved, language: "kotlin" },
    };
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinReferences } = await import("@ide/tauri-adapters");
      const references = vi.mocked(readKotlinReferences);
      const reply: typeof readKotlinReferences = async ({ requestId }) => ({
        requestId, path, total: 1, truncated: false, complete: false,
        references: [{ path: target, range: { start: { line: 0, character: 13 }, end: { line: 0, character: 19 } } }],
        savedFiles: { [target]: saved },
      });
      references.mockImplementationOnce(reply).mockImplementationOnce(reply);
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      const duringLoading = change.endsWith("during loading");
      if (!duringLoading) await act(async () => { await editor.openFile(target); });
      await act(async () => { await editor.openFile(path); });
      await act(() => testHarness.kotlinNavigation.references(path, { line: 1, column: 5 }));
      const label = `${target}:1:14`;
      const existing = { filePath: target, content: saved, language: "kotlin" };
      const changed = change.startsWith("path")
        ? { ...existing, filePath: "src/main/kotlin/Other.kt" }
        : { ...existing, content: "\n" + saved };
      let destinationReads = 0;
      testHarness.savedEditorContents[target] = duringLoading
        ? () => ++destinationReads === 1 ? existing : changed
        : changed;
      fireEvent.click(screen.getByRole("button", { name: label }));
      await screen.findByText("The result file changed. Run Find Usages again.");
      expect(screen.queryByRole("button", { name: label })).toBeNull();
      expect(screen.getByTestId("Editor").getAttribute("data-file-path")).toBe(path);
      expect(screen.getByTestId("Editor").getAttribute("data-reveal-request-id")).toBe("");
      if (duringLoading) {
        expect(destinationReads).toBe(2);
        expect(editor.tabs.map((tab: { filePath: string }) => tab.filePath)).toEqual([path]);
      }

      testHarness.savedEditorContents[target] = { filePath: target, content: saved, language: "kotlin" };
      await act(() => testHarness.kotlinNavigation.references(path, { line: 1, column: 5 }));
      fireEvent.click(screen.getByRole("button", { name: label }));
      await waitFor(() => {
        expect(screen.getByTestId("Editor").getAttribute("data-file-path")).toBe(target);
        expect(screen.getByTestId("Editor").getAttribute("data-reveal-column")).toBe("14");
      });
    } finally {
      restoreSettings();
    }
  });

  it("explains the runtime limit for Kotlin navigation with a Java draft", async () => {
    testHarness.useRealEditor = true;
    const path = "src/test/kotlin/Calls.kt";
    const java = "src/test/java/Input.java";
    const javaSaved = "class Input { static int value() { return 7; } }";
    const javaDraft = 'class Input { static String value() { return "seven"; } }';
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: "val answer = choose(Input.value())", language: "kotlin" },
      [java]: { filePath: java, content: javaSaved, language: "java" },
    };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { definitionAtPosition: true, referencesAtPosition: true, kotlinDraftSameSourceSetReferences: true },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const kotlin = await import("@ide/tauri-adapters");
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => {
        await editor.openFile(java);
        editor.updateContent(java, javaDraft);
        await editor.openFile(path);
      });
      const position = { line: 1, column: 15 };
      await act(() => testHarness.kotlinNavigation.definition(path, position));
      expect(screen.getByText(/RefactorKit does not support Go to Definition for Kotlin with unsaved Java files/)).toBeTruthy();
      await act(() => testHarness.kotlinNavigation.references(path, position));
      expect(screen.getByText(/RefactorKit does not support Find Usages for Kotlin with unsaved Java files/)).toBeTruthy();
      expect(kotlin.readKotlinDefinition).not.toHaveBeenCalled();
      expect(kotlin.readKotlinDraftDefinition).not.toHaveBeenCalled();
      expect(kotlin.readKotlinReferences).not.toHaveBeenCalled();
      expect(kotlin.readKotlinDraftReferences).not.toHaveBeenCalled();
      act(() => testHarness.activateEditorTab(java));
      expect(screen.getByTestId("Editor").getAttribute("data-content")).toBe(javaDraft);
      expect(editor.tabs.find((tab: { filePath: string }) => tab.filePath === java)?.isDirty).toBe(true);

      act(() => {
        editor.updateContent(java, javaSaved);
        testHarness.activateEditorTab(path);
      });
      expect(screen.queryByText(/with unsaved Java files/)).toBeNull();
      vi.mocked(kotlin.readKotlinDefinition).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, location: null,
      }));
      vi.mocked(kotlin.readKotlinReferences).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, complete: false, total: 0, truncated: false, references: [], savedFiles: {},
      }));
      await act(() => testHarness.kotlinNavigation.definition(path, position));
      await act(() => testHarness.kotlinNavigation.references(path, position));
      expect(kotlin.readKotlinDefinition).toHaveBeenCalledOnce();
      expect(kotlin.readKotlinReferences).toHaveBeenCalledOnce();
      expect(kotlin.readKotlinDraftDefinition).not.toHaveBeenCalled();
      expect(kotlin.readKotlinDraftReferences).not.toHaveBeenCalled();
    } finally {
      restoreSettings();
    }
  });

  it.each(["definition", "references"] as const)(
    "keeps Kotlin draft %s independent of standalone script drafts", async kind => {
      testHarness.useRealEditor = true;
      const path = "src/main/kotlin/Calls.kt";
      const script = "Scratch.kts";
      const build = "build.gradle.kts";
      const saved = "fun choose() = 7";
      const draft = saved + "\nval answer = choose()";
      const scriptSaved = "val note = 1";
      const scriptDraft = "val note = 2";
      const scriptUpdated = "val note = 3";
      const buildSaved = 'plugins { kotlin("jvm") }';
      testHarness.savedEditorContents = {
        [path]: { filePath: path, content: saved, language: "kotlin" },
        [script]: { filePath: script, content: scriptSaved, language: "kotlin" },
        [build]: { filePath: build, content: buildSaved, language: "kotlin" },
      };
      testHarness.externalJavaCapabilities.methods = [
        { name: "intelligence.query", requiresProject: true, writesWorkspace: false, features: {
          kotlinDraftSameSourceSetDefinition: true, kotlinDraftSameSourceSetReferences: true,
        } },
        { name: "intelligence.cancel", requiresProject: false, writesWorkspace: false, features: { requestIdCancellation: true } },
      ];
      const restoreSettings = configureKotlinProject();
      let finish: (() => void) | undefined;
      try {
        const { readKotlinDraftDefinition, readKotlinDraftReferences } = await import("@ide/tauri-adapters");
        const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } };
        const defer = <Result,>(result: Result) => new Promise<Result>(resolve => {
          finish = () => resolve(result);
        });
        if (kind === "definition") {
          vi.mocked(readKotlinDraftDefinition).mockImplementationOnce(({ requestId }, { version }) => defer({
            kind, requestId, path, version, location: { path, range, version },
          }));
        } else {
          vi.mocked(readKotlinDraftReferences).mockImplementationOnce(({ requestId }, { version }) => defer({
            kind, requestId, path, version, total: 1, truncated: false, complete: false as const,
            references: [{ path, range }], savedFiles: {}, draftVersions: { [path]: version },
          }));
        }
        const provider = kind === "definition" ? readKotlinDraftDefinition : readKotlinDraftReferences;
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        const editor = testHarness.editorViewModel;
        await act(async () => {
          await editor.openFile(build);
          await editor.openFile(script);
          editor.updateContent(script, scriptDraft);
          await editor.openFile(path);
          editor.updateContent(path, draft);
        });
        const run = () => testHarness.kotlinNavigation[kind](path, { line: 2, column: 15 });
        let pending: Promise<void>;
        act(() => { pending = run(); });
        await waitFor(() => expect(provider).toHaveBeenCalledOnce());
        const [request, capture, signal] = vi.mocked(provider).mock.calls[0];
        expect(request).toMatchObject({ path, text: saved });
        expect(capture).toMatchObject({ text: draft, companions: [] });
        expect(signal?.aborted).toBe(false);
        act(() => editor.updateContent(script, scriptUpdated));
        expect(signal?.aborted).toBe(false);
        await act(async () => { finish?.(); await pending; });
        if (kind === "references") {
          fireEvent.click(screen.getByRole("button", { name: `${path}:1:5` }));
        }
        await waitFor(() => expect(screen.getByTestId("Editor").dataset.revealColumn).toBe("5"));
        expect(screen.getByTestId("Editor").dataset.content).toBe(draft);

        act(() => editor.updateContent(build, buildSaved + "\n// updated build"));
        await act(run);
        expect(provider).toHaveBeenCalledOnce();
        expect(screen.getAllByText(/Save or discard the modified Maven or Gradle build files/).length).toBeGreaterThan(0);
        act(() => testHarness.activateEditorTab(script));
        expect(screen.getByTestId("Editor").dataset.content).toBe(scriptUpdated);
        expect(testHarness.savedEditorContents[script].content).toBe(scriptSaved);
      } finally {
        finish?.();
        restoreSettings();
      }
    },
  );

  it.each(["saved", "draft"] as const)(
    "offers standalone Kotlin F12 only when the runtime supports the %s buffer", async authority => {
      testHarness.useRealEditor = true;
      const path = "Calls.kts";
      const saved = "fun choose() = 7\nval answer = choose()";
      const draft = "\n" + saved;
      const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } };
      testHarness.savedEditorContents = { [path]: { filePath: path, content: saved, language: "kotlin" } };
      testHarness.externalJavaCapabilities.methods = [{
        name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
        features: authority === "saved" ? { standaloneSavedDefinition: true } : { standaloneDraftDefinition: true },
      }];
      const restoreSettings = configureKotlinProject();
      try {
        const { readKotlinDefinition, readKotlinDraftDefinition } = await import("@ide/tauri-adapters");
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        const editor = testHarness.editorViewModel;
        await act(async () => { await editor.openFile(path); });
        act(() => editor.updateCursorPosition(path, { line: 2, column: 15 }));
        const offer = () => testHarness.latestCommandPaletteCommands.find((item: { id: string }) => item.id === "kotlin.definition");
        const definition = () => testHarness.kotlinNavigation.definition;
        if (authority === "draft") {
          expect(definition()).toBeUndefined();
          expect(offer()).toBeUndefined();
          act(() => editor.updateContent(path, draft));
        }
        act(() => editor.updateCursorPosition(path, { line: authority === "saved" ? 2 : 3, column: 15 }));
        expect(definition()).toBeTypeOf("function");
        const action = offer();
        expect(action).toBeDefined();
        if (authority === "saved") {
          vi.mocked(readKotlinDefinition).mockImplementationOnce(async ({ requestId }) => ({
            requestId, path, location: { path, range },
          }));
        } else {
          vi.mocked(readKotlinDraftDefinition).mockImplementationOnce(async ({ requestId }, { version }) => ({
            kind: "definition", requestId, version, path, location: { path, range, version },
          }));
        }
        await act(() => action.run());
        expect(screen.getByTestId("Editor").dataset.revealColumn).toBe("5");

        act(() => editor.updateContent(path, authority === "saved" ? draft : saved));
        expect(definition()).toBeUndefined();
        expect(offer()).toBeUndefined();
        await act(() => action.run());
        expect(readKotlinDefinition).toHaveBeenCalledTimes(authority === "saved" ? 1 : 0);
        expect(readKotlinDraftDefinition).toHaveBeenCalledTimes(authority === "draft" ? 1 : 0);
      } finally {
        restoreSettings();
      }
    },
  );

  it("requests standalone Kotlin hints from the active saved or draft authority", async () => {
    testHarness.useRealEditor = true;
    const path = "Hints.kts";
    const saved = "fun render(value: Int) = value\nval actual = render(7)";
    const draft = saved.replace("render(7)", "render(42)");
    const parameterHintLines = { startLine: 1, endLine: 1 };
    const parameterHints = [{ name: "value", position: { line: 1, character: 20 } }];
    const inferredTypeHints = [{ type: "Int", position: { line: 1, character: 10 } }];
    testHarness.savedEditorContents = { [path]: { filePath: path, content: saved, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [
      { name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
        features: { cooperativeCancellation: true, standaloneSavedParameterHints: true, standaloneDraftParameterHints: true } },
      { name: "intelligence.cancel", requiresProject: false, writesWorkspace: false, features: { requestIdCancellation: true } },
    ];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinScriptParameterHints, readKotlinStructure } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinScriptParameterHints).mockImplementation(async (request, lines, draft) => ({
        path, requestId: request.requestId, symbols: [], truncated: false, version: draft?.version,
        parameterHintLines: lines, parameterHints, inferredTypeHints,
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      const query = (text: string, version: number) => (
        testHarness.kotlinDraftAssist as import("@ide/ui").KotlinDraftAssist
      )({ kind: "documentSymbols", path, text, version, parameterHintLines }, new AbortController().signal);
      await act(async () => { await expect(query(saved, 5)).resolves.toMatchObject({ version: 5, parameterHints, inferredTypeHints }); });
      expect(readKotlinScriptParameterHints).toHaveBeenLastCalledWith(
        expect.objectContaining({ path, text: saved }), parameterHintLines, undefined, expect.any(AbortSignal),
      );
      act(() => editor.updateContent(path, draft));
      await act(async () => { await expect(query(draft, 6)).resolves.toMatchObject({ version: 6, parameterHints, inferredTypeHints }); });
      expect(readKotlinScriptParameterHints).toHaveBeenLastCalledWith(
        expect.objectContaining({ path, text: saved }), parameterHintLines, { text: draft, version: 6 }, expect.any(AbortSignal),
      );
      expect(readKotlinStructure).not.toHaveBeenCalled();
    } finally {
      restoreSettings();
    }
  });

  it.each(["saved project", "script draft", "edited before discovery", "left Structure", "unsupported"] as const)(
    "queues Go to Kotlin Symbol in File during capability discovery (%s)", async scenario => {
      testHarness.useRealEditor = true;
      const script = scenario === "script draft";
      const path = script ? "Symbols.kts" : "src/main/kotlin/Symbols.kt";
      const saved = "fun choose() = 7";
      const text = script ? "\n" + saved : saved;
      testHarness.savedEditorContents = { [path]: { filePath: path, content: saved, language: "kotlin" } };
      testHarness.externalJavaCapabilities.methods = scenario === "unsupported" ? [] : [{
        name: script ? "kotlin.script.query" : "kotlin.symbols", requiresProject: true, writesWorkspace: false,
        features: script ? { standaloneDraftOutline: true }
          : { compilerBacked: true, exactUtf16Range: true, documentFilter: true, semanticLease: true },
      }];
      let finishDiscovery!: () => void;
      const discovery = new Promise<typeof testHarness.externalJavaCapabilities>(resolve => {
        finishDiscovery = () => resolve(testHarness.externalJavaCapabilities);
      });
      const restoreSettings = configureKotlinProject();
      const { readKotlinStructure, readKotlinScriptDraftOutline } = await import("@ide/tauri-adapters");
      try {
        testHarness.refactorKitAdapter.getCapabilities.mockReturnValueOnce(discovery);
        const reply = (requestId: string, line: number) => ({
          requestId, path, truncated: false, symbols: [{ name: "choose", kind: "function" as const,
            range: { start: { line, character: 4 }, end: { line, character: 10 } } }],
        });
        vi.mocked(readKotlinStructure).mockReset().mockImplementation(async ({ requestId }) => reply(requestId, 0));
        vi.mocked(readKotlinScriptDraftOutline).mockReset().mockImplementation(async ({ requestId }, { version }) => ({
          ...reply(requestId, 1), version,
        }));
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        const editor = testHarness.editorViewModel;
        await act(async () => { await editor.openFile(path); });
        if (script) act(() => { editor.updateContent(path, text); });
        const offer = () => testHarness.latestCommandPaletteCommands
          .find((item: { id: string }) => item.id === "kotlin.document-symbols");
        expect(offer()).toBeDefined();
        let pending!: Promise<void>;
        act(() => { pending = offer().run(); });
        expect(screen.getByText("Waiting for RefactorKit capability discovery…")).toBeTruthy();
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Read Kotlin declarations" }).disabled).toBe(true);
        expect(readKotlinStructure).not.toHaveBeenCalled();
        expect(readKotlinScriptDraftOutline).not.toHaveBeenCalled();
        if (scenario === "edited before discovery") act(() => {
          editor.updateContent(path, saved + "\n");
          editor.updateContent(path, saved);
        });
        if (scenario === "left Structure") fireEvent.click(screen.getByRole("tab", { name: "Files" }));
        await act(async () => { finishDiscovery(); await discovery; });
        await act(async () => { await pending; });
        expect(readKotlinStructure).toHaveBeenCalledTimes(scenario === "saved project" ? 1 : 0);
        expect(readKotlinScriptDraftOutline).toHaveBeenCalledTimes(script ? 1 : 0);
        expect(screen.queryByText("Waiting for RefactorKit capability discovery…")).toBeNull();
        if (scenario === "unsupported") {
          expect(offer()).toBeUndefined();
          expect(screen.getByRole("alert").textContent).toBe("RefactorKit does not support declaration search for this Kotlin buffer.");
        } else if (scenario === "saved project" || scenario === "script draft") {
          const filter = screen.getByRole("searchbox", { name: "Filter Kotlin declarations" });
          expect(document.activeElement).toBe(filter);
          fireEvent.change(filter, { target: { value: "cho" } });
          fireEvent.keyDown(filter, { key: "Enter" });
          await waitFor(() => expect(screen.getByTestId("Editor").dataset).toMatchObject({
            revealLine: script ? "2" : "1", revealColumn: "5", content: text,
          }));
        } else {
          expect(screen.queryByRole("button", { name: "Open function choose" })).toBeNull();
        }
        expect(testHarness.savedEditorContents[path].content).toBe(saved);
      } finally {
        finishDiscovery();
        vi.mocked(readKotlinStructure).mockReset();
        vi.mocked(readKotlinScriptDraftOutline).mockReset();
        restoreSettings();
      }
    },
  );

  it.each(["saved", "draft"] as const)(
    "offers standalone Kotlin symbol search only for the supported %s buffer", async authority => {
      testHarness.useRealEditor = true;
      const path = "Symbols.kts";
      const saved = "fun choose() = 7";
      const draft = "\n" + saved;
      testHarness.savedEditorContents = { [path]: { filePath: path, content: saved, language: "kotlin" } };
      testHarness.externalJavaCapabilities.methods = [{
        name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
        features: authority === "saved" ? { standaloneSavedOutline: true } : { standaloneDraftOutline: true },
      }];
      const restoreSettings = configureKotlinProject();
      try {
        const { readKotlinStructure, readKotlinScriptDraftOutline } = await import("@ide/tauri-adapters");
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        const editor = testHarness.editorViewModel;
        await act(async () => { await editor.openFile(path); });
        const offer = () => testHarness.latestCommandPaletteCommands.find((item: { id: string }) => item.id === "kotlin.document-symbols");
        if (authority === "draft") {
          expect(offer()).toBeUndefined();
          fireEvent.click(screen.getByRole("tab", { name: "Structure" }));
          expect(screen.getByText("This runtime provides Kotlin script declarations for drafts only.")).toBeTruthy();
          expect((screen.getByRole("button", { name: "Read Kotlin declarations" }) as HTMLButtonElement).disabled).toBe(true);
          act(() => editor.updateContent(path, draft));
        }
        const action = offer();
        expect(action).toBeDefined();
        const reply = (requestId: string, line: number) => ({
          requestId, path, truncated: false, symbols: [{
            name: "choose", kind: "function" as const,
            range: { start: { line, character: 4 }, end: { line, character: 10 } },
          }],
        });
        if (authority === "saved") {
          vi.mocked(readKotlinStructure).mockImplementationOnce(async ({ requestId }) => reply(requestId, 0));
        } else {
          vi.mocked(readKotlinScriptDraftOutline).mockImplementationOnce(async ({ requestId }, { version }) => ({
            ...reply(requestId, 1), version,
          }));
        }
        await act(() => action.run());
        expect(await screen.findByRole("button", { name: "Open function choose" })).toBeDefined();
        expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "Filter Kotlin declarations" }));

        fireEvent.click(screen.getByRole("tab", { name: "Files" }));
        act(() => editor.updateContent(path, authority === "saved" ? draft : saved));
        expect(offer()).toBeUndefined();
        await act(() => action.run());
        expect(testHarness.latestPanelLayoutProps.activeActivity).toBe("explorer");
        expect(readKotlinStructure).toHaveBeenCalledTimes(authority === "saved" ? 1 : 0);
        expect(readKotlinScriptDraftOutline).toHaveBeenCalledTimes(authority === "draft" ? 1 : 0);
      } finally {
        restoreSettings();
      }
    },
  );

  it.each(["project", "script"] as const)("retires the %s outline when its RefactorKit analysis changes", async kind => {
    testHarness.useRealEditor = true;
    const script = kind === "script";
    const path = script ? "Symbols.kts" : "src/main/kotlin/Symbols.kt";
    const saved = { filePath: path, content: "fun choose() = 7", language: "kotlin" };
    const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } };
    testHarness.savedEditorContents = { [path]: saved };
    testHarness.externalJavaCapabilities.methods = script ? [
      { name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
        features: { standaloneSavedOutline: true, standaloneSavedTypeOutline: true, cooperativeCancellation: true } },
      { name: "intelligence.cancel", requiresProject: false, writesWorkspace: false, features: { requestIdCancellation: true } },
    ] : [
      { name: "kotlin.symbols", requiresProject: true, writesWorkspace: false,
        features: { compilerBacked: true, compilerSourceOutline: true, exactUtf16Range: true, documentFilter: true, semanticLease: true } },
    ];
    const original = structuredClone(testHarness.externalJavaCapabilities);
    const runtime = structuredClone(testHarness.refactorKitStatus);
    const restoreSettings = configureKotlinProject();
    let finish!: () => void;
    try {
      const { readKotlinStructure } = await import("@ide/tauri-adapters");
      const outline = (requestId: string): import("@ide/contracts").KotlinStructureResult => ({
        path, requestId, truncated: false, symbols: [{ name: "choose", kind: "function", range }],
      });
      vi.mocked(readKotlinStructure).mockReset()
        .mockImplementationOnce(async ({ requestId }) => script
          ? await new Promise(resolve => { finish = () => resolve(outline(requestId)); })
          : outline(requestId))
        .mockImplementationOnce(async ({ requestId }) => outline(requestId));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
      fireEvent.click(screen.getByRole("tab", { name: "Java" }));
      await screen.findByTestId("RefactorKitDiscovery");
      const refresh = async (value: typeof original, status = runtime) => {
        testHarness.refactorKitAdapter.getCapabilities.mockResolvedValueOnce(value);
        testHarness.refactorKitAdapter.getStatus.mockResolvedValueOnce(status);
        await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh RefactorKit" })));
      };
      const search = () => testHarness.latestCommandPaletteCommands
        .find((command: { id: string }) => command.id === "kotlin.document-symbols").run();
      await act(search);
      await waitFor(() => expect(readKotlinStructure).toHaveBeenCalledOnce());
      const signal = vi.mocked(readKotlinStructure).mock.calls[0][1];
      const input = screen.getByRole("searchbox", { name: "Filter Kotlin declarations" });
      const resultName = "Open function choose";
      fireEvent.change(input, { target: { value: "CHO" } });
      await refresh(structuredClone(original));
      if (script) {
        expect(signal?.aborted).toBe(false);
        expect(screen.getByText("Reading Kotlin declarations…")).toBeDefined();
        const changed = structuredClone(original);
        changed.methods[0].features.standaloneSavedTypeOutline = false;
        await refresh(changed);
        expect(signal?.aborted).toBe(true);
      } else {
        const result = await screen.findByRole("button", { name: resultName });
        const readSaved = vi.fn(() => new Promise<typeof saved>(resolve => { finish = () => resolve(saved); }));
        testHarness.savedEditorContents[path] = readSaved;
        fireEvent.click(result);
        await waitFor(() => expect(readSaved).toHaveBeenCalledOnce());
        await refresh(original, { ...runtime, version: "2.0.0" });
      }
      expect(screen.queryByRole("button", { name: resultName })).toBeNull();
      expect(screen.queryByText("Reading Kotlin declarations…")).toBeNull();
      expect((screen.getByRole("searchbox", { name: "Filter Kotlin declarations" }) as HTMLInputElement).value).toBe("CHO");
      await refresh(original);
      testHarness.savedEditorContents[path] = saved;
      await act(async () => finish());
      expect(screen.queryByRole("button", { name: resultName })).toBeNull();
      expect(screen.getByTestId("Editor").dataset.revealLine).not.toBe("1");
      await act(search);
      fireEvent.click(await screen.findByRole("button", { name: resultName }));
      await waitFor(() => expect(screen.getByTestId("Editor").dataset).toMatchObject({ revealLine: "1", revealColumn: "5" }));
    } finally {
      finish?.();
      restoreSettings();
    }
  });

  it.each([false, true])("opens a Kotlin expression's resolved type (draft=%s)", async (draft) => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Caller.kt";
    const target = "src/main/kotlin/Answer.kt";
    const saved = "fun use() = /* 😀 */ create()";
    const declaration = "class /* 😀 */ Answer";
    const character = declaration.indexOf("Answer");
    const location = { path: target, savedText: declaration, range: {
      start: { line: 0, character }, end: { line: 0, character: character + "Answer".length },
    } };
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: saved, language: "kotlin" },
      [target]: { filePath: target, content: declaration, language: "kotlin" },
    };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { [draft ? "kotlinDraftExpressionTypeDefinition" : "kotlinSavedExpressionTypeDefinition"]: true },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDefinition, readKotlinDraftDefinition, readKotlinTypeDefinition, readKotlinDraftTypeDefinition } =
        await import("@ide/tauri-adapters");
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      const column = saved.indexOf("create") + 1;
      const offer = () => testHarness.latestCommandPaletteCommands.find((item: { id: string }) =>
        item.id === "kotlin.type-definition");
      act(() => editor.updateCursorPosition(path, { line: 1, column }));
      if (draft) {
        expect(testHarness.kotlinNavigation.typeDefinition).toBeUndefined();
        expect(offer()).toBeUndefined();
        act(() => editor.updateContent(path, "\n" + saved));
        vi.mocked(readKotlinDraftTypeDefinition).mockImplementationOnce(async ({ requestId }, { version }) => ({
          kind: "typeDefinition", requestId, path, version, location,
        }));
        act(() => editor.updateCursorPosition(path, { line: 2, column }));
        expect(offer()?.label).toBe("Go to Type Definition");
        await act(() => offer().run());
        expect(readKotlinDraftTypeDefinition).toHaveBeenCalledWith(
          expect.objectContaining({ text: saved, path }),
          expect.objectContaining({ text: "\n" + saved, position: { line: 1, character: column - 1 } }), undefined);
        expect(editor.tabs.find((tab: { filePath: string }) => tab.filePath === path)?.isDirty).toBe(true);
      } else {
        vi.mocked(readKotlinTypeDefinition).mockImplementationOnce(async ({ requestId }) => ({ requestId, path, location }));
        expect(offer()?.label).toBe("Go to Type Definition");
        await act(() => testHarness.kotlinNavigation.typeDefinition(path, { line: 1, column }));
        expect(readKotlinTypeDefinition).toHaveBeenCalledWith(
          expect.objectContaining({ text: saved, path }), { line: 0, character: column - 1 }, undefined);
      }
      expect(readKotlinDefinition).not.toHaveBeenCalled();
      expect(readKotlinDraftDefinition).not.toHaveBeenCalled();
      expect(screen.getByTestId("Editor").dataset).toMatchObject({
        filePath: target, content: declaration, revealLine: "1", revealColumn: String(character + 1),
      });
    } finally {
      restoreSettings();
    }
  });

  it.each([
    { javaDraft: false, supported: true },
    { javaDraft: true, supported: true },
    { javaDraft: true, supported: false },
  ])("enforces the type definition capability for an unchanged Kotlin caller ($javaDraft, $supported)", async ({ javaDraft, supported }) => {
    testHarness.useRealEditor = true;
    const path = "app/src/main/kotlin/Caller.kt";
    const target = javaDraft ? "app/src/main/java/Answer.java" : "lib/src/main/kotlin/Answer.kt";
    const caller = "fun use() = /* 😀 */ create()";
    const saved = javaDraft ? "public class /* 😀 */ Answer {}" : "class /* 😀 */ Answer";
    const draft = "\n\n" + saved;
    const character = saved.indexOf("Answer");
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: caller, language: "kotlin" },
      [target]: { filePath: target, content: saved, language: javaDraft ? "java" : "kotlin" },
    };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { kotlinDraftExpressionTypeDefinition: true, [javaDraft
        ? "kotlinDraftLocalJavaOverlayExpressionTypeDefinition" : "kotlinDraftUpstreamExpressionTypeDefinition"]: supported },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinTypeDefinition, readKotlinDraftTypeDefinition } = await import("@ide/tauri-adapters");
      if (supported) vi.mocked(readKotlinDraftTypeDefinition).mockImplementationOnce(async ({ requestId }, { version, companions }) => ({
        kind: "typeDefinition", requestId, path, version,
        location: { path: target, version: companions[0].version, range: {
          start: { line: 2, character }, end: { line: 2, character: character + "Answer".length },
        } },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(target); await editor.openFile(path); });
      act(() => editor.updateContent(target, draft));
      const column = caller.indexOf("create") + 1;
      await act(() => testHarness.kotlinNavigation.typeDefinition(path, { line: 1, column }));
      expect(readKotlinTypeDefinition).not.toHaveBeenCalled();
      if (!supported) {
        expect(readKotlinDraftTypeDefinition).not.toHaveBeenCalled();
        expect(screen.getByText(/RefactorKit does not support Go to Type Definition for Kotlin with unsaved Java files/)).toBeTruthy();
        expect(screen.getByTestId("Editor").dataset.filePath).toBe(path);
        return;
      }
      expect(readKotlinDraftTypeDefinition).toHaveBeenCalledWith(
        expect.objectContaining({ text: caller, path }),
        expect.objectContaining({ text: caller, companions: [expect.objectContaining({ path: target, text: draft })] }),
        undefined,
      );
      expect(screen.getByTestId("Editor").dataset).toMatchObject({
        filePath: target, content: draft, revealLine: "3", revealColumn: String(character + 1),
      });
      expect(editor.tabs.find((tab: { filePath: string }) => tab.filePath === target)?.isDirty).toBe(true);
    } finally {
      restoreSettings();
    }
  });

  it("offers Go to Kotlin Symbol in File for a project draft with only the draft outline capability", async () => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Symbols.kt";
    const saved = "fun choose() = 7";
    const text = "\n" + saved;
    testHarness.savedEditorContents = { [path]: { filePath: path, content: saved, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { kotlinDraftSameSourceSetOutline: true, semanticLease: true, snapshotBound: true, mixedJvmJavaContext: true },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDraftOutline, readKotlinStructure } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinDraftOutline).mockImplementationOnce(async ({ requestId }, { version }) => ({
        path, requestId, version, truncated: false, symbols: [{ name: "choose", kind: "function",
          range: { start: { line: 1, character: 4 }, end: { line: 1, character: 10 } } }],
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      const offer = () => testHarness.latestCommandPaletteCommands
        .find((command: { id: string }) => command.id === "kotlin.document-symbols");
      expect(offer()).toBeUndefined();
      act(() => editor.updateContent(path, text));
      expect(offer()).toBeDefined();
      await act(() => offer().run());
      const result = await screen.findByRole("button", { name: "Open function choose" });
      expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "Filter Kotlin declarations" }));
      fireEvent.click(result);
      await waitFor(() => expect(screen.getByTestId("Editor").dataset).toMatchObject({ revealLine: "2", revealColumn: "5", content: text }));
      expect(readKotlinStructure).not.toHaveBeenCalled();
      expect(testHarness.savedEditorContents[path].content).toBe(saved);
    } finally {
      restoreSettings();
    }
  });

  it.each(["Calls.kt", "Calls.kts"])("retires a Kotlin definition notice after editing %s", async path => {
    testHarness.useRealEditor = true;
    const saved = "fun choose() = 7\nval answer = choose()";
    const draft = "\n" + saved;
    testHarness.savedEditorContents = { [path]: { filePath: path, content: saved, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [{
      name: "kotlin.script.query", requiresProject: true, writesWorkspace: false,
      features: { standaloneSavedDefinition: true },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDefinition } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinDefinition).mockImplementationOnce(async ({ requestId }) => ({ requestId, path, location: null }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      const run = () => testHarness.kotlinNavigation.definition(path, { line: 2, column: 15 });
      const notice = () => screen.queryByRole("status", { name: "Kotlin Go to Definition" });
      await act(run);
      expect(notice()?.textContent).toBe("No Kotlin declaration found at the saved cursor.");

      act(() => editor.updateContent(path, draft));
      expect(notice()).toBeNull();
      expect(screen.getByTestId("Editor").dataset.content).toBe(draft);
      act(() => editor.updateContent(path, saved));
      expect(notice()).toBeNull();
      vi.mocked(readKotlinDefinition).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, location: { path, range: { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } } },
      }));
      await act(run);
      expect(readKotlinDefinition).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("Editor").dataset.revealColumn).toBe("5");
      expect(notice()).toBeNull();
      expect(testHarness.savedEditorContents[path].content).toBe(saved);
    } finally {
      restoreSettings();
    }
  });

  it.each([false, true])("opens an attached type from a Kotlin expression (draft=%s)", async (draft) => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Calls.kt";
    const text = "val answer = factory()";
    testHarness.savedEditorContents = { [path]: { filePath: path, content: text, language: "kotlin" } };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { kotlinExpressionTypeDependencySources: true,
        kotlinSavedExpressionTypeDefinition: true, kotlinDraftExpressionTypeDefinition: true },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinTypeDefinition, readKotlinDraftTypeDefinition, readKotlinDefinition } = await import("@ide/tauri-adapters");
      const attachment = librarySource("Answer");
      if (draft) {
        vi.mocked(readKotlinDraftTypeDefinition).mockImplementationOnce(async ({ requestId }, { version }) => ({
          requestId, path, kind: "typeDefinition", version, dependencySource: attachment,
        }));
      } else {
        vi.mocked(readKotlinTypeDefinition).mockImplementationOnce(async ({ requestId }) => ({
          requestId, path, location: null, dependencySource: attachment,
        }));
      }
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      if (draft) act(() => editor.updateContent(path, `\n${text}`));
      await act(() => testHarness.kotlinNavigation.typeDefinition(path, { line: draft ? 2 : 1, column: 14 }));
      expect(screen.getByTestId("Editor").dataset).toMatchObject({
        filePath: attachment.uri, content: attachment.content,
      });
      expect(readKotlinDefinition).not.toHaveBeenCalled();
      expect(editor.tabs.find((tab: { filePath: string }) => tab.filePath === path)?.isDirty).toBe(draft);
    } finally {
      restoreSettings();
    }
  });

  it("keeps a selected library tab when a pending Kotlin definition finishes", async () => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Calls.kt";
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: "val answer = choose()", language: "kotlin" },
    };
    testHarness.externalJavaCapabilities.methods = [
      { name: "intelligence.cancel", requiresProject: false, writesWorkspace: false, features: { requestIdCancellation: true } },
    ];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDefinition } = await import("@ide/tauri-adapters");
      const definition = vi.mocked(readKotlinDefinition);
      const first = librarySource("First");
      definition.mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, location: null, dependencySource: first,
      }));
      let finish!: () => void;
      definition.mockImplementationOnce(({ requestId }) => new Promise(resolve => {
        finish = () => resolve({ requestId, path, location: null, dependencySource: librarySource("Late") });
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      await act(async () => { await testHarness.editorViewModel.openFile(path); });
      const run = () => testHarness.kotlinNavigation.definition(path, { line: 1, column: 15 });
      const activePath = () => screen.getByTestId("Editor").getAttribute("data-file-path");
      await act(run);
      expect(activePath()).toBe(first.uri);
      act(() => testHarness.activateEditorTab(path));
      expect(activePath()).toBe(path);

      let pending: Promise<void>;
      act(() => { pending = run(); });
      await waitFor(() => expect(definition).toHaveBeenCalledTimes(2));
      const signal = definition.mock.calls[1][2];
      expect(signal?.aborted).toBe(false);
      act(() => testHarness.activateEditorTab(first.uri));
      await act(async () => { finish(); await pending; });
      expect(activePath()).toBe(first.uri);
      expect(signal?.aborted).toBe(true);
      act(() => testHarness.activateEditorTab(path));
      expect(screen.queryByText("Resolving Kotlin definition…")).toBeNull();
    } finally {
      restoreSettings();
    }
  });

  it.each(["definition", "references"] as const)(
    "discards a Kotlin %s reply after a Java companion edit and text restore",
    async (kind) => {
      testHarness.useRealEditor = true;
      const path = "src/test/kotlin/Calls.kt";
      const java = "src/test/java/Input.java";
      const text = "val answer = choose(Input.value())";
      const javaSaved = "class Input { static int value() { return 7; } }";
      const javaDraft = 'class Input { static String value() { return "seven"; } }';
      testHarness.savedEditorContents = {
        [path]: { filePath: path, content: text, language: "kotlin" },
        [java]: { filePath: java, content: javaSaved, language: "java" },
      };
      testHarness.externalJavaCapabilities.methods = [
        { name: "intelligence.query", requiresProject: true, writesWorkspace: false, features: {
          kotlinDraftLocalJavaOverlayDefinition: true, kotlinDraftLocalJavaOverlayReferences: true,
        } },
        { name: "intelligence.cancel", requiresProject: false, writesWorkspace: false, features: { requestIdCancellation: true } },
      ];
      const restoreSettings = configureKotlinProject();
      try {
        const { readKotlinDefinition, readKotlinDraftDefinition, readKotlinDraftReferences } = await import("@ide/tauri-adapters");
        const range = { start: { line: 0, character: 13 }, end: { line: 0, character: 19 } };
        let finish!: () => void;
        const delay = <Result,>(result: Result) => new Promise<Result>(resolve => {
          finish = () => resolve(result);
        });
        if (kind === "definition") {
          vi.mocked(readKotlinDraftDefinition).mockImplementation(({ requestId }, { version }) => delay({
            kind, requestId, path, version, location: { path, range, version },
          }));
        } else {
          vi.mocked(readKotlinDraftReferences).mockImplementation(({ requestId }, { version }) => delay({
            kind, requestId, path, version, complete: false as const, total: 1, truncated: false,
            sourceSetKind: "test" as const, references: [{ path, range }], savedFiles: {}, draftVersions: { [path]: version },
          }));
        }
        const request = vi.mocked(kind === "definition" ? readKotlinDraftDefinition : readKotlinDraftReferences);
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        const editor = testHarness.editorViewModel;
        const library = librarySource("First");
        if (kind === "references") {
          vi.mocked(readKotlinDefinition).mockImplementationOnce(async ({ requestId }) => ({
            requestId, path, location: null, dependencySource: library,
          }));
          await act(async () => { await editor.openFile(path); });
          await act(() => testHarness.kotlinNavigation.definition(path, { line: 1, column: 15 }));
          expect(screen.getByTestId("Editor").getAttribute("data-file-path")).toBe(library.uri);
          act(() => testHarness.activateEditorTab(path));
        }
        await act(async () => {
          await editor.openFile(java);
          editor.updateContent(java, javaDraft);
          await editor.openFile(path);
        });
        expect(editor.tabs.find((tab: { filePath: string }) => tab.filePath === path)?.isDirty).toBe(false);
        const run = () => testHarness.kotlinNavigation[kind](path, { line: 1, column: 15 });
        let pending: Promise<void>;
        act(() => { pending = run(); });
        await waitFor(() => expect(request).toHaveBeenCalledOnce());
        const [base, draft, signal] = request.mock.calls[0];
        expect(base).toMatchObject({ path, text, sdkHome: "/jdk" });
        expect(draft).toMatchObject({
          text, position: { line: 0, character: 14 },
          companions: [{ path: java, text: javaDraft, version: expect.any(Number) }],
        });
        expect(signal?.aborted).toBe(false);
        act(() => {
          editor.updateContent(java, javaSaved);
          editor.updateContent(java, javaDraft);
        });
        expect(signal?.aborted).toBe(true);
        await act(async () => { finish(); await pending; });
        expect(screen.getByTestId("Editor").getAttribute("data-reveal-request-id")).toBe("");
        expect(screen.queryByRole("button", { name: `${path}:1:14` })).toBeNull();

        act(() => { pending = run(); });
        await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
        expect(request.mock.calls[1][1].companions?.[0].version).toBeGreaterThan(draft.companions![0].version);
        await act(async () => { finish(); await pending; });
        if (kind === "definition") {
          expect(screen.getByTestId("Editor").getAttribute("data-reveal-column")).toBe("14");
          const reveal = screen.getByTestId("Editor").getAttribute("data-reveal-request-id");
          act(() => { pending = run(); });
          await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
          testHarness.savedEditorContents[java].content = javaSaved + "\n// external change";
          await act(async () => { finish(); await pending; });
          expect(screen.getByText(/A saved file used by this Kotlin draft changed/)).toBeDefined();
          expect(screen.getByTestId("Editor").getAttribute("data-reveal-request-id")).toBe(reveal);
        } else {
          expect(screen.getByText(/Uses Java drafts to resolve Kotlin usages in this test source set/)).toBeTruthy();
          act(() => testHarness.activateEditorTab(library.uri));
          expect(screen.getByTestId("Editor").getAttribute("data-file-path")).toBe(library.uri);
          fireEvent.click(screen.getByRole("button", { name: `${path}:1:14` }));
          await waitFor(() => {
            expect(screen.getByTestId("Editor").getAttribute("data-file-path")).toBe(path);
            expect(screen.getByTestId("Editor").getAttribute("data-reveal-column")).toBe("14");
          });
          act(() => testHarness.activateEditorTab(library.uri));
          testHarness.savedEditorContents[java].content = javaSaved + "\n// external change";
          fireEvent.click(screen.getByRole("button", { name: `${path}:1:14` }));
          expect(await screen.findByText(/A saved file used by this Kotlin draft changed/)).toBeDefined();
          expect(screen.queryByRole("button", { name: `${path}:1:14` })).toBeNull();
          expect(screen.getByTestId("Editor").getAttribute("data-file-path")).toBe(library.uri);
        }
        act(() => testHarness.activateEditorTab(java));
        expect(screen.getByTestId("Editor").dataset.content).toBe(javaDraft);
      } finally {
        restoreSettings();
      }
    },
  );

  it("keeps the Kotlin caller active when its draft changes during F12 target loading", async () => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Calls.kt";
    const target = "src/main/kotlin/Answers.kt";
    const saved = "val answer = Answers().choose(7)";
    const draft = "val answer = Answers().choose(8)";
    const declaration = "class Answers { fun choose(number: Int) = number }";
    const character = declaration.indexOf("choose");
    const location = { path: target, savedText: declaration, range: {
      start: { line: 0, character }, end: { line: 0, character: character + "choose".length },
    } };
    const destination = { filePath: target, content: declaration, language: "kotlin" };
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: saved, language: "kotlin" },
      [target]: destination,
    };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { kotlinDraftSameSourceSetDefinition: true, kotlinDraftSameSourceSetSavedDefinition: true,
        kotlinDraftSameSourceSetMemberDefinition: true },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDraftDefinition } = await import("@ide/tauri-adapters");
      const reply: typeof readKotlinDraftDefinition = async ({ requestId }, { version }) => ({
        kind: "definition", requestId, path, version, location,
      });
      vi.mocked(readKotlinDraftDefinition).mockImplementationOnce(reply).mockImplementationOnce(reply);
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      act(() => editor.updateContent(path, draft));
      testHarness.editorAdapter.loadContent.mockImplementationOnce(async () => {
        editor.updateContent(path, "// changed\n" + draft);
        return destination;
      });
      await act(() => testHarness.kotlinNavigation.definition(path, { line: 1, column: draft.indexOf("choose") + 1 }));
      expect(readKotlinDraftDefinition).toHaveBeenCalledOnce();
      expect(testHarness.editorAdapter.loadContent).toHaveBeenLastCalledWith(target);
      expect(editor.tabs.map((tab: { filePath: string }) => tab.filePath)).toEqual([path]);
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: path, content: "// changed\n" + draft });

      await act(() => testHarness.kotlinNavigation.definition(path, { line: 2, column: draft.indexOf("choose") + 1 }));
      expect(readKotlinDraftDefinition).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("Editor").dataset).toMatchObject({
        filePath: target, content: declaration, revealColumn: String(character + 1),
      });
    } finally {
      restoreSettings();
    }
  });

  it.each([
    ["kotlinDraftSameSourceSetCompanionFunctionDefinition", "src/main/kotlin/Calls.kt", "src/main/kotlin/Answers.kt",
      "val answer = Answers.choose()", "class Answers { companion object { fun choose() = 7 } }", "choose"],
    ["kotlinDraftSameSourceSetJvmStaticCompanionFunctionDefinition", "src/main/kotlin/Calls.kt", "src/main/kotlin/Answers.kt",
      "val answer = Answers.choose()", "class Answers { companion object { @JvmStatic fun choose() = 7 } }", "choose"],
    ["kotlinTestDraftSameSourceSetCompanionFunctionDefinition", "src/test/kotlin/Calls.kt", "src/test/kotlin/Answers.kt",
      "val answer = Answers.choose()", "class Answers { companion object { fun choose() = 7 } }", "choose"],
    ["kotlinDraftUpstreamKotlinTypeDefinition", "app/src/main/kotlin/Calls.kt", "lib/src/main/kotlin/Answers.kt",
      "val answer = Answer()", "class Answer", "Answer"],
    ["kotlinTestMainKotlinDefinition", "src/test/kotlin/Calls.kt", "src/main/kotlin/Answers.kt",
      "val answer = choose()", "internal fun choose() = 7", "choose"],
  ] as const)("uses the advertised %s route for a Kotlin draft", async (feature, path, target, call, declaration, name) => {
    testHarness.useRealEditor = true;
    const saved = "package fixture\n";
    const text = saved + call;
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: saved, language: "kotlin" },
      [target]: { filePath: target, content: declaration, language: "kotlin" },
    };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { [feature]: true },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDefinition, readKotlinDraftDefinition } = await import("@ide/tauri-adapters");
      const character = declaration.indexOf(name);
      const range = {
        start: { line: 0, character },
        end: { line: 0, character: character + name.length },
      };
      vi.mocked(readKotlinDraftDefinition).mockImplementationOnce(async ({ requestId }, { version }) => ({
        kind: "definition", requestId, path, version, location: { path: target, range, savedText: declaration },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      act(() => editor.updateContent(path, text));
      await act(() => testHarness.kotlinNavigation.definition(path, { line: 2, column: call.indexOf(name) + 1 }));
      expect(readKotlinDefinition).not.toHaveBeenCalled();
      expect(readKotlinDraftDefinition).toHaveBeenCalledOnce();
      expect(vi.mocked(readKotlinDraftDefinition).mock.calls[0].slice(0, 2)).toMatchObject([
        { path, text: saved }, { text, companions: [] },
      ]);
      expect(screen.getByTestId("Editor").dataset).toMatchObject({
        filePath: target, content: declaration, revealLine: "1", revealColumn: String(character + 1),
      });
      expect(editor.tabs.find((tab: { filePath: string }) => tab.filePath === path)?.isDirty).toBe(true);
    } finally {
      restoreSettings();
    }
  });

  it.each([
    ["kotlinDraftSameSourceSetDefinition", "src/main/kotlin/Calls.kt", "src/main/kotlin/Choices.kt",
      "val answer = choose()", "fun choose() = 7"],
    ["kotlinDraftSameSourceSetCompanionFunctionDefinition", "src/main/kotlin/Calls.kt", "src/main/kotlin/Choices.kt",
      "val answer = Choices.choose()", "class Choices { companion object { fun choose() = 7 } }"],
    ["kotlinDraftMainDependencyDefinition", "app/src/main/kotlin/Calls.kt", "lib/src/main/kotlin/Choices.kt",
      "val answer = Choices().choose()", "class Choices { fun choose() = 7 }"],
  ] as const)("follows a moved Kotlin declaration from a clean caller with %s", async (feature, path, peer, text, savedPeer) => {
    testHarness.useRealEditor = true;
    const draftPeer = "\n\n" + savedPeer;
    const character = savedPeer.indexOf("choose");
    const range = { start: { line: 2, character }, end: { line: 2, character: character + "choose".length } };
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: text, language: "kotlin" },
      [peer]: { filePath: peer, content: savedPeer, language: "kotlin" },
    };
    testHarness.externalJavaCapabilities.methods = [{
      name: "intelligence.query", requiresProject: true, writesWorkspace: false,
      features: { [feature]: true },
    }];
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinDefinition, readKotlinDraftDefinition } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinDraftDefinition).mockImplementationOnce(async ({ requestId }, { version, companions }) => ({
        kind: "definition", requestId, path, version, location: { path: peer, range, version: companions![0].version },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => {
        await editor.openFile(peer);
        editor.updateContent(peer, draftPeer);
        await editor.openFile(path);
      });
      const run = () => testHarness.kotlinNavigation.definition(path, { line: 1, column: text.indexOf("choose") + 1 });
      testHarness.savedEditorContents[peer].content = savedPeer + "\n// external change";
      await act(run);
      expect(readKotlinDraftDefinition).not.toHaveBeenCalled();
      expect(screen.getByText(/A saved file used by this Kotlin draft changed/)).toBeDefined();
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: path, content: text });
      testHarness.savedEditorContents[peer].content = savedPeer;
      await act(run);
      expect(readKotlinDefinition).not.toHaveBeenCalled();
      expect(readKotlinDraftDefinition).toHaveBeenCalledOnce();
      expect(vi.mocked(readKotlinDraftDefinition).mock.calls[0][1]).toMatchObject({
        text, companions: [{ path: peer, text: draftPeer, version: expect.any(Number) }],
      });
      expect(screen.getByTestId("Editor").dataset).toMatchObject({
        filePath: peer, content: draftPeer, revealLine: "3", revealColumn: String(character + 1),
      });
      expect(editor.tabs.find((tab: { filePath: string }) => tab.filePath === path)?.isDirty).toBe(false);
      expect(editor.tabs.find((tab: { filePath: string }) => tab.filePath === peer)?.isDirty).toBe(true);

      act(() => testHarness.activateEditorTab(path));
      testHarness.savedEditorContents[path].content = "\n" + text;
      await act(run);
      expect(readKotlinDraftDefinition).toHaveBeenCalledOnce();
      expect(screen.getByText("The saved Kotlin source changed. Reload the file before trying again.")).toBeDefined();
      expect(screen.getByTestId("Editor").dataset).toMatchObject({ filePath: path, content: text });
      expect(testHarness.savedEditorContents[peer].content).toBe(savedPeer);
    } finally {
      restoreSettings();
    }
  });

  it.each(["definition", "references", "result click", "before definition", "before references"] as const)(
    "refuses Kotlin draft %s after its saved base changes", async action => {
      testHarness.useRealEditor = true;
      const path = "src/main/kotlin/Calls.kt";
      const saved = { filePath: path, content: "fun choose() = 7", language: "kotlin" };
      const text = saved.content + "\nval answer = choose()";
      const changed = { ...saved, content: "fun choose() = 8" };
      const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 10 } };
      testHarness.savedEditorContents = { [path]: saved };
      testHarness.externalJavaCapabilities.methods = [{
        name: "intelligence.query", requiresProject: true, writesWorkspace: false,
        features: { kotlinDraftSameSourceSetDefinition: true, kotlinDraftSameSourceSetReferences: true },
      }];
      const { readKotlinDraftDefinition, readKotlinDraftReferences } = await import("@ide/tauri-adapters");
      const restoreSettings = configureKotlinProject();
      try {
        const definition = action === "definition" || action === "before definition";
        const changedBeforeRequest = action === "before definition" || action === "before references";
        if (definition) {
          vi.mocked(readKotlinDraftDefinition).mockImplementationOnce(async ({ requestId }, { version }) => {
            if (action === "definition") testHarness.savedEditorContents[path] = changed;
            return { kind: "definition", requestId, path, version, location: { path, range, version } };
          });
        } else {
          vi.mocked(readKotlinDraftReferences).mockImplementationOnce(async ({ requestId }, { version }) => {
            if (action === "references") testHarness.savedEditorContents[path] = changed;
            return {
              kind: "references", requestId, path, version, total: 1, truncated: false, complete: false,
              references: [{ path, range }], savedFiles: {}, draftVersions: { [path]: version },
            };
          });
        }
        const { App } = await import("../App");
        render(<App />);
        await screen.findByText("Workspace: Workspace One");
        await act(async () => { await testHarness.editorViewModel.openFile(path); });
        act(() => testHarness.editorViewModel.updateContent(path, text));
        if (changedBeforeRequest) testHarness.savedEditorContents[path] = changed;
        const command = definition ? "definition" : "references";
        await act(() => testHarness.kotlinNavigation[command](path, { line: 2, column: 15 }));
        const provider = definition ? readKotlinDraftDefinition : readKotlinDraftReferences;
        expect(provider).toHaveBeenCalledTimes(changedBeforeRequest ? 0 : 1);
        if (action === "result click") {
          const result = await screen.findByRole("button", { name: `${path}:1:5` });
          testHarness.savedEditorContents[path] = changed;
          fireEvent.click(result);
        }
        await screen.findByText(/The saved base of this Kotlin draft changed/);
        expect(screen.queryByRole("button", { name: `${path}:1:5` })).toBeNull();
        expect(screen.getByTestId("Editor").dataset.revealLine).toBe("");
        expect(screen.getByTestId("Editor").dataset.content).toBe(text);
      } finally {
        vi.mocked(readKotlinDraftDefinition).mockReset();
        vi.mocked(readKotlinDraftReferences).mockReset();
        restoreSettings();
      }
    },
  );

  it("keeps saved Kotlin usage results retired after the source text is restored", async () => {
    testHarness.useRealEditor = true;
    const path = "src/main/kotlin/Calls.kt";
    const text = "val answer = choose()";
    const resultLabel = `${path}:1:14`;
    testHarness.savedEditorContents = { [path]: { filePath: path, content: text, language: "kotlin" } };
    const restoreSettings = configureKotlinProject();
    try {
      const { readKotlinReferences } = await import("@ide/tauri-adapters");
      vi.mocked(readKotlinReferences).mockImplementationOnce(async ({ requestId }) => ({
        requestId, path, total: 1, truncated: false, complete: false,
        references: [{ path, range: { start: { line: 0, character: 13 }, end: { line: 0, character: 19 } } }],
        savedFiles: { [path]: text },
      }));
      const { App } = await import("../App");
      render(<App />);
      await screen.findByText("Workspace: Workspace One");
      const editor = testHarness.editorViewModel;
      await act(async () => { await editor.openFile(path); });
      await act(() => testHarness.kotlinNavigation.references(path, { line: 1, column: 15 }));
      expect(screen.getByRole("button", { name: resultLabel })).toBeTruthy();

      act(() => editor.updateContent(path, text.replace("choose", "other")));
      expect(screen.queryByRole("button", { name: resultLabel })).toBeNull();
      act(() => editor.updateContent(path, text));
      expect(editor.tabs.find((tab: { filePath: string }) => tab.filePath === path)?.isDirty).toBe(false);
      expect(screen.queryByRole("button", { name: resultLabel })).toBeNull();
    } finally {
      restoreSettings();
    }
  });

  it.each([
    ["New File…", "Create file"],
    ["New Folder…", "Create folder"],
    ["New Java Type…", "Create Java type"],
  ])("retires the %s dialog when switching workspaces", async (action, dialogName) => {
    testHarness.useRealFileTreeComponent = true;
    testHarness.fileTreeState.expandedPaths = new Set(["src"]);
    const { App } = await import("../App");
    const rendered = render(<App />);
    await screen.findByText("Workspace: Workspace One");
    fireEvent.contextMenu(screen.getByText("src"));
    fireEvent.click(screen.getByRole("menuitem", { name: action }));
    const dialog = screen.getByRole("dialog", { name: dialogName });
    fireEvent.change(within(dialog).getAllByRole("textbox")[0], {
      target: { value: "PendingName" },
    });
    rendered.rerender(<App />);
    expect(
      within(screen.getByRole("dialog", { name: dialogName })).getByDisplayValue("PendingName"),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("option", { name: "Workspace Two" }));
    await screen.findByText("Workspace: Workspace Two");
    expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
    expect(testHarness.fileTreeViewModel.createFile).not.toHaveBeenCalled();
    expect(testHarness.fileTreeViewModel.createFolder).not.toHaveBeenCalled();
  }, 15_000);

  it("renders the desktop shell with Tauri adapters", async () => {
    // Lazy import so mocks are applied first.
    const { App } = await import("../App");

    render(<App />);

    await screen.findByText("Workspace: Workspace One");
    expect(screen.getByRole("button", { name: "Agent" })).toBeDefined();

    // The PanelLayout should be present as the root container.
    expect(screen.getByTestId("PanelLayout")).toBeDefined();

    // The three core UI sections should render.
    expect(screen.getByTestId("LeftSidebar")).toBeDefined();
    expect(screen.getByTestId("Editor")).toBeDefined();
    expect(screen.getByRole("region", { name: "Workspace terminal" })).toBeDefined();

    // Desktop composition should pass live getState functions and expose new UI wiring.
    const viewModels = await import("@ide/web-core/view-models");
    expect(vi.mocked(viewModels.FileTreeViewModel).mock.calls[0]?.[0]).toEqual(
      expect.any(Function),
    );
    expect(vi.mocked(viewModels.EditorViewModel).mock.calls[0]?.[0]).toEqual(expect.any(Function));

    expect(screen.getByTestId("Editor").dataset.hasTabClose).toBe("true");
    expect(
      (screen.getByRole("button", { name: "New terminal" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByRole("button", { name: "Settings" })).toBeDefined();
  });

  it("renders one global Project Foundry control and disables preview honestly without a composition", async () => {
    const { App } = await import("../App");
    render(<App />);

    await screen.findByText("Workspace: Workspace One");
    const controls = screen.getAllByRole("button", { name: "New XCOM 2 Project" });
    expect(controls).toHaveLength(1);
    expect((controls[0] as HTMLButtonElement).disabled).toBe(false);
    expect(controls[0]?.getAttribute("title")).toContain("unavailable");
    fireEvent.click(controls[0]!);
    const dialog = screen.getByRole("dialog", { name: "New XCOM 2 Project" });
    expect(
      (within(dialog).getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("wires the provider-neutral Project Foundry flow independently of project activation and discards it", async () => {
    const revokeAll = vi.fn(async () => undefined);
    const selectSourceRepository = vi.fn(async () => ({
      kind: "source-repository" as const,
      repository: "/scenario/empt-v1_4",
      identity: "source-grant-foundry-preview-001",
    }));
    const selectDestinationParent = vi.fn(async () => ({
      kind: "destination-parent" as const,
      parent: "/scenario/foundry-output",
      identity: "destination-parent-grant-foundry-preview-001",
    }));
    const renderPreview = vi.fn(async () => structuredClone(RENDERED_FIXTURES[0].rendered));
    const revokeOperation = vi.fn(async () => undefined);
    const composition = {
      selectors: { selectSourceRepository, selectDestinationParent },
      renderer: { renderPreview },
      grants: { revokeOperation, revokeAll },
    };
    const { App } = await import("../App");
    render(<App projectFoundry={composition} />);

    expect(screen.queryByRole("tab", { name: "XCOM 2 Project" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New XCOM 2 Project" }));
    const dialog = screen.getByRole("dialog", { name: "New XCOM 2 Project" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Select EMPT repository" }));
    await within(dialog).findByDisplayValue("/scenario/empt-v1_4");
    fireEvent.click(within(dialog).getByRole("button", { name: "Select Destination parent" }));
    await within(dialog).findByDisplayValue("/scenario/foundry-output");
    fireEvent.change(within(dialog).getByLabelText("ModId"), {
      target: { value: "FoundryPreviewFixture" },
    });
    expect(
      (within(dialog).getByLabelText("Final project location") as HTMLInputElement).value,
    ).toBe("/scenario/foundry-output/FoundryPreviewFixture");
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));

    await waitFor(() => {
      expect(screen.getByTestId("Xcom2ProjectFoundryDialog").dataset.viewState).toBe("ready");
    });
    expect(selectDestinationParent).toHaveBeenCalledExactlyOnceWith();
    expect(renderPreview).toHaveBeenCalledExactlyOnceWith({
      sourceGrant: RENDERED_FIXTURES[0].request.sourceGrant,
      destinationParentGrant: RENDERED_FIXTURES[0].request.destinationParentGrant,
      modId: "FoundryPreviewFixture",
    });
    expect(screen.getByText(/^[0-9a-f]{64}$/u)).toBeDefined();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(revokeAll).toHaveBeenCalled());
    expect(screen.queryByRole("dialog", { name: "New XCOM 2 Project" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "New XCOM 2 Project" }));
    const reopened = screen.getByRole("dialog", { name: "New XCOM 2 Project" });
    expect((within(reopened).getByLabelText("EMPT repository") as HTMLInputElement).value).toBe("");
    expect((within(reopened).getByLabelText("Destination parent") as HTMLInputElement).value).toBe(
      "",
    );
    expect((within(reopened).getByLabelText("ModId") as HTMLInputElement).value).toBe("");
    expect(
      (within(reopened).getByLabelText("Final project location") as HTMLInputElement).value,
    ).toBe("");
  });

  it("retains a Preview activation behind queued ModId operation revocation", async () => {
    const revocation = createDeferred<undefined>();
    const revokeOperation = vi.fn(async () => undefined);
    const renderPreview = vi.fn(async (request: any) =>
      structuredClone(
        request.modId === "Mod_1" ? RENDERED_FIXTURES[1].rendered : RENDERED_FIXTURES[0].rendered,
      ),
    );
    const composition = {
      selectors: {
        selectSourceRepository: vi.fn(async () => RENDERED_FIXTURES[0].request.sourceGrant),
        selectDestinationParent: vi.fn(
          async () => RENDERED_FIXTURES[0].request.destinationParentGrant,
        ),
      },
      renderer: { renderPreview },
      grants: { revokeOperation, revokeAll: vi.fn(async () => undefined) },
    };
    const { App } = await import("../App");
    render(<App projectFoundry={composition} />);

    fireEvent.click(screen.getByRole("button", { name: "New XCOM 2 Project" }));
    const dialog = screen.getByRole("dialog", { name: "New XCOM 2 Project" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Select EMPT repository" }));
    await within(dialog).findByDisplayValue("/scenario/empt-v1_4");
    fireEvent.click(within(dialog).getByRole("button", { name: "Select Destination parent" }));
    await within(dialog).findByDisplayValue("/scenario/foundry-output");
    fireEvent.change(within(dialog).getByLabelText("ModId"), {
      target: { value: "FoundryPreviewFixture" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));
    await waitFor(() => expect(renderPreview).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(screen.getByTestId("Xcom2ProjectFoundryDialog").dataset.viewState).toBe("ready"),
    );

    revokeOperation.mockImplementationOnce(() => revocation.promise);
    fireEvent.change(within(dialog).getByLabelText("ModId"), { target: { value: "Mod_1" } });
    expect(
      (within(dialog).getByLabelText("Final project location") as HTMLInputElement).value,
    ).toBe("/scenario/foundry-output/Mod_1");
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));
    await Promise.resolve();
    expect(renderPreview).toHaveBeenCalledOnce();

    revocation.resolve(undefined);
    await waitFor(() => expect(renderPreview).toHaveBeenCalledTimes(2));
    expect(renderPreview.mock.calls[1]?.[0]).toMatchObject({ modId: "Mod_1" });
    await waitFor(() =>
      expect(screen.getByTestId("Xcom2ProjectFoundryDialog").dataset.viewState).toBe("ready"),
    );
  });

  it("wires one exact pending Foundry Apply, locks before entry, and retains the created receipt", async () => {
    const applyGate = createDeferred<any>();
    const revokeAll = vi.fn(async () => undefined);
    const source = {
      kind: "source-repository" as const,
      repository: "/scenario/empt-v1_4",
      identity: "source-grant-foundry-preview-001",
    };
    const destination = {
      kind: "destination-parent" as const,
      parent: "/scenario/foundry-output",
      identity: "destination-parent-grant-foundry-preview-001",
    };
    const operation = {
      kind: "preview-operation" as const,
      derivedDestination: "/scenario/foundry-output/FoundryPreviewFixture",
      identity: "operation-grant-foundry-preview-001",
    };
    let createDisabledAtPortEntry = false;
    let creatingVisibleAtPortEntry = false;
    const apply = vi.fn((request: any) => {
      const create = screen.getByRole("button", { name: "Create project" }) as HTMLButtonElement;
      createDisabledAtPortEntry = create.disabled;
      creatingVisibleAtPortEntry = screen
        .queryAllByRole("status")
        .some((status) => status.textContent === "Creating project…");
      return applyGate.promise.then(() => ({
        result: "created" as const,
        planDigest: request.approvedPlanDigest,
        finalProjectLocation: operation.derivedDestination,
        sourceCommit: "d968be3c32b250376723563a743a120770ec5c95",
        sourceTree: "cc8823fa99c0d292c4fe48a8b9463ff790176371",
        committedDirectories: 12,
        committedFiles: 27,
      }));
    });
    const composition = {
      selectors: {
        selectSourceRepository: vi.fn(async () => source),
        selectDestinationParent: vi.fn(async () => destination),
      },
      renderer: {
        renderPreview: vi.fn(async () => structuredClone(RENDERED_FIXTURES[0].rendered)),
      },
      apply,
      grants: { revokeOperation: vi.fn(async () => undefined), revokeAll },
    };
    const { App } = await import("../App");
    render(
      <StrictMode>
        <App projectFoundry={composition} />
      </StrictMode>,
    );
    const strictRevocations = revokeAll.mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: "New XCOM 2 Project" }));
    const dialog = screen.getByRole("dialog", { name: "New XCOM 2 Project" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Select EMPT repository" }));
    await within(dialog).findByDisplayValue(source.repository);
    fireEvent.click(within(dialog).getByRole("button", { name: "Select Destination parent" }));
    await within(dialog).findByDisplayValue(destination.parent);
    expect(
      (within(dialog).getByLabelText("Final project location") as HTMLInputElement).value,
    ).toBe("");
    fireEvent.change(within(dialog).getByLabelText("ModId"), {
      target: { value: "FoundryPreviewFixture" },
    });
    expect(
      (within(dialog).getByLabelText("Final project location") as HTMLInputElement).value,
    ).toBe(operation.derivedDestination);
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));
    const create = await within(dialog).findByRole("button", { name: "Create project" });
    expect(
      (within(dialog).getByLabelText("Final project location") as HTMLInputElement).value,
    ).toBe(operation.derivedDestination);
    const digest = within(dialog).getByText(/^[0-9a-f]{64}$/u).textContent ?? "";

    fireEvent.click(create);
    fireEvent.click(create);
    await waitFor(() => expect(apply).toHaveBeenCalledOnce());
    expect(createDisabledAtPortEntry).toBe(true);
    expect(creatingVisibleAtPortEntry).toBe(true);
    expect(apply.mock.calls[0]?.[0]).toEqual({
      schemaVersion: 1,
      sourceGrant: source,
      destinationParentGrant: destination,
      operationGrant: operation,
      modId: "FoundryPreviewFixture",
      approvedPlanDigest: digest,
    });

    applyGate.resolve(undefined);
    await screen.findByText("Project created", { exact: true });
    expect(screen.getAllByText(operation.derivedDestination)).not.toHaveLength(0);
    expect(revokeAll.mock.calls.length).toBeGreaterThan(strictRevocations);
    fireEvent.click(create);
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));
    expect(apply).toHaveBeenCalledOnce();
  });

  it("renders terminal destination attention synchronously with retained context and only Cancel live", async () => {
    const applyGate = createDeferred<any>();
    const revokeGate = createDeferred<undefined>();
    const revokeAll = vi.fn(() => revokeGate.promise);
    const apply = vi.fn(() => applyGate.promise);
    const composition = {
      selectors: {
        selectSourceRepository: vi.fn(async () => RENDERED_FIXTURES[0].request.sourceGrant),
        selectDestinationParent: vi.fn(
          async () => RENDERED_FIXTURES[0].request.destinationParentGrant,
        ),
      },
      renderer: {
        renderPreview: vi.fn(async () => structuredClone(RENDERED_FIXTURES[0].rendered)),
      },
      apply,
      grants: { revokeOperation: vi.fn(async () => undefined), revokeAll },
    };
    const { App } = await import("../App");
    render(<App projectFoundry={composition} />);

    fireEvent.click(screen.getByRole("button", { name: "New XCOM 2 Project" }));
    const dialog = screen.getByRole("dialog", { name: "New XCOM 2 Project" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Select EMPT repository" }));
    await within(dialog).findByDisplayValue("/scenario/empt-v1_4");
    fireEvent.click(within(dialog).getByRole("button", { name: "Select Destination parent" }));
    await within(dialog).findByDisplayValue("/scenario/foundry-output");
    fireEvent.change(within(dialog).getByLabelText("ModId"), {
      target: { value: "FoundryPreviewFixture" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));
    const create = await within(dialog).findByRole("button", { name: "Create project" });
    const reviewedDigest = within(dialog).getByText(/^[0-9a-f]{64}$/u).textContent;
    fireEvent.click(create);
    await waitFor(() => expect(apply).toHaveBeenCalledOnce());

    await act(async () => {
      applyGate.resolve({
        result: "refused",
        phase: "pre-commit",
        reason: "destination-present",
      });
      await applyGate.promise;
      await Promise.resolve();
    });

    const alert = within(dialog).getByRole("alert");
    expect(alert.getAttribute("aria-atomic")).toBe("true");
    expect(within(alert).getByRole("heading").textContent).toBe(
      XCOM2_PROJECT_FOUNDRY_APPLY_DESTINATION_PRESENT_PRESENTATION.title,
    );
    expect(Array.from(alert.querySelectorAll("dd"), (entry) => entry.textContent)).toEqual([
      XCOM2_PROJECT_FOUNDRY_APPLY_DESTINATION_PRESENT_PRESENTATION.summary,
      XCOM2_PROJECT_FOUNDRY_APPLY_DESTINATION_PRESENT_PRESENTATION.remediation,
      XCOM2_PROJECT_FOUNDRY_APPLY_DESTINATION_PRESENT_PRESENTATION.supportCode,
    ]);
    expect(screen.getByTestId("Xcom2ProjectFoundryDialog").dataset.creationState).toBe("attention");
    expect(within(dialog).getByText(reviewedDigest!, { exact: true })).toBeDefined();
    expect((within(dialog).getByLabelText("EMPT repository") as HTMLInputElement).value).toBe(
      "/scenario/empt-v1_4",
    );
    expect((within(dialog).getByLabelText("Destination parent") as HTMLInputElement).value).toBe(
      "/scenario/foundry-output",
    );
    expect((within(dialog).getByLabelText("ModId") as HTMLInputElement).value).toBe(
      "FoundryPreviewFixture",
    );
    const enabled = within(dialog)
      .getAllByRole("button")
      .filter((button) => !(button as HTMLButtonElement).disabled)
      .map((button) => button.textContent?.trim());
    expect(enabled).toEqual(["Cancel"]);
    expect(testHarness.latestProjectFoundryDialogProps.creationState.terminalDecision).toEqual({
      kind: "terminal",
      authority: "consumed",
      preview: "retained-context",
      disabledControls: [
        "source-selection",
        "destination-selection",
        "mod-id",
        "preview",
        "create",
      ],
      enabledControls: ["cancel"],
    });
    expect(revokeAll).toHaveBeenCalledOnce();

    const sourceCalls = composition.selectors.selectSourceRepository.mock.calls.length;
    const destinationCalls = composition.selectors.selectDestinationParent.mock.calls.length;
    const renderCalls = composition.renderer.renderPreview.mock.calls.length;
    await act(async () => {
      const callbacks = testHarness.latestProjectFoundryDialogProps;
      callbacks.onModIdChange("ProgrammaticRetry");
      await Promise.all([
        callbacks.onSelectSourceRepository(),
        callbacks.onSelectDestinationParent(),
        callbacks.onPreview("ProgrammaticRetry"),
        callbacks.onCreateProject(reviewedDigest),
      ]);
    });
    expect(composition.selectors.selectSourceRepository).toHaveBeenCalledTimes(sourceCalls);
    expect(composition.selectors.selectDestinationParent).toHaveBeenCalledTimes(destinationCalls);
    expect(composition.renderer.renderPreview).toHaveBeenCalledTimes(renderCalls);
    expect(apply).toHaveBeenCalledOnce();
    expect((within(dialog).getByLabelText("ModId") as HTMLInputElement).value).toBe(
      "FoundryPreviewFixture",
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "New XCOM 2 Project" })).toBeNull();
    revokeGate.resolve(undefined);
    await flushMicrotasks();
  });

  it("does not trust malformed verified-cleanup attestation for fallback attention", async () => {
    const raw = "RAW_CAUSE_CANARY /tmp/private-stage errno=17";
    const apply = vi.fn(
      async () =>
        ({
          result: "failed",
          phase: "pre-commit",
          reason: "stage-write-failed",
          cleanupStatus: "verified-complete",
          rawCause: raw,
        }) as never,
    );
    const composition = {
      selectors: {
        selectSourceRepository: vi.fn(async () => RENDERED_FIXTURES[0].request.sourceGrant),
        selectDestinationParent: vi.fn(
          async () => RENDERED_FIXTURES[0].request.destinationParentGrant,
        ),
      },
      renderer: {
        renderPreview: vi.fn(async () => structuredClone(RENDERED_FIXTURES[0].rendered)),
      },
      apply,
      grants: {
        revokeOperation: vi.fn(async () => undefined),
        revokeAll: vi.fn(async () => undefined),
      },
    };
    const { App } = await import("../App");
    render(<App projectFoundry={composition} />);

    fireEvent.click(screen.getByRole("button", { name: "New XCOM 2 Project" }));
    const dialog = screen.getByRole("dialog", { name: "New XCOM 2 Project" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Select EMPT repository" }));
    await within(dialog).findByDisplayValue("/scenario/empt-v1_4");
    fireEvent.click(within(dialog).getByRole("button", { name: "Select Destination parent" }));
    await within(dialog).findByDisplayValue("/scenario/foundry-output");
    fireEvent.change(within(dialog).getByLabelText("ModId"), {
      target: { value: "FoundryPreviewFixture" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Create project" }));

    const alert = await within(dialog).findByRole("alert");
    expect(within(alert).getByRole("heading").textContent).toBe(
      XCOM2_PROJECT_FOUNDRY_APPLY_UNAVAILABLE_PRESENTATION.title,
    );
    expect(alert.textContent).toContain(
      XCOM2_PROJECT_FOUNDRY_APPLY_UNAVAILABLE_PRESENTATION.summary,
    );
    expect(alert.textContent).toContain(
      XCOM2_PROJECT_FOUNDRY_APPLY_UNAVAILABLE_PRESENTATION.supportCode,
    );
    expect(alert.textContent).not.toMatch(
      /RAW_CAUSE_CANARY|stage-write-failed|verified-complete|private-stage|errno/u,
    );
    expect(apply).toHaveBeenCalledOnce();
    expect(composition.grants.revokeAll).toHaveBeenCalledOnce();
  });

  it("keeps back-to-back Foundry selectors serialized and rendered under StrictMode", async () => {
    const sourceSelection = createDeferred<{
      kind: "source-repository";
      repository: string;
      identity: string;
    }>();
    const destinationSelection = createDeferred<{
      kind: "destination-parent";
      parent: string;
      identity: string;
    }>();
    const selectSourceRepository = vi.fn(() => sourceSelection.promise);
    const selectDestinationParent = vi.fn(() => destinationSelection.promise);
    const revokeAll = vi.fn(async () => undefined);
    const composition = {
      selectors: { selectSourceRepository, selectDestinationParent },
      renderer: { renderPreview: vi.fn() },
      grants: { revokeOperation: vi.fn(async () => undefined), revokeAll },
    };
    const { App } = await import("../App");
    render(
      <StrictMode>
        <App projectFoundry={composition} />
      </StrictMode>,
    );
    await waitFor(() => expect(revokeAll).toHaveBeenCalledOnce());
    const strictModeRevocations = revokeAll.mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: "New XCOM 2 Project" }));
    const dialog = screen.getByRole("dialog", { name: "New XCOM 2 Project" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Select EMPT repository" }));
    await waitFor(() => expect(selectSourceRepository).toHaveBeenCalledOnce());
    fireEvent.click(within(dialog).getByRole("button", { name: "Select Destination parent" }));
    expect(selectDestinationParent).not.toHaveBeenCalled();

    await act(async () => {
      sourceSelection.resolve({
        kind: "source-repository",
        repository: "/scenario/empt-v1_4",
        identity: "source-grant-foundry-preview-001",
      });
      await sourceSelection.promise;
    });
    expect((within(dialog).getByLabelText("EMPT repository") as HTMLInputElement).value).toBe(
      "/scenario/empt-v1_4",
    );
    await waitFor(() => expect(selectDestinationParent).toHaveBeenCalledExactlyOnceWith());
    await act(async () => {
      destinationSelection.resolve({
        kind: "destination-parent",
        parent: "/scenario/foundry-output",
        identity: "destination-parent-grant-foundry-preview-001",
      });
      await destinationSelection.promise;
    });
    expect((within(dialog).getByLabelText("Destination parent") as HTMLInputElement).value).toBe(
      "/scenario/foundry-output",
    );

    expect(selectDestinationParent).toHaveBeenCalledExactlyOnceWith();
    expect(revokeAll).toHaveBeenCalledTimes(strictModeRevocations);
    expect(screen.getByTestId("PanelLayout")).toBeDefined();
    expect(screen.getAllByRole("button", { name: "New XCOM 2 Project" })).toHaveLength(1);
  });

  it("routes the workbench panel controls through desktop layout preferences", async () => {
    const { App } = await import("../App");
    render(<App />);

    await screen.findByText("Workspace: Workspace One");
    expect(testHarness.latestPanelLayoutProps).toMatchObject({
      onToggleLeftSidebar: expect.any(Function),
      onToggleBottomPanel: expect.any(Function),
    });

    act(() => {
      testHarness.latestPanelLayoutProps.onToggleLeftSidebar();
      testHarness.latestPanelLayoutProps.onToggleBottomPanel();
    });

    expect(testHarness.panelState.toggleVisibility.mock.calls).toEqual([
      ["leftSidebar"],
      ["bottomPanel"],
    ]);
  });

  it("keeps Search host-controlled and composes the semantic panel through PanelLayout", async () => {
    const { App } = await import("../App");
    render(<App />);

    await screen.findByText("Workspace: Workspace One");
    expect(testHarness.latestPanelLayoutProps).toMatchObject({
      activeActivity: "explorer",
      hasSearchActivityContent: true,
      onActivityChange: expect.any(Function),
    });
    expect(screen.queryByTestId("SemanticSymbolSearchPanel")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Search" }));

    expect(screen.getByTestId("PanelLayout").dataset.activeActivity).toBe("search");
    expect(screen.getByTestId("SemanticSymbolSearchPanel").dataset).toMatchObject({
      language: "typescript",
      query: "",
      snapshotState: "saved",
      resultLimit: "100",
    });
    expect(testHarness.latestSemanticSymbolSearchProps).toMatchObject({
      toolchainPaths: {
        nodeExecutable: "",
        languageServerPackageRoot: "",
        typeScriptPackageRoot: "",
      },
      approvedForSession: false,
      results: [],
      isBusy: false,
      canSubmit: false,
      onLanguageChange: expect.any(Function),
      onQueryChange: expect.any(Function),
      onToolchainPathChange: expect.any(Function),
      onApprovalChange: expect.any(Function),
      onSubmit: expect.any(Function),
      onCancel: expect.any(Function),
      onStop: expect.any(Function),
      onResultSelect: expect.any(Function),
    });

    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(screen.getByTestId("PanelLayout").dataset.activeActivity).toBe("explorer");
    expect(screen.getByTestId("LeftSidebar")).toBeDefined();
    expect(screen.queryByTestId("SemanticSymbolSearchPanel")).toBeNull();
  });

  it("opens RefactorKit Java project locations through workspace navigation", async () => {
    const { App } = await import("../App");
    render(<App />);

    await screen.findByText("Workspace: Workspace One");
    const contribution = testHarness.latestPanelLayoutProps.activityContributions.find(
      (candidate: any) => candidate.id === "java-project-model",
    );
    expect(contribution.content.props.onNavigateLocation).toEqual(expect.any(Function));

    act(() => {
      contribution.content.props.onNavigateLocation({
        path: "maven/app/src/main/java/pkg/Runner.java",
        line: 6,
        column: 1,
      });
    });

    await waitFor(() => {
      expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith(
        "maven/app/src/main/java/pkg/Runner.java",
        undefined,
        expect.any(Function),
      );
      expect(screen.getByTestId("Editor").dataset.revealFilePath).toBe(
        "maven/app/src/main/java/pkg/Runner.java",
      );
      expect(screen.getByTestId("Editor").dataset.revealLine).toBe("6");
    });
  });

  it("keeps the newer Java Project navigation result when an older read finishes", async () => {
    const first = "maven/app/src/main/java/pkg/First.java";
    const second = "maven/app/src/main/java/pkg/Second.java";
    const delayed = createDeferred<void>();
    testHarness.openFilePromises[first] = delayed.promise;
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    const contribution = testHarness.latestPanelLayoutProps.activityContributions.find(
      (candidate: any) => candidate.id === "java-project-model",
    );
    const navigate = contribution.content.props.onNavigateLocation;
    act(() => navigate({ path: first, line: 2 }));
    await waitFor(() => expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith(
      first, undefined, expect.any(Function),
    ));
    act(() => navigate({ path: second, line: 4 }));
    await waitFor(() => expect(screen.getByTestId("Editor").dataset.revealFilePath).toBe(second));
    await act(async () => delayed.resolve());

    expect(screen.getByTestId("Editor").dataset.revealFilePath).toBe(second);
    expect(screen.queryByTestId("java-project-navigation-status")).toBeNull();
  });

  it("cold-mounts a persisted workspace only after authorization and promotes stale registry data", async () => {
    const authorization = createDeferred<any>();
    const lifecycle: string[] = [];
    const persistedWorkspace = {
      id: "persisted-workspace",
      name: "Persisted Workspace",
      rootPath: "/workspace/persisted",
      markerFolder: ".ide",
    };
    const authorizedRoot = [
      {
        id: "folder-source",
        name: "source",
        path: "source",
        type: "folder",
        isOpen: true,
        children: [
          {
            id: "file-cold-start",
            name: "cold-start.ts",
            path: "source/cold-start.ts",
            type: "file",
          },
        ],
      },
    ];
    testHarness.useRealFileTree = true;
    testHarness.workspaceInfo = persistedWorkspace;
    testHarness.workspaceRegistry = { currentWorkspaceId: null, workspaces: [] };
    testHarness.workspaceAdapter.ensureCurrentWorkspace.mockImplementationOnce(async () => {
      lifecycle.push("workspace.ensure:start");
      const workspace = await authorization.promise;
      lifecycle.push("workspace.ensure:authorized");
      return workspace;
    });
    testHarness.workspaceAdapter.listWorkspaces.mockImplementationOnce(async () => {
      lifecycle.push("workspace.list");
      return testHarness.workspaceRegistry;
    });

    const { App } = await import("../App");
    testHarness.editorViewModel.restoreSession.mockImplementationOnce(async () => {
      lifecycle.push("editor.restore");
    });
    testHarness.fileTreeAdapter.getRoot.mockImplementationOnce(async () => {
      lifecycle.push("file-tree.load");
      return authorizedRoot;
    });
    testHarness.languageSessionAdapter.getStatus.mockImplementationOnce(
      async ({ workspaceId }: any) => {
        lifecycle.push("java.load");
        return { ...testHarness.languageServiceStatus, workspaceId };
      },
    );
    testHarness.aiAgentAdapter.listCommands.mockImplementationOnce(async () => {
      lifecycle.push("ai.commands");
      return testHarness.aiAgentCommands;
    });
    testHarness.aiAgentAdapter.getSessionMessages.mockImplementationOnce(async () => {
      lifecycle.push("ai.session");
      return testHarness.aiAgentSessionMessages;
    });
    testHarness.refactorKitAdapter.getStatus.mockImplementationOnce(async () => {
      lifecycle.push("refactorkit.status");
      return testHarness.refactorKitStatus;
    });
    testHarness.refactorKitAdapter.getCapabilities.mockImplementationOnce(async () => {
      lifecycle.push("refactorkit.capabilities");
      return testHarness.externalJavaCapabilities;
    });
    testHarness.xcom2SetupMonitorAdapter.getSnapshot.mockImplementationOnce(async () => {
      lifecycle.push("xcom.load");
      return { ...testHarness.xcom2SetupSnapshot, workspaceId: persistedWorkspace.id };
    });

    render(<App />);
    await waitFor(() =>
      expect(testHarness.workspaceAdapter.ensureCurrentWorkspace).toHaveBeenCalledOnce(),
    );

    expect(lifecycle).toEqual(["workspace.ensure:start"]);
    expect(testHarness.workspaceAdapter.listWorkspaces).not.toHaveBeenCalled();
    expect(testHarness.editorViewModel.restoreSession).not.toHaveBeenCalled();
    expect(testHarness.fileTreeAdapter.getRoot).not.toHaveBeenCalled();
    expect(testHarness.fileTreeStore.getState().rootNodes).toEqual([]);
    expect(testHarness.languageSessionAdapter.getStatus).not.toHaveBeenCalled();
    expect(testHarness.aiAgentAdapter.listCommands).not.toHaveBeenCalled();
    expect(testHarness.aiAgentAdapter.getSessionMessages).not.toHaveBeenCalled();
    expect(testHarness.refactorKitAdapter.getStatus).not.toHaveBeenCalled();
    expect(testHarness.refactorKitAdapter.getCapabilities).not.toHaveBeenCalled();
    expect(testHarness.xcom2SetupMonitorAdapter.getSnapshot).not.toHaveBeenCalled();
    expect(screen.getByText("Workspace: loading…")).toBeDefined();

    authorization.resolve(persistedWorkspace);
    await screen.findByText("Workspace: Persisted Workspace");
    await waitFor(() => {
      expect(testHarness.editorViewModel.restoreSession).toHaveBeenCalledOnce();
      expect(testHarness.fileTreeAdapter.getRoot).toHaveBeenCalledOnce();
      expect(testHarness.fileTreeStore.getState().rootNodes).toEqual(authorizedRoot);
      expect(testHarness.languageSessionAdapter.getStatus).toHaveBeenCalledOnce();
      expect(testHarness.aiAgentAdapter.listCommands).toHaveBeenCalledOnce();
      expect(testHarness.aiAgentAdapter.getSessionMessages).not.toHaveBeenCalled();
      expect(testHarness.refactorKitAdapter.getStatus).toHaveBeenCalledOnce();
      expect(testHarness.refactorKitAdapter.getCapabilities).toHaveBeenCalledOnce();
      expect(testHarness.xcom2SetupMonitorAdapter.getSnapshot).not.toHaveBeenCalled();
    });

    expect(lifecycle.slice(0, 3)).toEqual([
      "workspace.ensure:start",
      "workspace.ensure:authorized",
      "workspace.list",
    ]);
    const registryIndex = lifecycle.indexOf("workspace.list");
    for (const activation of [
      "editor.restore",
      "file-tree.load",
      "java.load",
      "ai.commands",
      "refactorkit.status",
      "refactorkit.capabilities",
    ]) {
      expect(lifecycle.indexOf(activation), activation).toBeGreaterThan(registryIndex);
    }
    expect(within(screen.getByRole("listbox", { name: "Registered workspaces" })).getAllByRole("option"))
      .toHaveLength(1);
    expect(
      screen
        .getByRole("option", { name: "Persisted Workspace Current" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(testHarness.fileTreeStore.getState().rootNodes[0].children).toEqual([
      expect.objectContaining({ path: "source/cold-start.ts" }),
    ]);
    expect(JSON.stringify(testHarness.fileTreeStore.getState().rootNodes)).not.toContain(
      persistedWorkspace.rootPath,
    );
    expect(document.body.textContent).not.toContain(persistedWorkspace.rootPath);
  });

  it("shows the current RefactorKit capability as unavailable without reading clipboard", async () => {
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));

    await waitFor(() => {
      expect(
        screen.getByRole("dialog", { name: "Paste Java Class from Clipboard" }).dataset.status,
      ).toBe("unavailable");
    });
    expect(
      screen.getByText(
        "Update RefactorKit to a version that supports path-driven external Java import.",
      ),
    ).toBeDefined();
    expect(testHarness.clipboardAdapter.readText).not.toHaveBeenCalled();
    expect(testHarness.refactorKitAdapter.previewExternalJavaImport).not.toHaveBeenCalled();
  });

  it("reports a failed import preview without presenting it as a missing capability", async () => {
    enableExternalJavaImport();
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");
    testHarness.refactorKitAdapter.previewExternalJavaImport.mockRejectedValueOnce(new Error("private provider details"));
    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));
    await screen.findByText("The clipboard or RefactorKit request failed. Check both and try again.");
    expect(screen.queryByText("Update RefactorKit to a version that supports path-driven external Java import.")).toBeNull();
    expect(document.body.textContent).not.toContain("private provider details");
  });

  it("previews a directory context paste, applies the exact plan, refreshes and opens backend evidence", async () => {
    enableExternalJavaImport();
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));

    await waitFor(() => {
      expect(
        screen.getByRole("dialog", { name: "Paste Java Class from Clipboard" }).dataset.status,
      ).toBe("preview");
    });
    const request = testHarness.refactorKitAdapter.previewExternalJavaImport.mock.calls[0][0];
    expect(request).toMatchObject({
      code: "public class Imported {}",
      targetDirectory: "src",
      workspaceId: "workspace-one",
      sourceKind: "clipboard",
      sourceUrl: null,
      licensePolicy: "warn",
    });
    expect(request.workspaceGeneration).toBeGreaterThan(0);
    expect(request).not.toHaveProperty("targetPackage");
    expect(screen.getByText("Create Imported.java")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Apply Import" }));
    await waitFor(() => expect(testHarness.refactorKitAdapter.applyPlan).toHaveBeenCalledOnce());
    const applyRequest = testHarness.refactorKitAdapter.applyPlan.mock.calls[0][0];
    expect(applyRequest).toEqual({
      planId: "plan-java-1",
      workspaceId: "workspace-one",
      workspaceGeneration: request.workspaceGeneration,
      selectionGeneration: 1,
      requestId: request.requestId,
      approval: {
        approvalId: `desktop-approval-${request.requestId}`,
        approvedPlanId: "plan-java-1",
        approvedAt: expect.any(String),
      },
    });
    expect(applyRequest).not.toHaveProperty("code");
    expect(applyRequest).not.toHaveProperty("targetDirectory");
    await waitFor(() => {
      expect(testHarness.fileTreeViewModel.refreshDirectory).toHaveBeenCalledWith("src", expect.any(Function));
      expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith("src/Imported.java", undefined, expect.any(Function));
      expect(screen.getByText("tx-java-1")).toBeDefined();
      expect(screen.getByRole("status", { name: "Java import status" }).textContent).toContain(
        "tx-java-1",
      );
    });
    expect(testHarness.aiAgentAdapter.sendPrompt).not.toHaveBeenCalled();
    expect(testHarness.refactorKitAdapter.discardPlan).not.toHaveBeenCalled();
    for (const mutation of ["createFile", "createFolder", "delete", "rename"]) {
      expect(testHarness.fileTreeAdapter[mutation]).not.toHaveBeenCalled();
    }
    const canOpen = testHarness.editorViewModel.openFile.mock.calls.find(
      (call: any[]) => call[0] === "src/Imported.java",
    )[2];
    expect(canOpen()).toBe(true);
    fireEvent.click(screen.getByRole("option", { name: "Workspace Two" }));
    await screen.findByText("Workspace: Workspace Two");
    expect(canOpen()).toBe(false);
  });

  it("offers Undo after an admitted import finishes after its review closes", async () => {
    enableExternalJavaImport();
    const pending = createDeferred<any>();
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");
    testHarness.refactorKitAdapter.applyPlan.mockReturnValueOnce(pending.promise);
    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));
    await screen.findByText("Create Imported.java");
    fireEvent.click(screen.getByRole("button", { name: "Apply Import" }));
    await waitFor(() => expect(testHarness.refactorKitAdapter.applyPlan).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Cancel import" }));
    await act(async () => pending.resolve(testHarness.externalJavaApplyResult));
    expect(screen.queryByRole("dialog", { name: "Paste Java Class from Clipboard" })).toBeNull();
    expect(screen.getByRole("status", { name: "Java import status" }).textContent).toContain("tx-java-1");
    fireEvent.click(screen.getByRole("button", { name: "Review Undo Import" }));
    expect(screen.getByRole("dialog", { name: "Paste Java Class from Clipboard" }).textContent).toContain("tx-java-1");
  });

  it("keeps an unconfirmed import outcome visible after its review closes", async () => {
    enableExternalJavaImport();
    const pending = createDeferred<any>();
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");
    testHarness.refactorKitAdapter.applyPlan.mockReturnValueOnce(pending.promise);
    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));
    await screen.findByText("Create Imported.java");
    fireEvent.click(screen.getByRole("button", { name: "Apply Import" }));
    await waitFor(() => expect(testHarness.refactorKitAdapter.applyPlan).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Cancel import" }));
    await act(async () => pending.reject(new Error("private provider details")));
    expect(screen.getByRole("status", { name: "Java import status" }).textContent).toContain("outcome could not be confirmed");
    expect(document.body.textContent).not.toContain("private provider details");
    expect(screen.queryByRole("button", { name: "Review Undo Import" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Apply warning" }));
    expect(screen.queryByRole("status", { name: "Java import status" })).toBeNull();
  });

  it("retains complete refused conflict and license evidence while disabling apply", async () => {
    enableExternalJavaImport();
    let refusedPlan: any;
    testHarness.externalJavaPlan = (request: any) => {
      refusedPlan = externalJavaPlan(request, {
        status: "refused",
        summary: "Import conflicts with Existing.java",
        riskLevel: "high",
        conflicts: [
          {
            path: "src/Existing.java",
            kind: "type-name-collision",
            message: "Imported already exists.",
          },
        ],
        provenance: {
          sourceKind: "clipboard",
          sourceUrl: null,
          detectedLicense: "GPL-3.0-only",
          licensePolicy: "warn",
          notices: ["Copyleft review required."],
        },
        refusalReasons: ["Resolve the existing type conflict."],
        applyEligibility: { eligible: false, blockers: ["Type conflict blocks apply."] },
      });
      return refusedPlan;
    };
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));

    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Paste Java Class from Clipboard" }).dataset.status,
      ).toBe("refused"),
    );
    expect(screen.getByText("Resolve the existing type conflict.")).toBeDefined();
    expect(JSON.parse(screen.getByTestId("external-java-plan").textContent ?? "null")).toEqual(
      refusedPlan,
    );
    const apply = screen.getByRole("button", { name: "Apply Import" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.click(apply);
    expect(testHarness.refactorKitAdapter.applyPlan).not.toHaveBeenCalled();
  });

  it("retains stale plan evidence while disabling apply", async () => {
    enableExternalJavaImport();
    let stalePlan: any;
    testHarness.externalJavaPlan = (request: any) => {
      stalePlan = externalJavaPlan(request, {
        status: "stale",
        summary: "Workspace changed after analysis",
        staleness: { stale: true, reasons: ["Workspace generation advanced."] },
        refusalReasons: ["Preview the import again."],
        applyEligibility: { eligible: false, blockers: ["The plan is stale."] },
      });
      return stalePlan;
    };
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));

    await screen.findByText("Workspace changed after analysis");
    expect(JSON.parse(screen.getByTestId("external-java-plan").textContent ?? "null")).toEqual(
      stalePlan,
    );
    expect(
      (screen.getByRole("button", { name: "Apply Import" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(testHarness.refactorKitAdapter.applyPlan).not.toHaveBeenCalled();
  });

  it("shows a backend plan error message with its evidence and never applies", async () => {
    enableExternalJavaImport();
    testHarness.externalJavaPlan = (request: any) =>
      externalJavaPlan(request, {
        status: "error",
        summary: "RefactorKit analysis failed",
        diagnosticsAfterPreview: [
          { severity: "error", code: "RK-JAVA-42", message: "Parser backend timed out." },
        ],
        refusalReasons: ["Parser backend timed out."],
        applyEligibility: { eligible: false, blockers: ["No valid patch was generated."] },
      });
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));

    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Paste Java Class from Clipboard" }).dataset.status,
      ).toBe("error"),
    );
    expect(screen.getByText("Parser backend timed out.")).toBeDefined();
    expect(
      JSON.parse(screen.getByTestId("external-java-plan").textContent ?? "null"),
    ).toMatchObject({
      status: "error",
      diagnosticsAfterPreview: [{ code: "RK-JAVA-42" }],
    });
    expect(
      (screen.getByRole("button", { name: "Apply Import" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(testHarness.refactorKitAdapter.applyPlan).not.toHaveBeenCalled();
  });

  it("keeps a local empty-clipboard refusal reason-only with no plan", async () => {
    enableExternalJavaImport();
    testHarness.clipboardText = "   ";
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));

    await screen.findByText("The clipboard does not contain text.");
    expect(screen.getByTestId("external-java-plan").textContent).toBe("");
    expect(
      (screen.getByRole("button", { name: "Apply Import" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(testHarness.refactorKitAdapter.previewExternalJavaImport).not.toHaveBeenCalled();
    expect(testHarness.refactorKitAdapter.applyPlan).not.toHaveBeenCalled();
  });

  it("clears retained non-ready evidence on selection and workspace invalidation", async () => {
    enableExternalJavaImport();
    testHarness.externalJavaPlan = (request: any) =>
      externalJavaPlan(request, {
        status: "stale",
        summary: "Retained stale evidence",
        staleness: { stale: true, reasons: ["Selection is stale."] },
        applyEligibility: { eligible: false, blockers: ["Preview again."] },
      });
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));
    await screen.findByText("Retained stale evidence");
    const firstPreviewRequest =
      testHarness.refactorKitAdapter.previewExternalJavaImport.mock.calls[0][0];
    fireEvent.click(screen.getByTestId("directory-lib"));
    expect(screen.queryByText("Retained stale evidence")).toBeNull();
    expect(testHarness.refactorKitAdapter.discardPlan).toHaveBeenCalledOnce();
    expect(testHarness.refactorKitAdapter.discardPlan.mock.calls[0][0]).toEqual({
      planId: "plan-java-1",
      workspaceId: firstPreviewRequest.workspaceId,
      workspaceGeneration: firstPreviewRequest.workspaceGeneration,
      selectionGeneration: firstPreviewRequest.selectionGeneration,
      requestId: firstPreviewRequest.requestId,
    });

    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));
    await screen.findByText("Retained stale evidence");
    const secondPreviewRequest =
      testHarness.refactorKitAdapter.previewExternalJavaImport.mock.calls[1][0];
    fireEvent.click(screen.getByRole("option", { name: "Workspace Two" }));
    await screen.findByText("Workspace: Workspace Two");
    expect(screen.queryByText("Retained stale evidence")).toBeNull();
    expect(testHarness.refactorKitAdapter.discardPlan).toHaveBeenCalledTimes(2);
    expect(testHarness.refactorKitAdapter.discardPlan.mock.calls[1][0]).toEqual({
      planId: "plan-java-1",
      workspaceId: secondPreviewRequest.workspaceId,
      workspaceGeneration: secondPreviewRequest.workspaceGeneration,
      selectionGeneration: secondPreviewRequest.selectionGeneration,
      requestId: secondPreviewRequest.requestId,
    });
    expect(testHarness.refactorKitAdapter.applyPlan).not.toHaveBeenCalled();
  });

  it("refreshes every affected branch and opens only the backend primary for a multi-file apply", async () => {
    enableExternalJavaImport();
    testHarness.externalJavaApplyResult = {
      ...testHarness.externalJavaApplyResult,
      changedFiles: [
        { change: "create", path: "src/generated/Imported.java", primary: true },
        { change: "edit", path: "config/java/imports.json", primary: false },
        {
          change: "move",
          path: "src/archive/OldImported.java",
          previousPath: "legacy/OldImported.java",
          primary: false,
        },
      ],
      primaryFile: "src/generated/Imported.java",
    };
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Paste Java Class from Clipboard" }).dataset.status,
      ).toBe("preview"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Apply Import" }));

    await waitFor(() => {
      expect(
        testHarness.fileTreeViewModel.refreshDirectory.mock.calls.map((call: any[]) => call[0]),
      ).toEqual(expect.arrayContaining(["src/generated", "config/java", "src/archive", "legacy"]));
      expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith(
        "src/generated/Imported.java", undefined, expect.any(Function),
      );
    });
    expect(testHarness.editorViewModel.openFile.mock.calls.map((call: any[]) => call[0]))
      .not.toContain("config/java/imports.json");
    expect(testHarness.fileTreeViewModel.loadRoot).toHaveBeenCalledTimes(1);
  });

  it("invalidates an in-flight preview when the directory selection changes", async () => {
    enableExternalJavaImport();
    const deferredPlan = createDeferred<any>();
    testHarness.externalJavaPlan = () => deferredPlan.promise;
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));
    await waitFor(() =>
      expect(testHarness.refactorKitAdapter.previewExternalJavaImport).toHaveBeenCalledOnce(),
    );
    const request = testHarness.refactorKitAdapter.previewExternalJavaImport.mock.calls[0][0];

    fireEvent.click(screen.getByTestId("directory-lib"));
    expect(screen.queryByRole("dialog", { name: "Paste Java Class from Clipboard" })).toBeNull();
    deferredPlan.resolve(externalJavaPlan(request));
    await act(async () => deferredPlan.promise);

    expect(screen.queryByText("Create Imported.java")).toBeNull();
    expect(testHarness.refactorKitAdapter.discardPlan).toHaveBeenCalledOnce();
    expect(testHarness.refactorKitAdapter.discardPlan.mock.calls[0][0]).toEqual({
      planId: "plan-java-1",
      workspaceId: request.workspaceId,
      workspaceGeneration: request.workspaceGeneration,
      selectionGeneration: request.selectionGeneration,
      requestId: request.requestId,
    });
    expect(testHarness.refactorKitAdapter.applyPlan).not.toHaveBeenCalled();
  });

  it("invalidates an in-flight preview when the workspace changes", async () => {
    enableExternalJavaImport();
    const deferredPlan = createDeferred<any>();
    testHarness.externalJavaPlan = () => deferredPlan.promise;
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));
    await waitFor(() =>
      expect(testHarness.refactorKitAdapter.previewExternalJavaImport).toHaveBeenCalledOnce(),
    );
    const request = testHarness.refactorKitAdapter.previewExternalJavaImport.mock.calls[0][0];

    fireEvent.click(screen.getByRole("option", { name: "Workspace Two" }));
    await screen.findByText("Workspace: Workspace Two");
    deferredPlan.resolve(externalJavaPlan(request));
    await act(async () => deferredPlan.promise);

    expect(screen.queryByRole("dialog", { name: "Paste Java Class from Clipboard" })).toBeNull();
    expect(testHarness.refactorKitAdapter.discardPlan).toHaveBeenCalledOnce();
    expect(testHarness.refactorKitAdapter.discardPlan.mock.calls[0][0]).toEqual({
      planId: "plan-java-1",
      workspaceId: request.workspaceId,
      workspaceGeneration: request.workspaceGeneration,
      selectionGeneration: request.selectionGeneration,
      requestId: request.requestId,
    });
    expect(testHarness.refactorKitAdapter.applyPlan).not.toHaveBeenCalled();
  });

  it("handles Ctrl+V only inside the tree after a directory selection", async () => {
    enableExternalJavaImport();
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");
    const tree = screen.getByTestId("FileTree");

    fireEvent.keyDown(tree, { key: "v", ctrlKey: true });
    expect(testHarness.clipboardAdapter.readText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("directory-src"));
    fireEvent.keyDown(tree, { key: "v", ctrlKey: true });

    await waitFor(() => expect(testHarness.clipboardAdapter.readText).toHaveBeenCalledOnce());
    expect(
      testHarness.refactorKitAdapter.previewExternalJavaImport.mock.calls[0][0].targetDirectory,
    ).toBe("src");
  });

  it("closes immediately, discards once, and tolerates a nonfatal discard failure on cancel", async () => {
    enableExternalJavaImport();
    const discard = createDeferred<any>();
    testHarness.refactorKitAdapter.discardPlan.mockImplementationOnce(() => discard.promise);
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");
    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "Paste Java Class from Clipboard" }));
    await screen.findByText("Create Imported.java");
    const previewRequest =
      testHarness.refactorKitAdapter.previewExternalJavaImport.mock.calls[0][0];
    fireEvent.click(screen.getByRole("button", { name: "Cancel import" }));

    expect(screen.queryByRole("dialog", { name: "Paste Java Class from Clipboard" })).toBeNull();
    expect(testHarness.refactorKitAdapter.discardPlan).toHaveBeenCalledOnce();
    const discardRequest = testHarness.refactorKitAdapter.discardPlan.mock.calls[0][0];
    expect(discardRequest).toEqual({
      planId: "plan-java-1",
      workspaceId: previewRequest.workspaceId,
      workspaceGeneration: previewRequest.workspaceGeneration,
      selectionGeneration: previewRequest.selectionGeneration,
      requestId: previewRequest.requestId,
    });
    expect(JSON.stringify(discardRequest)).not.toContain(testHarness.clipboardText);
    expect(testHarness.refactorKitAdapter.applyPlan).not.toHaveBeenCalled();
    expect(testHarness.fileTreeViewModel.refreshDirectory).not.toHaveBeenCalled();
    expect(testHarness.fileTreeViewModel.loadRoot).toHaveBeenCalledTimes(1);

    discard.reject(new Error(`discard failed: ${testHarness.clipboardText}`));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole("dialog", { name: "Paste Java Class from Clipboard" })).toBeNull();
    expect(testHarness.refactorKitAdapter.discardPlan).toHaveBeenCalledOnce();
  });

  it("opens the Java Refactor dialog and disables preview when the operation is not advertised", async () => {
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.click(screen.getByRole("button", { name: "Refactor" }));
    await screen.findByRole("dialog", { name: "Refactor" });
    fireEvent.click(within(screen.getByText("Open Java Refactor…").closest("li")!).getByRole("button", { name: "Run" }));
    await screen.findByRole("dialog", { name: "Java Refactor" });
    expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(
      screen.getByText(/This operation is unavailable for the current RefactorKit context/),
    ).toBeDefined();
    expect(testHarness.refactorKitAdapter.previewRefactoring).not.toHaveBeenCalled();
    expect(testHarness.refactorKitAdapter.applyRefactoring).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("previews read-only, applies the exact reviewed Java plan, and rolls back when advertised and transaction-bound", async () => {
    enableGeneralJavaRefactoring();
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.click(screen.getByRole("button", { name: "Refactor" }));
    await screen.findByRole("dialog", { name: "Refactor" });
    fireEvent.click(within(screen.getByText("Open Java Refactor…").closest("li")!).getByRole("button", { name: "Run" }));
    await screen.findByRole("dialog", { name: "Java Refactor" });
    // Enter a real semantic target through the dialog inputs.
    fireEvent.change(screen.getByLabelText("Source path"), {
      target: { value: "src/main/java/example/A.java" },
    });
    fireEvent.change(screen.getByLabelText("Element identity"), {
      target: { value: "example.A" },
    });
    fireEvent.change(screen.getByLabelText("New name"), {
      target: { value: "Renamed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));

    await screen.findByText("Refactor example.A");
    const request = testHarness.refactorKitAdapter.previewRefactoring.mock.calls[0][0];
    expect(request).toMatchObject({
      operation: "rename-class",
      target: { kind: "class", identity: "example.A", path: "src/main/java/example/A.java" },
      authority: { workspaceId: "workspace-one", workspaceGeneration: expect.any(Number) },
    });

    const stopsBeforeApply = testHarness.nativeInvoke.mock.calls.filter(
      ([command]: [string]) => command === "stop_refactorkit_java_project_context",
    ).length;
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => {
      expect(testHarness.refactorKitAdapter.applyRefactoring).toHaveBeenCalledOnce();
    });
    const applyRequest = testHarness.refactorKitAdapter.applyRefactoring.mock.calls[0][0];
    expect(applyRequest).toEqual({
      planId: `plan-${request.requestId}`,
      operation: request.operation,
      target: request.target,
      authority: request.authority,
      selectionGeneration: request.selectionGeneration,
      requestId: request.requestId,
      changeIntent: { operation: "rename-class", newName: "Renamed" },
      approval: {
        approvalId: `desktop-java-refactor-approval-${request.requestId}`,
        approvedPlanId: `plan-${request.requestId}`,
        approvedAt: expect.any(String),
      },
    });
    await waitFor(() => {
      expect(screen.getByText("tx-java-refactor-1")).toBeDefined();
      expect(document.body.textContent).toContain("applied successfully");
    });
    await waitFor(() => {
      expect(
        testHarness.nativeInvoke.mock.calls.filter(
          ([command]: [string]) => command === "stop_refactorkit_java_project_context",
        ),
      ).toHaveLength(stopsBeforeApply);
    });

    fireEvent.click(screen.getByRole("button", { name: "Rollback" }));
    await waitFor(() => {
      expect(testHarness.refactorKitAdapter.rollbackRefactoring).toHaveBeenCalledOnce();
      expect(screen.getByText(/rolled back/)).toBeDefined();
    });
    expect(testHarness.refactorKitAdapter.rollbackRefactoring.mock.calls[0][0]).toMatchObject({
      transactionId: "tx-java-refactor-1",
      operation: "rename-class",
      authority: request.authority,
    });
    expect(testHarness.refactorKitAdapter.discardRefactoring).not.toHaveBeenCalled();
  });

  it("discards the retained Java refactor plan on cancel without applying", async () => {
    enableGeneralJavaRefactoring();
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.click(screen.getByRole("button", { name: "Refactor" }));
    await screen.findByRole("dialog", { name: "Refactor" });
    fireEvent.click(within(screen.getByText("Open Java Refactor…").closest("li")!).getByRole("button", { name: "Run" }));
    await screen.findByRole("dialog", { name: "Java Refactor" });
    fireEvent.change(screen.getByLabelText("Source path"), {
      target: { value: "src/main/java/example/A.java" },
    });
    fireEvent.change(screen.getByLabelText("Element identity"), {
      target: { value: "example.A" },
    });
    fireEvent.change(screen.getByLabelText("New name"), {
      target: { value: "Renamed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByText("Refactor example.A");
    const previewRequest = testHarness.refactorKitAdapter.previewRefactoring.mock.calls[0][0];

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Java Refactor" })).toBeNull();
    expect(testHarness.refactorKitAdapter.discardRefactoring).toHaveBeenCalledOnce();
    expect(testHarness.refactorKitAdapter.discardRefactoring.mock.calls[0][0]).toEqual({
      planId: `plan-${previewRequest.requestId}`,
      workspaceId: previewRequest.authority.workspaceId,
      workspaceGeneration: previewRequest.authority.workspaceGeneration,
      selectionGeneration: previewRequest.selectionGeneration,
      requestId: previewRequest.requestId,
    });
    expect(testHarness.refactorKitAdapter.applyRefactoring).not.toHaveBeenCalled();
    expect(testHarness.refactorKitAdapter.rollbackRefactoring).not.toHaveBeenCalled();
  });

  it("opens Settings on the AI Agents section with the mocked Pi adapter data", async () => {
    const { App } = await import("../App");

    render(<App />);

    await waitFor(() => {
      expect(testHarness.aiAgentAdapter.getSettings).toHaveBeenCalled();
      expect(testHarness.aiAgentAdapter.getStatus).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "Settings" })).toBeDefined();
      expect(screen.getByRole("tab", { name: /AI Agents/i }).getAttribute("aria-selected")).toBe(
        "true",
      );
    });

    const panel = screen.getByTestId("SettingsPanel");
    expect(panel.dataset.statusAvailability).toBe("not-installed");
    expect(panel.dataset.hasRefresh).toBe("true");
    expect(panel.dataset.hasSave).toBe("true");
    expect(panel.dataset.hasInstall).toBe("true");
    expect(testHarness.aiAgentAdapter.getSettings).toHaveBeenCalledTimes(2);
  });

  it("keeps the active left activity and terminal available while the Agent dock is open", async () => {
    const { App } = await import("../App");

    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    const filesTab = screen.getByRole("tab", { name: "Files" });
    const agentToggle = screen.getByRole("button", { name: "Agent" });
    expect(filesTab.getAttribute("aria-selected")).toBe("true");
    expect(agentToggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByTestId("FileTree")).toBeDefined();
    expect(screen.getByRole("region", { name: "Workspace terminal" })).toBeDefined();
    expect(screen.queryByRole("tab", { name: "AI Agent" })).toBeNull();

    fireEvent.click(agentToggle);
    await waitFor(() => {
      expect(screen.getByTestId("PiWorkspaceAgentScreen").dataset.workspaceId).toBe(
        "workspace-one",
      );
      expect(testHarness.piWorkspaceAgentAdapter.attach).toHaveBeenCalledOnce();
    });
    expect(screen.getByText("Native Pi TUI")).toBeDefined();
    expect(screen.getByRole("region", { name: "Workspace terminal" })).toBeDefined();

    expect(agentToggle.getAttribute("aria-expanded")).toBe("true");
    expect(filesTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("FileTree")).toBeDefined();
    const dock = screen.getByTestId("RightSidebar");
    fireEvent.click(screen.getByRole("tab", { name: "Search" }));
    expect(dock).toBe(screen.getByTestId("RightSidebar"));
    fireEvent.click(filesTab);
    expect(dock).toBe(screen.getByTestId("RightSidebar"));
    expect(testHarness.piWorkspaceAgentAdapter.detach).not.toHaveBeenCalled();

    fireEvent.click(agentToggle);
    await waitFor(() => expect(testHarness.piWorkspaceAgentAdapter.detach).toHaveBeenCalledOnce());
    expect(dock.hidden).toBe(true);
    expect(screen.getByTestId("RightSidebar")).toBe(dock);
    expect(screen.queryByTestId("PiWorkspaceAgentScreen")).toBeNull();
    expect(screen.getByTestId("FileTree")).toBeDefined();
  });

  it("keeps the most recently selected Pi change when an earlier hunk validates late", async () => {
    const first = createDeferred<{
      kind: "ok"; opened: { path: string; startLine: number; endLine: number };
    }>();
    testHarness.openAgentRange.mockReturnValueOnce(first.promise);
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");
    fireEvent.click(screen.getByRole("button", { name: "Agent" }));

    fireEvent.click(await screen.findByRole("button", { name: "Open first hunk" }));
    expect(testHarness.openAgentRange).toHaveBeenCalledWith({ path: "src/First.ts", startLine: 2, endLine: 4 });
    fireEvent.click(screen.getByRole("button", { name: "Open second changed file" }));
    await waitFor(() => expect(screen.getByTestId("Editor").dataset.filePath).toBe("src/Second.ts"));

    await act(async () => first.resolve({
      kind: "ok", opened: { path: "/workspace/one/src/First.ts", startLine: 2, endLine: 4 },
    }));
    expect(screen.getByTestId("Editor").dataset.filePath).toBe("src/Second.ts");
    expect(testHarness.editorViewModel.openFile).not.toHaveBeenCalledWith("src/First.ts");
  });

  it("retires a pending Pi hunk when the Agent dock closes", async () => {
    const pending = createDeferred<{
      kind: "ok"; opened: { path: string; startLine: number; endLine: number };
    }>();
    testHarness.openAgentRange.mockReturnValueOnce(pending.promise);
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open first hunk" }));
    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    await waitFor(() => expect(testHarness.piWorkspaceAgentAdapter.detach).toHaveBeenCalledOnce());
    await act(async () => pending.resolve({
      kind: "ok", opened: { path: "/workspace/one/src/First.ts", startLine: 2, endLine: 4 },
    }));

    expect(testHarness.openAgentRange).toHaveBeenCalledOnce();
    expect(testHarness.editorViewModel.openFile).not.toHaveBeenCalledWith("src/First.ts");
  });

  it("opens Java Run from the command palette", async () => {
    testHarness.panelState.layout.visibility.leftSidebar.visible = false;
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    const command = testHarness.latestCommandPaletteCommands.find(
      (item: { id: string }) => item.id === "java.execution.open",
    );
    if (!command) throw new Error("Java Run command is unavailable.");
    expect(command).toMatchObject({ id: "java.execution.open", label: "Open Java Run" });
    act(() => command.run());

    expect(testHarness.panelState.setVisibility).toHaveBeenCalledWith("leftSidebar", true);
    await waitFor(() => {
      expect(testHarness.latestPanelLayoutProps.activeActivity).toBe("java-execution");
    });
  });

  it.each([
    ["Launcher.kt", true],
    ["Tool.kts", false],
  ])("routes F5 from %s according to its JVM editor scope", async (file, opensJavaRun) => {
    const path = `src/${file}`;
    testHarness.useRealEditor = true;
    testHarness.savedEditorContents = {
      [path]: { filePath: path, content: "fun main() {}", language: "kotlin" },
    };
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");
    await act(async () => { await testHarness.editorViewModel.openFile(path); });
    expect(testHarness.latestPanelLayoutProps.activeActivity).toBe("explorer");
    expect(fireEvent.keyDown(window, { key: "F5" })).toBe(!opensJavaRun);
    if (opensJavaRun) {
      await waitFor(() => {
        expect(testHarness.latestPanelLayoutProps.activeActivity).toBe("java-execution");
      });
    } else {
      expect(testHarness.latestPanelLayoutProps.activeActivity).toBe("explorer");
    }
  });

  it("opens Git from the palette without invoking Git before explicit trust", async () => {
    testHarness.panelState.layout.visibility.leftSidebar.visible = false;
    const { App } = await import("../App"); render(<App />);
    await screen.findByText("Workspace: Workspace One");
    const command = testHarness.latestCommandPaletteCommands.find((item: { id: string }) => item.id === "git.open-source-control");
    expect(command).toBeDefined(); act(() => command.run());
    expect(testHarness.panelState.setVisibility).toHaveBeenCalledWith("leftSidebar", true);
    expect(await screen.findByRole("region", { name: "Git source control" })).toBeDefined();
    expect((screen.getByRole("button", { name: "Refresh Git" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /I trust this repository/ }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
    expect(await screen.findByText("No changed files in this workspace.")).toBeDefined();
  });

  it("opens Java Structure from the palette and exposes its source synchronization requirement", async () => {
    testHarness.panelState.layout.visibility.leftSidebar.visible = false;
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");
    const command = testHarness.latestCommandPaletteCommands.find((item: { id: string }) => item.id === "java.show-file-structure");
    expect(command).toBeDefined();
    act(() => command.run());
    expect(testHarness.panelState.setVisibility).toHaveBeenCalledWith("leftSidebar", true);
    expect(await screen.findByRole("region", { name: "File structure" })).toBeDefined();
    expect(screen.getByText("Structure is unavailable for the active file.")).toBeDefined();
    expect(testHarness.latestPanelLayoutProps.activeActivity).toBe("structure");
  });

  it("offers Go to File from the command palette and opens the native quick-open dialog with Ctrl+P", async () => {
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    const command = testHarness.latestCommandPaletteCommands.find(
      (item: { id: string }) => item.id === "workspace.go-to-file",
    );
    if (!command) throw new Error("Go to File command is unavailable.");
    expect(command).toMatchObject({ id: "workspace.go-to-file", label: "Go to File" });
    act(() => command.run());
    expect(await screen.findByRole("dialog", { name: "Go to File" })).toBeDefined();
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Search workspace files" }), {
      key: "Escape",
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Go to File" })).toBeNull());

    const event = new KeyboardEvent("keydown", {
      key: "p",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => window.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(await screen.findByRole("dialog", { name: "Go to File" })).toBeDefined();
  });

  it("opens and focuses Java workspace-symbol search with Ctrl/Command+T", async () => {
    testHarness.panelState.layout.visibility.leftSidebar.visible = false;
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    const event = new KeyboardEvent("keydown", {
      key: "t",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => window.dispatchEvent(event));

    expect(event.defaultPrevented).toBe(true);
    expect(testHarness.panelState.setVisibility).toHaveBeenCalledWith("leftSidebar", true);
    await waitFor(() => {
      expect(testHarness.latestPanelLayoutProps.activeActivity).toBe("java-intelligence");
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.symbolSearchFocus).toBe("1");
    });
  });

  it("opens and focuses Java project text search with Ctrl/Command+Shift+F", async () => {
    testHarness.panelState.layout.visibility.leftSidebar.visible = false;
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    const event = new KeyboardEvent("keydown", {
      key: "f",
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => window.dispatchEvent(event));

    expect(event.defaultPrevented).toBe(true);
    expect(testHarness.panelState.setVisibility).toHaveBeenCalledWith("leftSidebar", true);
    await waitFor(() => {
      expect(testHarness.latestPanelLayoutProps.activeActivity).toBe("java-project-model");
      expect(document.activeElement).toBe(screen.getByPlaceholderText("Text to find in project"));
    });

    const searchInput = screen.getByPlaceholderText("Text to find in project");
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    fireEvent.click(screen.getByRole("tab", { name: "Project" }));
    expect(document.activeElement).not.toBe(searchInput);
  });

  it.each([
    ["generic workspace", [], null],
    [
      "weak convention evidence",
      [
        {
          evidenceKind: "x2proj",
          moduleRoot: "MyMod",
          relativePath: "MyMod/MyMod.x2proj",
        },
      ],
      null,
    ],
    ["scanner error", [], new Error("private native scanner detail")],
  ])("keeps %s contribution-free", async (_label, observations, scanError) => {
    testHarness.xcom2ModuleScanObservations = observations;
    testHarness.xcom2ModuleScanError = scanError;
    const consoleError = scanError
      ? vi.spyOn(console, "error").mockImplementation(() => undefined)
      : null;
    const { App } = await import("../App");

    render(<App />);

    await waitFor(() =>
      expect(testHarness.xcom2ModuleScannerAdapter.scan).toHaveBeenCalledTimes(1),
    );
    await waitFor(() => {
      expect(
        testHarness.latestPanelLayoutProps.activityContributions.map(
          (candidate: any) => candidate.id,
        ),
      ).toEqual(["java-execution", "java-project-model"]);
    });
    expect(Object.isFrozen(testHarness.latestPanelLayoutProps.activityContributions)).toBe(true);
    expect(testHarness.latestSettingsPanelDiagnosticPresentation).toBeNull();
    expect(screen.queryByRole("tab", { name: "XCOM 2 Project" })).toBeNull();
    expect(screen.queryByTestId("Xcom2ProjectRecognitionPanel")).toBeNull();
    consoleError?.mockRestore();
  });

  it("composes configured-only activation as one accessible immutable project contribution with exact project props", async () => {
    testHarness.xcom2ModuleConfiguration = {
      version: 1,
      target: "wotc",
      moduleRoots: ["ConfiguredMod"],
    };
    const { App } = await import("../App");

    render(<App />);

    const xcomActivity = await screen.findByRole("tab", { name: "XCOM 2 Project" });
    expect(testHarness.xcom2ModuleScannerAdapter.scan).toHaveBeenCalledTimes(1);
    expect(testHarness.xcom2ModuleConfigurationAdapter.read).toHaveBeenCalledTimes(1);
    expect(xcomActivity.getAttribute("aria-selected")).toBe("false");
    expect(screen.getByTestId("PanelLayout").dataset.activeActivity).toBe("explorer");
    expect(screen.queryByTestId("Xcom2ProjectRecognitionPanel")).toBeNull();

    const contributions = testHarness.latestPanelLayoutProps.activityContributions;
    expect(contributions).toHaveLength(3);
    expect(Object.isFrozen(contributions)).toBe(true);
    expect(Object.isFrozen(contributions[0])).toBe(true);
    expect(contributions.map((candidate: any) => candidate.id)).toEqual([
      "xcom2-project",
      "java-execution",
      "java-project-model",
    ]);
    expect(contributions[0]).toMatchObject({
      id: "xcom2-project",
      label: "XCOM 2 Project",
      title: "XCOM 2 Project",
    });
    const props = contributions[0].content.props;
    expect(props.snapshot).toBe(props.recognitionSnapshot);
    expect(props.snapshot).toEqual({
      workspaceId: "workspace-one",
      workspaceGeneration: 1,
      scanId: "xcom2-module-scan:1",
      scanGeneration: 1,
      completeness: "complete",
      state: "inactive",
      confidence: "none",
      decisions: [],
      issues: [],
      limits: { maximumDepth: 8, maximumEncounteredEntries: 20_000 },
    });
    expect(props.activeDecisions).toEqual([]);
    expect(props.projectSnapshot).toEqual({
      workspaceId: "workspace-one",
      workspaceGeneration: 1,
      activationGeneration: 1,
      configurationReadId: "xcom2-configuration-read:1",
      scanId: "xcom2-module-scan:1",
      scanGeneration: 1,
      state: "active",
      recognitionConfidence: "none",
      decisions: [
        {
          moduleRoot: "ConfiguredMod",
          state: "active",
          source: "configured",
          activationConfidence: "explicit",
          recognitionConfidence: "none",
          reasons: [{ kind: "configuration", target: "wotc" }],
        },
      ],
    });
    expect(props.activeProjectDecisions).toEqual(props.projectSnapshot.decisions);
    expect(props.diagnosticPresentation).toBeNull();

    fireEvent.click(xcomActivity);
    const panel = screen.getByTestId("Xcom2ProjectRecognitionPanel");
    expect(panel.getAttribute("aria-label")).toBe("XCOM 2 Project");
    expect(panel.dataset).toMatchObject({ workspace: "workspace-one", activeCount: "1" });
    expect(screen.getByText("ConfiguredMod")).toBeDefined();
    expect(testHarness.latestXcom2ProjectRecognitionPanelProps).toEqual(props);
  });

  it("composes one immutable active project contribution without automatically opening it", async () => {
    testHarness.xcom2ModuleScanObservations = [
      {
        evidenceKind: "x2proj",
        moduleRoot: "MyMod",
        relativePath: "MyMod/MyMod.x2proj",
      },
      {
        evidenceKind: "xcommod",
        moduleRoot: "MyMod",
        relativePath: "MyMod/MyMod.xcommod",
      },
    ];
    const { App } = await import("../App");

    render(<App />);

    const xcomActivity = await screen.findByRole("tab", { name: "XCOM 2 Project" });
    expect(screen.getByTestId("PanelLayout").dataset.activeActivity).toBe("explorer");
    expect(xcomActivity.getAttribute("aria-selected")).toBe("false");
    expect(screen.queryByTestId("Xcom2ProjectRecognitionPanel")).toBeNull();

    const contributions = testHarness.latestPanelLayoutProps.activityContributions;
    expect(contributions).toHaveLength(3);
    expect(Object.isFrozen(contributions)).toBe(true);
    expect(Object.isFrozen(contributions[0])).toBe(true);
    expect(contributions.map((candidate: any) => candidate.id)).toEqual([
      "xcom2-project",
      "java-execution",
      "java-project-model",
    ]);
    expect(contributions[0]).toMatchObject({
      id: "xcom2-project",
      label: "XCOM 2 Project",
      title: "XCOM 2 Project",
    });
    expect(xcomActivity.title).toBe("XCOM 2 Project");

    const searchActivity = screen.getByRole("tab", { name: "Search" });
    searchActivity.focus();
    fireEvent.keyDown(searchActivity, { key: "ArrowRight" });
    expect(screen.getByTestId("PanelLayout").dataset.activeActivity).toBe("xcom2-project");
    expect(xcomActivity.getAttribute("aria-selected")).toBe("true");
    const recognitionPanel = screen.getByTestId("Xcom2ProjectRecognitionPanel");
    expect(recognitionPanel.getAttribute("aria-label")).toBe("XCOM 2 Project");
    expect(recognitionPanel.dataset).toMatchObject({
      workspace: "workspace-one",
      activeCount: "1",
    });
    expect(testHarness.latestXcom2ProjectRecognitionPanelProps.snapshot).toBe(
      contributions[0].content.props.snapshot,
    );
    expect(testHarness.latestXcom2ProjectRecognitionPanelProps.activeDecisions).toBe(
      contributions[0].content.props.activeDecisions,
    );
    expect(testHarness.latestXcom2ProjectRecognitionPanelProps.snapshot).toMatchObject({
      workspaceId: "workspace-one",
      state: "active",
      confidence: "high",
    });
    expect(testHarness.latestXcom2ProjectRecognitionPanelProps.activeDecisions).toEqual([
      {
        moduleRoot: "MyMod",
        state: "active",
        confidence: "high",
        reasons: [
          { evidenceKind: "x2proj", relativePath: "MyMod/MyMod.x2proj" },
          { evidenceKind: "xcommod", relativePath: "MyMod/MyMod.xcommod" },
        ],
      },
    ]);
    expect(testHarness.latestXcom2ProjectRecognitionPanelProps.recognitionSnapshot).toBe(
      testHarness.latestXcom2ProjectRecognitionPanelProps.snapshot,
    );
    expect(testHarness.latestXcom2ProjectRecognitionPanelProps.projectSnapshot).toMatchObject({
      workspaceId: "workspace-one",
      state: "active",
      recognitionConfidence: "high",
    });
    expect(testHarness.latestXcom2ProjectRecognitionPanelProps.activeProjectDecisions).toEqual([
      {
        moduleRoot: "MyMod",
        state: "active",
        source: "recognized",
        activationConfidence: "high",
        recognitionConfidence: "high",
        reasons: [
          { kind: "recognition", evidenceKind: "x2proj", relativePath: "MyMod/MyMod.x2proj" },
          {
            kind: "recognition",
            evidenceKind: "xcommod",
            relativePath: "MyMod/MyMod.xcommod",
          },
        ],
      },
    ]);

    const bottomTabList = screen.getByRole("tablist", { name: "Bottom panel tabs" });
    expect(
      within(bottomTabList)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Terminal", "HTTP Client", "Database"]);
    for (const label of ["XCOM 2 Project", "Build", "Problems", "Logs", "Language"]) {
      expect(within(bottomTabList).queryByRole("tab", { name: label })).toBeNull();
    }
  });

  it("wires one metadata-only build recipe contribution to the current active module", async () => {
    testHarness.xcom2ModuleScanObservations = [
      {
        evidenceKind: "x2proj",
        moduleRoot: "MyMod",
        relativePath: "MyMod/MyMod.x2proj",
      },
      {
        evidenceKind: "xcommod",
        moduleRoot: "MyMod",
        relativePath: "MyMod/MyMod.xcommod",
      },
    ];
    const { App } = await import("../App");
    render(<App />);

    await screen.findByRole("tab", { name: "XCOM 2 Project" });
    const contribution =
      testHarness.latestPanelLayoutProps.activityContributions[0].content.props
        .buildRecipeContribution;
    expect(contribution).toMatchObject({
      moduleRoot: "MyMod",
      viewState: { kind: "idle" },
    });
    expect(testHarness.xcom2ProjectBuildRecipeInspectionAdapter.inspect).not.toHaveBeenCalled();
    expect(Object.keys(testHarness.xcom2ProjectBuildRecipeInspectionAdapter)).toEqual(["inspect"]);

    await act(() => contribution.onOpenReview());

    expect(
      testHarness.xcom2ProjectBuildRecipeInspectionAdapter.inspect,
    ).toHaveBeenCalledExactlyOnceWith({
      workspaceId: "workspace-one",
      generation: 1,
      moduleRoot: "MyMod",
    });
    expect(
      testHarness.latestPanelLayoutProps.activityContributions[0].content.props
        .buildRecipeContribution.viewState,
    ).toEqual({ kind: "error", code: "inspection-failed" });
  });

  it("renders combined configured and recognized activation from the joint project decision", async () => {
    testHarness.xcom2ModuleConfiguration = {
      version: 1,
      target: "wotc",
      moduleRoots: ["MyMod"],
    };
    testHarness.xcom2ModuleScanObservations = [
      {
        evidenceKind: "x2proj",
        moduleRoot: "MyMod",
        relativePath: "MyMod/MyMod.x2proj",
      },
      {
        evidenceKind: "xcommod",
        moduleRoot: "MyMod",
        relativePath: "MyMod/MyMod.xcommod",
      },
    ];
    const { App } = await import("../App");
    render(<App />);

    const xcomActivity = await screen.findByRole("tab", { name: "XCOM 2 Project" });
    fireEvent.click(xcomActivity);

    expect(testHarness.latestXcom2ProjectRecognitionPanelProps.activeProjectDecisions).toEqual([
      {
        moduleRoot: "MyMod",
        state: "active",
        source: "configured-and-recognized",
        activationConfidence: "explicit",
        recognitionConfidence: "high",
        reasons: [
          { kind: "configuration", target: "wotc" },
          { kind: "recognition", evidenceKind: "x2proj", relativePath: "MyMod/MyMod.x2proj" },
          {
            kind: "recognition",
            evidenceKind: "xcommod",
            relativePath: "MyMod/MyMod.xcommod",
          },
        ],
      },
    ]);
    expect(testHarness.latestXcom2ProjectRecognitionPanelProps.projectSnapshot).toMatchObject({
      state: "active",
      recognitionConfidence: "high",
    });
    expect(screen.getByText("MyMod")).toBeDefined();
  });

  it("presents an invalid-only configuration safely in Settings without creating activity", async () => {
    testHarness.xcom2ModuleConfigurationStopCode = "configuration-invalid-json";
    testHarness.xcom2ModuleConfigurationStoppedExtras = {
      path: "/private/workspace/.ide/xcom2.json",
      content: "PRIVATE_CONFIGURATION_CONTENT",
      cause: "PRIVATE_PARSER_CAUSE",
      result: "PRIVATE_NATIVE_RESULT",
    };
    const { App } = await import("../App");
    render(<App />);

    await waitFor(() => {
      expect(testHarness.xcom2ModuleScannerAdapter.scan).toHaveBeenCalledTimes(1);
      expect(testHarness.xcom2ModuleConfigurationAdapter.read).toHaveBeenCalledTimes(1);
    });
    expect(
      testHarness.latestPanelLayoutProps.activityContributions.map(
        (candidate: any) => candidate.id,
      ),
    ).toEqual(["java-execution", "java-project-model"]);
    expect(Object.isFrozen(testHarness.latestPanelLayoutProps.activityContributions)).toBe(true);
    expect(screen.queryByRole("tab", { name: "XCOM 2 Project" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Workspace" }));

    const warning = screen.getByRole("alert");
    expect(warning.textContent).toContain("XCOM 2 project configuration needs attention");
    expect(warning.textContent).toContain("Project file: .ide/xcom2.json");
    expect(warning.textContent).toContain("not valid JSON");
    expect(warning.textContent).toContain("Correct the JSON syntax");
    expect(warning.textContent).toContain("configuration-invalid-json");
    expect(testHarness.latestSettingsPanelConfigurationChecking).toBe(false);
    expect(JSON.stringify(testHarness.latestSettingsPanelDiagnosticPresentation)).not.toMatch(
      /PRIVATE_|\/private\//u,
    );
    expect(document.body.textContent).not.toMatch(/PRIVATE_|\/private\//u);
  });

  it("keeps strong Option A recognized activity and mirrors one safe diagnostic object without configured authority", async () => {
    testHarness.xcom2ModuleConfigurationStopCode = "configuration-invalid-json";
    testHarness.xcom2ModuleConfigurationStoppedExtras = {
      path: "/private/workspace/.ide/xcom2.json",
      content: "PRIVATE_CONFIGURATION_CONTENT",
      cause: "PRIVATE_PARSER_CAUSE",
      result: "PRIVATE_NATIVE_RESULT",
    };
    testHarness.xcom2ModuleScanObservations = [
      {
        evidenceKind: "x2proj",
        moduleRoot: "MyMod",
        relativePath: "MyMod/MyMod.x2proj",
      },
      {
        evidenceKind: "xcommod",
        moduleRoot: "MyMod",
        relativePath: "MyMod/MyMod.xcommod",
      },
    ];
    const { App } = await import("../App");
    render(<App />);

    fireEvent.click(await screen.findByRole("tab", { name: "XCOM 2 Project" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Workspace" }));

    const recognitionProps = testHarness.latestXcom2ProjectRecognitionPanelProps;
    expect(recognitionProps.activeProjectDecisions).toEqual([
      {
        moduleRoot: "MyMod",
        state: "active",
        source: "recognized",
        activationConfidence: "high",
        recognitionConfidence: "high",
        reasons: [
          { kind: "recognition", evidenceKind: "x2proj", relativePath: "MyMod/MyMod.x2proj" },
          {
            kind: "recognition",
            evidenceKind: "xcommod",
            relativePath: "MyMod/MyMod.xcommod",
          },
        ],
      },
    ]);
    expect(recognitionProps.projectSnapshot.diagnostic).toEqual({
      code: "configuration-invalid-json",
    });
    expect(recognitionProps.diagnosticPresentation).toBe(
      testHarness.latestSettingsPanelDiagnosticPresentation,
    );
    expect(Object.isFrozen(recognitionProps.diagnosticPresentation)).toBe(true);
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    for (const warning of screen.getAllByRole("alert")) {
      expect(warning.textContent).toContain("XCOM 2 project configuration needs attention");
      expect(warning.textContent).toContain("configuration-invalid-json");
    }
    expect(JSON.stringify(recognitionProps)).not.toMatch(/PRIVATE_|\/private\//u);
    expect(document.body.textContent).not.toMatch(/PRIVATE_|\/private\//u);
  });

  it("synchronously replaces an old warning with checking, then clears it for valid configured activity", async () => {
    testHarness.xcom2ModuleConfigurationStopCode = "configuration-invalid-json";
    const { App } = await import("../App");
    render(<App />);

    await waitFor(() =>
      expect(testHarness.xcom2ModuleConfigurationAdapter.read).toHaveBeenCalledTimes(1),
    );
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Workspace" }));
    expect(screen.getByRole("alert").textContent).toContain("not valid JSON");

    const gate = createDeferred<void>();
    testHarness.xcom2ModuleConfigurationGate = gate.promise;
    testHarness.xcom2ModuleConfigurationStopCode = null;
    testHarness.xcom2ModuleConfiguration = {
      version: 1,
      target: "wotc",
      moduleRoots: ["ConfiguredMod"],
    };
    fireEvent.click(screen.getByRole("button", { name: "Refresh workspace" }));

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Checking XCOM 2 project configuration…")).toBeDefined();
    expect(testHarness.latestSettingsPanelConfigurationChecking).toBe(true);
    expect(testHarness.latestSettingsPanelDiagnosticPresentation).toBeNull();
    expect(
      testHarness.latestPanelLayoutProps.activityContributions.map(
        (candidate: any) => candidate.id,
      ),
    ).toEqual(["java-execution", "java-project-model"]);

    await act(async () => {
      gate.resolve();
    });
    await screen.findByRole("tab", { name: "XCOM 2 Project" });
    expect(screen.queryByText("Checking XCOM 2 project configuration…")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(testHarness.latestSettingsPanelConfigurationChecking).toBe(false);
    expect(testHarness.latestSettingsPanelDiagnosticPresentation).toBeNull();
    expect(testHarness.latestPanelLayoutProps.activityContributions[0].content.props).toMatchObject(
      { diagnosticPresentation: null },
    );
    expect(
      testHarness.latestPanelLayoutProps.activityContributions[0].content.props
        .activeProjectDecisions,
    ).toEqual([expect.objectContaining({ moduleRoot: "ConfiguredMod", source: "configured" })]);
  });

  it("revokes configured activation synchronously on refresh, restores it explicitly, and never renders stale project props", async () => {
    testHarness.xcom2ModuleConfiguration = {
      version: 1,
      target: "wotc",
      moduleRoots: ["ConfiguredMod"],
    };
    const { App } = await import("../App");
    render(<App />);

    fireEvent.click(await screen.findByRole("tab", { name: "XCOM 2 Project" }));
    expect(screen.getByTestId("PanelLayout").dataset.activeActivity).toBe("xcom2-project");
    expect(screen.getByText("ConfiguredMod")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    testHarness.xcom2ModuleConfiguration = null;
    fireEvent.click(await screen.findByRole("button", { name: "Refresh workspace" }));

    expect(screen.queryByRole("tab", { name: "XCOM 2 Project" })).toBeNull();
    expect(screen.queryByTestId("Xcom2ProjectRecognitionPanel")).toBeNull();
    expect(screen.getByTestId("PanelLayout").dataset.activeActivity).toBe("explorer");
    await waitFor(() => {
      expect(testHarness.xcom2ModuleConfigurationAdapter.read).toHaveBeenCalledTimes(2);
      expect(
        testHarness.latestPanelLayoutProps.activityContributions.map(
          (candidate: any) => candidate.id,
        ),
      ).toEqual(["java-execution", "java-project-model"]);
    });

    testHarness.xcom2ModuleConfiguration = {
      version: 1,
      target: "wotc",
      moduleRoots: ["ConfiguredMod"],
    };
    fireEvent.click(screen.getByRole("button", { name: "Refresh workspace" }));

    const restoredActivity = await screen.findByRole("tab", { name: "XCOM 2 Project" });
    expect(restoredActivity.getAttribute("aria-selected")).toBe("false");
    expect(screen.getByTestId("PanelLayout").dataset.activeActivity).toBe("explorer");
    expect(screen.queryByTestId("Xcom2ProjectRecognitionPanel")).toBeNull();
    const restoredProps = testHarness.latestPanelLayoutProps.activityContributions[0].content.props;
    expect(restoredProps.projectSnapshot).toMatchObject({
      activationGeneration: 3,
      configurationReadId: "xcom2-configuration-read:3",
      scanGeneration: 3,
      scanId: "xcom2-module-scan:3",
      state: "active",
    });
    expect(restoredProps.activeProjectDecisions).toEqual([
      expect.objectContaining({ moduleRoot: "ConfiguredMod", source: "configured" }),
    ]);
    expect(JSON.stringify(restoredProps)).not.toContain("xcom2-configuration-read:1");
  });

  it("revokes a selected project contribution at switch start and does not reselect it", async () => {
    testHarness.xcom2ModuleScanObservations = [
      {
        evidenceKind: "x2proj",
        moduleRoot: "MyMod",
        relativePath: "MyMod/MyMod.x2proj",
      },
      {
        evidenceKind: "xcommod",
        moduleRoot: "MyMod",
        relativePath: "MyMod/MyMod.xcommod",
      },
    ];
    const switchResult = createDeferred<any>();
    testHarness.workspaceAdapter.switchWorkspace.mockReturnValueOnce(switchResult.promise);
    const { App } = await import("../App");
    render(<App />);

    fireEvent.click(await screen.findByRole("tab", { name: "XCOM 2 Project" }));
    expect(screen.getByTestId("PanelLayout").dataset.activeActivity).toBe("xcom2-project");

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Switch to Workspace Two in Settings" }),
    );

    await waitFor(() => {
      expect(screen.queryByRole("tab", { name: "XCOM 2 Project" })).toBeNull();
      expect(screen.getByTestId("PanelLayout").dataset.activeActivity).toBe("explorer");
    });
    expect(screen.queryByText("Workspace: Workspace Two")).toBeNull();
    expect(screen.getByText("Workspace: loading…").getAttribute("title")).toBe("/workspace/one");
    expect(testHarness.workspaceAdapter.switchWorkspace).toHaveBeenCalledWith("workspace-two");

    const nextWorkspace = testHarness.workspaceRegistry.workspaces[1];
    testHarness.workspaceInfo = nextWorkspace;
    testHarness.workspaceRegistry = {
      ...testHarness.workspaceRegistry,
      currentWorkspaceId: nextWorkspace.id,
    };
    switchResult.resolve(nextWorkspace);

    const restoredActivity = await screen.findByRole("tab", { name: "XCOM 2 Project" });
    await screen.findByText("Workspace: Workspace Two");
    expect(restoredActivity.getAttribute("aria-selected")).toBe("false");
    expect(screen.getByTestId("PanelLayout").dataset.activeActivity).toBe("explorer");
    expect(screen.queryByTestId("Xcom2ProjectRecognitionPanel")).toBeNull();
  });

  it("runs activation only for initial load, switch, and explicit workspace refresh", async () => {
    testHarness.xcom2ModuleScanObservations = [
      {
        evidenceKind: "x2proj",
        moduleRoot: "MyMod",
        relativePath: "MyMod/MyMod.x2proj",
      },
      {
        evidenceKind: "xcommod",
        moduleRoot: "MyMod",
        relativePath: "MyMod/MyMod.xcommod",
      },
    ];
    const { XCOM2_MODULE_SCAN_LIMITS } = await import("@ide/contracts");
    const { App } = await import("../App");
    render(<App />);

    await waitFor(() => {
      expect(testHarness.xcom2ModuleScannerAdapter.scan).toHaveBeenCalledTimes(1);
      expect(testHarness.xcom2ModuleConfigurationAdapter.read).toHaveBeenCalledTimes(1);
    });
    const initialRequest = testHarness.xcom2ModuleScannerAdapter.scan.mock.calls[0][0];
    expect(initialRequest).toEqual({
      workspaceId: "workspace-one",
      workspaceGeneration: 1,
      scanId: "xcom2-module-scan:1",
      scanGeneration: 1,
      limits: XCOM2_MODULE_SCAN_LIMITS,
    });
    expect(testHarness.xcom2SetupMonitorAdapter.getSnapshot).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Settings" })).toBeDefined());
    expect(testHarness.xcom2ModuleScannerAdapter.scan).toHaveBeenCalledTimes(1);
    expect(testHarness.xcom2ModuleConfigurationAdapter.read).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Refresh workspace" }));
    await waitFor(() => {
      expect(testHarness.xcom2ModuleScannerAdapter.scan).toHaveBeenCalledTimes(2);
      expect(testHarness.xcom2ModuleConfigurationAdapter.read).toHaveBeenCalledTimes(2);
    });
    expect(testHarness.xcom2ModuleConfigurationAdapter.read.mock.calls[1][0]).toEqual({
      workspaceId: "workspace-one",
      workspaceGeneration: 1,
      activationGeneration: 2,
      configurationReadId: "xcom2-configuration-read:2",
    });

    fireEvent.click(screen.getByRole("option", { name: /Workspace Two/ }));
    await waitFor(() =>
      expect(testHarness.xcom2ModuleScannerAdapter.scan).toHaveBeenCalledTimes(3),
    );
    expect(testHarness.xcom2ModuleScannerAdapter.scan.mock.calls[2][0]).toEqual({
      workspaceId: "workspace-two",
      workspaceGeneration: 2,
      scanId: "xcom2-module-scan:3",
      scanGeneration: 3,
      limits: XCOM2_MODULE_SCAN_LIMITS,
    });
    expect(screen.queryByRole("tab", { name: "XCOM 2 Modules" })).toBeNull();
  });

  it("keeps XCOM 2 out of bottom tabs and shows active setup progress in Settings", async () => {
    const { App } = await import("../App");
    render(<App />);

    expect(screen.getByRole("tab", { name: "Terminal" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.queryByRole("tab", { name: "XCOM 2" })).toBeNull();
    expect(testHarness.xcom2SetupMonitorAdapter.getSnapshot).not.toHaveBeenCalled();
    expect(testHarness.xcom2SetupAdapter.listTransactions).not.toHaveBeenCalled();
    expect(testHarness.xcom2SetupMonitorAdapter.subscribe).not.toHaveBeenCalled();
    expect(testHarness.xcom2SetupAdapter.subscribe).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "XCOM 2" }));

    await waitFor(() => {
      expect(screen.getByText("XCOM 2: downloading 50%")).toBeDefined();
      expect(
        screen.getByText("XCOM 2: War of the Chosen Development Tools: staging 25%"),
      ).toBeDefined();
    });
    expect(screen.getByText("Built-in · Experimental")).toBeDefined();
    expect(screen.getByText(/Currently non-removable/)).toBeDefined();
    expect(testHarness.xcom2SetupMonitorAdapter.getSnapshot).toHaveBeenCalledTimes(1);
    expect(testHarness.xcom2SetupAdapter.listTransactions).toHaveBeenCalledTimes(1);
    expect(testHarness.xcom2SetupMonitorAdapter.refresh).not.toHaveBeenCalled();
    expect(testHarness.xcom2SetupMonitorAdapter.subscribe).toHaveBeenCalledTimes(1);
    expect(testHarness.xcom2SetupAdapter.subscribe).toHaveBeenCalledTimes(1);
  });

  it("cancels both XCOM Settings lifecycles on close and creates one fresh lifecycle on reopen", async () => {
    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await waitFor(() =>
      expect(testHarness.xcom2SetupMonitorAdapter.getSnapshot).toHaveBeenCalledTimes(1),
    );
    await waitFor(() =>
      expect(testHarness.xcom2SetupAdapter.listTransactions).toHaveBeenCalledTimes(1),
    );
    expect(testHarness.xcom2SetupMonitorAdapter.subscribe).toHaveBeenCalledTimes(1);
    expect(testHarness.xcom2SetupAdapter.subscribe).toHaveBeenCalledTimes(1);
    expect(testHarness.xcom2SetupListeners.size).toBe(1);
    expect(testHarness.xcom2TransactionListeners.size).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    expect(testHarness.xcom2SetupListeners.size).toBe(0);
    expect(testHarness.xcom2TransactionListeners.size).toBe(0);
    const closedHistoryReads = testHarness.xcom2SetupAdapter.listTransactions.mock.calls.length;
    act(() => {
      for (let interval = 1; interval <= 5; interval += 1) {
        testHarness.emitXcom2SetupEvent({
          type: "snapshot",
          cause: "poll",
          sequence: interval,
          snapshot: { ...testHarness.xcom2SetupSnapshot, generation: interval + 1 },
        });
        testHarness.emitXcom2TransactionEvent({
          transactionId: "tx-closed",
          sequence: interval,
          occurredAt: "2026-07-16T00:00:00.000Z",
          kind: "operation-progress",
          state: "applying",
          terminal: false,
        });
      }
    });
    expect(testHarness.xcom2SetupAdapter.listTransactions).toHaveBeenCalledTimes(
      closedHistoryReads,
    );

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await waitFor(() =>
      expect(testHarness.xcom2SetupMonitorAdapter.getSnapshot).toHaveBeenCalledTimes(2),
    );
    await waitFor(() =>
      expect(testHarness.xcom2SetupAdapter.listTransactions).toHaveBeenCalledTimes(2),
    );
    expect(testHarness.xcom2SetupMonitorAdapter.subscribe).toHaveBeenCalledTimes(2);
    expect(testHarness.xcom2SetupAdapter.subscribe).toHaveBeenCalledTimes(2);
    expect(testHarness.xcom2SetupListeners.size).toBe(1);
    expect(testHarness.xcom2TransactionListeners.size).toBe(1);
    expect(testHarness.xcom2SetupMonitorAdapter.refresh).not.toHaveBeenCalled();
  });

  it("creates a dry-run waiting plan from Settings", async () => {
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "XCOM 2" }));
    await screen.findByText("XCOM 2: downloading 50%");

    fireEvent.click(screen.getByRole("button", { name: "Plan Setup" }));

    await waitFor(() => {
      expect(screen.getByTestId("Xcom2SetupPanel").dataset.planState).toBe("waiting-for-download");
    });
    expect(testHarness.xcom2SetupMonitorAdapter.refresh).not.toHaveBeenCalled();
  });

  it("applies live XCOM 2 events and refreshes through Settings", async () => {
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "XCOM 2" }));
    await screen.findByText("XCOM 2: downloading 50%");

    const updated = {
      ...testHarness.xcom2SetupSnapshot,
      generation: 2,
      products: testHarness.xcom2SetupSnapshot.products.map((product: any) =>
        product.product.appId === 268500
          ? { ...product, lifecycle: "verifying", downloadPercentage: 100 }
          : product,
      ),
      overallState: "verifying",
    };
    act(() => {
      testHarness.emitXcom2SetupEvent({
        type: "snapshot",
        cause: "poll",
        sequence: 1,
        snapshot: updated,
      });
    });
    expect(await screen.findByText("XCOM 2: verifying 100%")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Refresh now" }));
    await waitFor(() =>
      expect(testHarness.xcom2SetupMonitorAdapter.refresh).toHaveBeenCalledTimes(1),
    );
    expect(testHarness.aiAgentAdapter.sendPrompt).not.toHaveBeenCalled();
  });

  it("keeps Settings XCOM state safe from stale workspace events", async () => {
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "XCOM 2" }));
    await screen.findByText("XCOM 2: downloading 50%");

    testHarness.xcom2SetupSnapshot = {
      ...testHarness.xcom2SetupSnapshot,
      workspaceId: "workspace-two",
      generation: 1,
      products: [],
      overallState: "not-found",
      blockers: ["Steam products not found"],
    };
    fireEvent.click(screen.getByRole("option", { name: /Workspace Two/ }));
    await waitFor(() => {
      expect(screen.getByTestId("Xcom2SetupPanel").dataset.workspace).toBe("workspace-two");
      expect(screen.getByText("Steam products not found.")).toBeDefined();
    });

    act(() => {
      testHarness.emitXcom2SetupEvent({
        type: "snapshot",
        cause: "poll",
        sequence: 99,
        snapshot: {
          ...testHarness.xcom2SetupSnapshot,
          workspaceId: "workspace-one",
          generation: 999,
          products: [],
        },
      });
    });
    expect(screen.getByTestId("Xcom2SetupPanel").dataset.workspace).toBe("workspace-two");
    expect(screen.queryByRole("tab", { name: "XCOM 2", hidden: true })).toBeDefined();
    expect(testHarness.xcom2SetupMonitorAdapter.subscribe).toHaveBeenCalledTimes(2);
  });

  it("shows missing Steam data and monitor errors honestly in Settings", async () => {
    testHarness.xcom2SetupSnapshot = {
      ...testHarness.xcom2SetupSnapshot,
      products: [],
      overallState: "not-found",
      blockers: ["Steam unavailable"],
    };
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "XCOM 2" }));
    expect(await screen.findByText("Steam products not found.")).toBeDefined();

    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    testHarness.xcom2SetupError = new Error("Steam monitor unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Refresh now" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Steam monitor unavailable");
      expect(screen.getByTestId("Xcom2SetupPanel").dataset.stale).toBe("true");
    });
    consoleError.mockRestore();
  });

  it("uses native prepare and keeps a blocked production transaction non-executable", async () => {
    const blocked = xcom2Transaction();
    testHarness.xcom2Transaction = blocked;
    testHarness.xcom2Transactions = [blocked];
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "XCOM 2" }));
    await screen.findByText("XCOM 2: downloading 50%");

    fireEvent.click(screen.getByRole("button", { name: "Prepare transaction" }));
    await waitFor(() => expect(testHarness.xcom2SetupAdapter.prepare).toHaveBeenCalledTimes(1));
    expect(testHarness.xcom2SetupAdapter.prepare).toHaveBeenCalledWith({
      plan: expect.objectContaining({ state: "waiting-for-download" }),
    });
    expect(screen.getByTestId("Xcom2SetupPanel").dataset.transactionState).toBe(
      "waiting-for-download",
    );
    expect(screen.queryByRole("button", { name: "Apply reviewed transaction" })).toBeNull();
    expect(testHarness.xcom2SetupAdapter.apply).not.toHaveBeenCalled();
    expect(testHarness.aiAgentAdapter.sendPrompt).not.toHaveBeenCalled();
  });

  it("passes the exact UI-reviewed transaction id and digest to native apply", async () => {
    const executable = xcom2Transaction({
      transactionId: "tx-executable",
      state: "awaiting-approval",
      executable: true,
      approvedStepIds: ["write-workspace-configuration"],
      approvedOperationIds: ["operation-1"],
      approvedCapabilities: ["manage-generated-workspace-content"],
      applyAvailability: { allowed: true, blockers: [] },
    });
    testHarness.xcom2Transaction = executable;
    testHarness.xcom2Transactions = [executable];
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "XCOM 2" }));
    await waitFor(() =>
      expect(screen.getByTestId("Xcom2SetupPanel").dataset.transaction).toBe("tx-executable"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Apply reviewed transaction" }));
    await waitFor(() =>
      expect(testHarness.xcom2SetupAdapter.apply).toHaveBeenCalledWith({
        transactionId: "tx-executable",
        approvalToken: xcom2Digest,
      }),
    );
    expect(testHarness.xcom2SetupAdapter.listTransactions.mock.calls.length).toBeGreaterThan(1);
  });

  it("wires cancel, rollback, recover, conflicts, and native history", async () => {
    const waiting = xcom2Transaction({ transactionId: "tx-lifecycle" });
    testHarness.xcom2Transaction = waiting;
    testHarness.xcom2Transactions = [waiting];
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "XCOM 2" }));
    await waitFor(() =>
      expect(screen.getByText("tx-lifecycle: waiting-for-download")).toBeDefined(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel transaction" }));
    await waitFor(() =>
      expect(testHarness.xcom2SetupAdapter.cancel).toHaveBeenCalledWith({
        transactionId: "tx-lifecycle",
      }),
    );

    const applied = xcom2Transaction({
      transactionId: "tx-lifecycle",
      state: "applied",
      rollbackAvailable: true,
    });
    testHarness.xcom2Transaction = applied;
    testHarness.xcom2Transactions = [applied];
    fireEvent.click(screen.getByRole("button", { name: "Refresh history" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Confirm rollback" })).toBeDefined(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm rollback" }));
    await waitFor(() =>
      expect(testHarness.xcom2SetupAdapter.rollback).toHaveBeenCalledWith({
        transactionId: "tx-lifecycle",
      }),
    );

    const conflict = xcom2Transaction({
      transactionId: "tx-lifecycle",
      state: "rollback-conflict",
      conflictReasons: ["External edit detected"],
    });
    testHarness.xcom2Transaction = conflict;
    testHarness.xcom2Transactions = [conflict];
    fireEvent.click(screen.getByRole("button", { name: "Refresh history" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Recover transaction" })).toBeDefined(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Recover transaction" }));
    await waitFor(() =>
      expect(testHarness.xcom2SetupAdapter.recover).toHaveBeenCalledWith({
        transactionId: "tx-lifecycle",
        strategy: "retry-rollback",
      }),
    );

    const interrupted = xcom2Transaction({
      transactionId: "tx-lifecycle",
      state: "recovery-required",
      recoveryGuidance: ["Resume the interrupted rollback"],
    });
    testHarness.xcom2Transaction = interrupted;
    testHarness.xcom2Transactions = [interrupted];
    fireEvent.click(screen.getByRole("button", { name: "Refresh history" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Recover transaction" })).toBeDefined(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Recover transaction" }));
    await waitFor(() =>
      expect(testHarness.xcom2SetupAdapter.recover).toHaveBeenLastCalledWith({
        transactionId: "tx-lifecycle",
        strategy: "resume-rollback",
      }),
    );
    expect(testHarness.xcom2SetupAdapter.recover).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("Xcom2SetupPanel").dataset.historyCount).toBe("1");
  });

  it("subscribes once, reconciles current transaction events, and suppresses stale sequences", async () => {
    const current = xcom2Transaction({ transactionId: "tx-events", state: "applying" });
    testHarness.xcom2Transaction = current;
    testHarness.xcom2Transactions = [current];
    const { App } = await import("../App");
    const { unmount } = render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "XCOM 2" }));
    await waitFor(() =>
      expect(screen.getByTestId("Xcom2SetupPanel").dataset.transaction).toBe("tx-events"),
    );
    const readsBefore = testHarness.xcom2SetupAdapter.listTransactions.mock.calls.length;

    act(() =>
      testHarness.emitXcom2TransactionEvent({
        transactionId: "tx-events",
        sequence: 7,
        occurredAt: "2026-07-12T00:01:00.000Z",
        kind: "operation-progress",
        state: "applying",
        terminal: false,
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("Xcom2SetupPanel").dataset.progressSequence).toBe("7"),
    );
    expect(testHarness.xcom2SetupAdapter.listTransactions.mock.calls.length).toBeGreaterThan(
      readsBefore,
    );

    act(() =>
      testHarness.emitXcom2TransactionEvent({
        transactionId: "tx-events",
        sequence: 6,
        occurredAt: "2026-07-12T00:00:59.000Z",
        kind: "transaction-state",
        state: "awaiting-approval",
        terminal: false,
      }),
    );
    expect(screen.getByTestId("Xcom2SetupPanel").dataset.progressSequence).toBe("7");
    expect(testHarness.xcom2SetupAdapter.subscribe).toHaveBeenCalledTimes(1);
    unmount();
    expect(testHarness.xcom2TransactionListeners.size).toBe(0);
  });

  it("clears transaction journals on workspace switch and rejects old-workspace events", async () => {
    const oldTransaction = xcom2Transaction({ transactionId: "tx-workspace-one" });
    testHarness.xcom2Transaction = oldTransaction;
    testHarness.xcom2Transactions = [oldTransaction];
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "XCOM 2" }));
    await waitFor(() =>
      expect(screen.getByTestId("Xcom2SetupPanel").dataset.transaction).toBe("tx-workspace-one"),
    );

    const newTransaction = xcom2Transaction({
      transactionId: "tx-workspace-two",
      workspaceId: "workspace-two",
    });
    testHarness.xcom2Transaction = newTransaction;
    testHarness.xcom2Transactions = [newTransaction];
    testHarness.xcom2SetupSnapshot = {
      ...testHarness.xcom2SetupSnapshot,
      workspaceId: "workspace-two",
      generation: 1,
      products: [],
    };
    fireEvent.click(screen.getByRole("option", { name: /Workspace Two/ }));
    await waitFor(() =>
      expect(screen.getByTestId("Xcom2SetupPanel").dataset.transaction).toBe("tx-workspace-two"),
    );

    act(() =>
      testHarness.emitXcom2TransactionEvent({
        transactionId: "tx-workspace-one",
        sequence: 999,
        occurredAt: "2026-07-12T00:02:00.000Z",
        kind: "terminal",
        state: "applied",
        terminal: true,
      }),
    );
    expect(screen.getByTestId("Xcom2SetupPanel").dataset.transaction).toBe("tx-workspace-two");
    expect(screen.getByTestId("Xcom2SetupPanel").dataset.progressSequence).toBe("");
  });

  it("leaves Pi session messages and prompts exclusively inside the native TUI", async () => {
    testHarness.aiAgentSessionMessages = {
      messages: [{ id: "must-not-project", role: "assistant", content: "private Pi history" }],
    };
    const { App } = await import("../App");

    render(<App />);
    await screen.findByText("Workspace: Workspace One");
    await waitFor(() => expect(testHarness.aiAgentAdapter.listCommands).toHaveBeenCalled());

    expect(testHarness.aiAgentAdapter.getSessionMessages).not.toHaveBeenCalled();
    expect(testHarness.aiAgentAdapter.sendPrompt).not.toHaveBeenCalled();
    expect(screen.queryByText("private Pi history")).toBeNull();
    expect(screen.queryByRole("tab", { name: "AI Agent" })).toBeNull();
    expect(screen.getByRole("button", { name: "Agent" })).toBeDefined();
  });

  it("renders Files above Workspaces, omits the header selector, and switches by exact sidebar ID", async () => {
    const { App } = await import("../App");

    render(<App />);

    await screen.findByRole("option", { name: /Workspace Two/ });
    expect(screen.queryByLabelText("Switch workspace")).toBeNull();
    expect(within(screen.getByTestId("WorkspaceExplorer")).queryByRole("combobox")).toBeNull();

    const filesHeading = screen.getByRole("button", { name: "File Explorer" });
    const workspacesHeading = screen.getByRole("button", { name: "Workspace Explorer" });
    expect(
      filesHeading.compareDocumentPosition(workspacesHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(screen.getByRole("listbox", { name: "Registered workspaces" })).getAllByRole("option"))
      .toHaveLength(2);
    expect(
      screen.getByRole("option", { name: /Workspace One/ }).getAttribute("aria-selected"),
    ).toBe("true");

    fireEvent.click(filesHeading);
    expect(filesHeading.getAttribute("aria-expanded")).toBe("false");
    expect(workspacesHeading.getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByTestId("FileTree")).toBeNull();
    expect(screen.getByTestId("WorkspaceExplorer")).toBeDefined();

    fireEvent.click(filesHeading);
    fireEvent.click(workspacesHeading);
    expect(filesHeading.getAttribute("aria-expanded")).toBe("true");
    expect(workspacesHeading.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(workspacesHeading);

    fireEvent.click(screen.getByRole("option", { name: /Workspace Two/ }));

    await waitFor(() => {
      expect(testHarness.workspaceAdapter.switchWorkspace).toHaveBeenCalledWith("workspace-two");
      expect(
        screen.getByRole("option", { name: /Workspace Two/ }).getAttribute("aria-selected"),
      ).toBe("true");
      expect(screen.getByText("Workspace: Workspace Two")).toBeDefined();
    });
  });

  it("reveals the collapsed Workspace Explorer when the toolbar folder chooser fails", async () => {
    const { App } = await import("../App");
    const adapter = testHarness.workspaceAdapter;
    adapter.folders = {
      choose: vi.fn().mockRejectedValue(new Error("The folder chooser failed.")),
      activate: vi.fn(), discard: vi.fn(),
    };
    try {
      render(<App />);
      await screen.findByRole("option", { name: /Workspace One/ });
      fireEvent.click(screen.getByRole("button", { name: "Workspace Explorer" }));
      fireEvent.click(screen.getByRole("tab", { name: "Search" }));
      const toolbar = screen.getByRole("button", { name: "Settings" }).closest("header")!;
      fireEvent.click(within(toolbar).getByRole("button", { name: "Open Folder…" }));
      const explorer = await screen.findByTestId("WorkspaceExplorer");
      expect(within(explorer).getByText("The folder chooser failed.")).toBeDefined();
      expect(screen.getByRole("button", { name: "Workspace Explorer" }).getAttribute("aria-expanded")).toBe("true");
      expect(adapter.folders.activate).not.toHaveBeenCalled();
    } finally {
      delete adapter.folders;
    }
  });

  it("disables sidebar workspace actions while switching and surfaces refresh errors", async () => {
    let resolveSwitch!: () => void;
    const switchGate = new Promise<void>((resolve) => {
      resolveSwitch = resolve;
    });
    testHarness.workspaceAdapter.switchWorkspace.mockImplementationOnce(
      async (workspaceId: string) => {
        await switchGate;
        const workspace = testHarness.workspaceRegistry.workspaces.find(
          (candidate: any) => candidate.id === workspaceId,
        );
        testHarness.workspaceInfo = workspace;
        testHarness.workspaceRegistry = {
          ...testHarness.workspaceRegistry,
          currentWorkspaceId: workspaceId,
        };
        return workspace;
      },
    );

    const { App } = await import("../App");
    render(<App />);
    const workspaceTwo = await screen.findByRole("option", { name: /Workspace Two/ });

    fireEvent.click(workspaceTwo);
    await waitFor(() => {
      expect((workspaceTwo as HTMLButtonElement).disabled).toBe(true);
      expect(
        (screen.getByRole("button", { name: "Refresh Workspaces" }) as HTMLButtonElement).disabled,
      ).toBe(true);
      expect(screen.getByTestId("WorkspaceExplorer").getAttribute("aria-busy")).toBe("true");
    });

    resolveSwitch();
    await waitFor(() => {
      expect(
        screen.getByRole("option", { name: /Workspace Two/ }).getAttribute("aria-selected"),
      ).toBe("true");
      expect(
        (screen.getByRole("button", { name: "Refresh Workspaces" }) as HTMLButtonElement).disabled,
      ).toBe(false);
    });

    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    testHarness.workspaceAdapter.listWorkspaces.mockRejectedValueOnce(
      new Error("Workspace registry unavailable"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh Workspaces" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Workspace registry unavailable");
    });
    consoleError.mockRestore();
  });

  it("keeps Java out of generic bottom tabs and surfaces RefactorKit language discovery without inventing commands", async () => {
    const { App } = await import("../App");

    render(<App />);

    await waitFor(() => {
      expect(testHarness.refactorKitAdapter.getStatus).toHaveBeenCalled();
      expect(testHarness.refactorKitAdapter.getCapabilities).toHaveBeenCalled();
      expect(testHarness.languageSessionAdapter.getStatus).toHaveBeenCalled();
    });

    const refactorKitChecksBeforeSettings =
      testHarness.refactorKitAdapter.getStatus.mock.calls.length;
    const capabilityChecksBeforeSettings =
      testHarness.refactorKitAdapter.getCapabilities.mock.calls.length;
    const languageChecksBeforeSettings =
      testHarness.languageSessionAdapter.getStatus.mock.calls.length;
    expect(screen.queryByRole("tab", { name: "Java" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Terminal" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "Java" }));

    await waitFor(() => {
      expect(testHarness.refactorKitAdapter.getStatus.mock.calls.length).toBeGreaterThan(
        refactorKitChecksBeforeSettings,
      );
      expect(testHarness.refactorKitAdapter.getCapabilities.mock.calls.length).toBeGreaterThan(
        capabilityChecksBeforeSettings,
      );
      expect(testHarness.languageSessionAdapter.getStatus.mock.calls.length).toBeGreaterThan(
        languageChecksBeforeSettings,
      );
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.available).toBe("true");
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageKernel).toBe("true");
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageIds).toBe(
        "java,javascript,typescript",
      );
      expect(screen.getByText("RefactorKit 1.2.3")).toBeDefined();
      expect(screen.getByTestId("RefactorKitDiscovery").textContent).toContain(
        "javascript: tree-sitter-jni-0.25.3",
      );
      expect(screen.getByTestId("RefactorKitDiscovery").textContent).toContain(
        "typescript: tree-sitter-jni-0.25.3",
      );
    });

    const checksBeforeRefresh = testHarness.refactorKitAdapter.getStatus.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh RefactorKit" }));
    await waitFor(() => {
      expect(testHarness.refactorKitAdapter.getStatus.mock.calls.length).toBeGreaterThan(
        checksBeforeRefresh,
      );
    });
    for (const operation of ["scan", "diagnostics", "symbols", "definition", "references"]) {
      expect(testHarness.refactorKitAdapter[operation]).not.toHaveBeenCalled();
    }
    expect(Object.keys(testHarness.refactorKitAdapter)).not.toEqual(
      expect.arrayContaining(["javascriptRename", "typescriptRename", "runLanguageOperation"]),
    );
  });

  it("wires the existing Language Tooling diagnostics affordance to current desktop authority", async () => {
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "Java" }));
    await screen.findByTestId("RefactorKitDiscovery");

    const panel = screen.getByTestId("JavaIntelligencePanel");
    expect(panel.dataset.diagnosticsState).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Request diagnostics" }));

    await waitFor(() => expect(panel.dataset.diagnosticsState).toBe("refused"));
    expect(screen.getByTestId("LanguageToolingDiagnosticsMessage").textContent).toBe(
      "Start a TypeScript semantic session in Workspace Symbols before requesting diagnostics.",
    );
    expect(testHarness.refactorKitAdapter.diagnostics).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/TypeScript.*diagnostic/iu)).toBeNull();
  });

  it("preserves RefactorKit availability when capability discovery refresh fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { App } = await import("../App");
    render(<App />);
    await waitFor(() => expect(testHarness.refactorKitAdapter.getCapabilities).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "Java" }));
    await screen.findByTestId("RefactorKitDiscovery");

    testHarness.refactorKitAdapter.getStatus.mockResolvedValueOnce({
      ...testHarness.refactorKitStatus,
      version: "1.2.4",
    });
    testHarness.refactorKitAdapter.getCapabilities.mockRejectedValueOnce(
      new Error("malformed capability metadata"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh RefactorKit" }));

    await waitFor(() => {
      expect(screen.getByText("RefactorKit 1.2.4")).toBeDefined();
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.available).toBe("true");
      expect(screen.getByRole("alert").textContent).toContain(
        "Unable to load RefactorKit capability discovery.",
      );
    });
    expect(screen.queryByTestId("RefactorKitDiscovery")).toBeNull();
    consoleError.mockRestore();
  });

  it("suppresses stale RefactorKit status and discovery refreshes across workspace generations", async () => {
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "Java" }));
    await screen.findByTestId("RefactorKitDiscovery");

    const staleStatus = createDeferred<any>();
    const staleCapabilities = createDeferred<any>();
    const currentCapabilities = structuredClone(testHarness.externalJavaCapabilities);
    currentCapabilities.providerVersion = "0.6.0-SNAPSHOT";
    currentCapabilities.languageKernel.schema.adapters[1].backend = "tree-sitter-current";
    currentCapabilities.languageKernel.schema.adapters[2].backend = "tree-sitter-current";

    testHarness.refactorKitAdapter.getStatus
      .mockImplementationOnce(() => staleStatus.promise)
      .mockResolvedValueOnce({
        ...testHarness.refactorKitStatus,
        version: "2.0.0",
      });
    testHarness.refactorKitAdapter.getCapabilities
      .mockImplementationOnce(() => staleCapabilities.promise)
      .mockResolvedValueOnce(currentCapabilities);

    fireEvent.click(screen.getByRole("button", { name: "Refresh RefactorKit" }));
    await waitFor(() => expect(testHarness.refactorKitAdapter.getStatus).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("option", { name: "Workspace Two" }));

    await waitFor(() => {
      expect(screen.getByText("Workspace: Workspace Two")).toBeDefined();
      expect(screen.getByText("RefactorKit 2.0.0")).toBeDefined();
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageBackends).toContain(
        "tree-sitter-current",
      );
    });

    staleStatus.resolve({ ...testHarness.refactorKitStatus, version: "stale-9.9.9" });
    const staleDiscovery = structuredClone(testHarness.externalJavaCapabilities);
    staleDiscovery.languageKernel.schema.adapters[1].backend = "stale-backend";
    staleDiscovery.languageKernel.schema.adapters[2].backend = "stale-backend";
    staleCapabilities.resolve(staleDiscovery);
    await flushMicrotasks();

    expect(screen.queryByText("RefactorKit stale-9.9.9")).toBeNull();
    expect(screen.getByText("RefactorKit 2.0.0")).toBeDefined();
    expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageBackends).not.toContain(
      "stale-backend",
    );
  });

  it("loads the initial managed JDT LS status without claiming document sync", async () => {
    const { App } = await import("../App");

    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "Java" }));

    await waitFor(() => {
      expect(testHarness.languageSessionAdapter.getStatus).toHaveBeenCalledWith({
        workspaceId: "workspace-one",
      });
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageState).toBe("stopped");
    });
    expect(screen.getByTestId("JavaIntelligencePanel").dataset.documentSync).toBe("false");
    expect(screen.getByText("Document sync unavailable")).toBeDefined();
    expect(testHarness.languageSessionAdapter.subscribe).toHaveBeenCalledTimes(1);

    const checksBeforeRefresh = testHarness.languageSessionAdapter.getStatus.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh JDT LS" }));
    await waitFor(() => {
      expect(testHarness.languageSessionAdapter.getStatus.mock.calls.length).toBeGreaterThan(
        checksBeforeRefresh,
      );
    });
  });

  it("starts, stops, and restarts the managed JDT LS session", async () => {
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "Java" }));
    await waitFor(() =>
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageState).toBe("stopped"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Start JDT LS" }));
    await waitFor(() => {
      expect(testHarness.languageSessionAdapter.start).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: "workspace-one" }),
      );
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageState).toBe("ready");
    });

    fireEvent.click(screen.getByRole("button", { name: "Stop JDT LS" }));
    await waitFor(() => {
      expect(testHarness.languageSessionAdapter.stop).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: "workspace-one", generation: 4 }),
      );
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageState).toBe("stopped");
    });

    fireEvent.click(screen.getByRole("button", { name: "Restart JDT LS" }));
    await waitFor(() => {
      expect(testHarness.languageSessionAdapter.restart).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: "workspace-one", generation: 4 }),
      );
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageState).toBe("ready");
    });
    expect(testHarness.aiAgentAdapter.sendPrompt).not.toHaveBeenCalled();
  });

  it("applies current language-service events and suppresses stale generations", async () => {
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "Java" }));
    await waitFor(() =>
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageGeneration).toBe("3"),
    );

    act(() => {
      testHarness.emitLanguageServiceEvent("workspace-one", {
        type: "status",
        status: { ...testHarness.languageServiceStatus, state: "ready", generation: 5 },
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageState).toBe("ready");
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageGeneration).toBe("5");
    });

    act(() => {
      testHarness.emitLanguageServiceEvent("workspace-one", {
        type: "status",
        status: { ...testHarness.languageServiceStatus, state: "failed", generation: 4 },
      });
    });
    expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageState).toBe("ready");
    expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageGeneration).toBe("5");
  });

  it("detaches and stops the old language session before loading switched workspace status", async () => {
    testHarness.languageServiceStatus = {
      ...testHarness.languageServiceStatus,
      state: "ready",
      generation: 9,
    };
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "Java" }));
    await waitFor(() =>
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageState).toBe("ready"),
    );

    fireEvent.click(screen.getByRole("option", { name: /Workspace Two/ }));
    await waitFor(() => {
      expect(testHarness.languageSessionAdapter.stop).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: "workspace-one", generation: 9 }),
      );
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageWorkspace).toBe(
        "workspace-two",
      );
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageState).toBe("stopped");
    });
    expect(testHarness.languageSessionAdapter.start).not.toHaveBeenCalled();
    expect(testHarness.languageSessionAdapter.subscribe).toHaveBeenCalledTimes(2);

    act(() => {
      testHarness.emitLanguageServiceEvent("workspace-one", {
        type: "status",
        status: {
          ...testHarness.languageServiceStatus,
          workspaceId: "workspace-one",
          state: "failed",
        },
      });
    });
    expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageWorkspace).toBe(
      "workspace-two",
    );
  });

  it("renders an unavailable managed JDT LS state separately from RefactorKit", async () => {
    testHarness.languageServiceStatus = {
      ...testHarness.languageServiceStatus,
      state: "unavailable",
      lastError: "JDT LS is not installed",
    };
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "Java" }));

    await waitFor(() => {
      expect(screen.getByTestId("JavaIntelligencePanel").dataset.languageState).toBe("unavailable");
      expect(screen.getByRole("alert").textContent).toContain("JDT LS is not installed");
      expect(screen.getByText("RefactorKit 1.2.3")).toBeDefined();
    });
  });

  it("keeps workspace A and B native Pi sessions distinct without legacy AiAgent authority calls", async () => {
    const expectLegacyAiAgentAuthorityToRemainDormant = (checkpoint: string) => {
      expect(
        testHarness.aiAgentAdapter.listAgentRuns,
        `${checkpoint}: listAgentRuns must remain dormant`,
      ).toHaveBeenCalledTimes(0);
      expect(
        testHarness.aiAgentAdapter.getAgentRunTrace,
        `${checkpoint}: getAgentRunTrace must remain dormant`,
      ).toHaveBeenCalledTimes(0);
      expect(
        testHarness.aiAgentAdapter.getSessionMessages,
        `${checkpoint}: getSessionMessages must remain dormant`,
      ).toHaveBeenCalledTimes(0);
      expect(
        testHarness.aiAgentAdapter.sendPrompt,
        `${checkpoint}: sendPrompt must remain dormant`,
      ).toHaveBeenCalledTimes(0);
    };

    const { App } = await import("../App");
    render(<App />);
    await screen.findByText("Workspace: Workspace One");
    await waitFor(() => expect(testHarness.aiAgentAdapter.listCommands).toHaveBeenCalled());
    expectLegacyAiAgentAuthorityToRemainDormant("initial workspace activation");

    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    await waitFor(() =>
      expect(screen.getByTestId("PiWorkspaceAgentScreen").dataset.workspaceId).toBe(
        "workspace-one",
      ),
    );
    const workspaceASession = testHarness.piWorkspaceAgentSessions.get("workspace-one");
    const workspaceAProcessId = workspaceASession.processId;
    expect(workspaceASession.sessionId).toBe("ide-workspace-one");
    expect(screen.getByTestId("RightSidebar")).toBeDefined();
    expect(screen.getByTestId("FileTree")).toBeDefined();
    expectLegacyAiAgentAuthorityToRemainDormant("workspace A Agent selection");

    fireEvent.click(screen.getByRole("button", { name: "Detach" }));
    await waitFor(() =>
      expect(testHarness.piWorkspaceAgentAdapter.openDetached).toHaveBeenCalledWith(
        "workspace-one",
      ),
    );
    expectLegacyAiAgentAuthorityToRemainDormant("workspace A Agent detach");

    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    await waitFor(() =>
      expect(testHarness.piWorkspaceAgentAdapter.detach).toHaveBeenCalledTimes(1),
    );
    expectLegacyAiAgentAuthorityToRemainDormant("workspace A Agent close");

    fireEvent.click(screen.getByRole("option", { name: /Workspace Two/ }));
    await screen.findByText("Workspace: Workspace Two");
    expectLegacyAiAgentAuthorityToRemainDormant("workspace A to B switch");

    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    await waitFor(() =>
      expect(screen.getByTestId("PiWorkspaceAgentScreen").dataset.workspaceId).toBe(
        "workspace-two",
      ),
    );
    const workspaceBSession = testHarness.piWorkspaceAgentSessions.get("workspace-two");
    expect(workspaceBSession.sessionId).toBe("ide-workspace-two");
    expect(workspaceBSession.processId).not.toBe(workspaceAProcessId);
    expectLegacyAiAgentAuthorityToRemainDormant("workspace B Agent selection");

    fireEvent.click(screen.getByRole("option", { name: /Workspace One/ }));
    await screen.findByText("Workspace: Workspace One");
    await waitFor(() =>
      expect(testHarness.piWorkspaceAgentAdapter.detach).toHaveBeenCalledTimes(2),
    );
    expect(screen.queryByTestId("RightSidebar")).toBeNull();
    expect(testHarness.piWorkspaceAgentAdapter.attach).toHaveBeenCalledTimes(2);
    expectLegacyAiAgentAuthorityToRemainDormant("workspace B to A return");

    fireEvent.click(screen.getByTestId("file-src-main"));
    await waitFor(() =>
      expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith("src/main.tsx"),
    );
    expect(screen.getByTestId("Editor").dataset.filePath).toBe("src/main.tsx");
    expectLegacyAiAgentAuthorityToRemainDormant("workspace A Files and editor navigation");

    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    await waitFor(() =>
      expect(screen.getByTestId("PiWorkspaceAgentScreen").dataset.workspaceId).toBe(
        "workspace-one",
      ),
    );
    expect(testHarness.piWorkspaceAgentSessions.get("workspace-one")).toBe(workspaceASession);
    expect(workspaceASession.processId).toBe(workspaceAProcessId);
    expectLegacyAiAgentAuthorityToRemainDormant("workspace A Agent reopen");

    fireEvent.click(screen.getByRole("button", { name: "Resources" }));
    await waitFor(() =>
      expect(testHarness.piWorkspaceAgentAdapter.accessories).toHaveBeenCalledWith("workspace-one"),
    );
    expectLegacyAiAgentAuthorityToRemainDormant("workspace A accessory navigation");

    fireEvent.click(screen.getByRole("button", { name: "Stop Pi" }));
    await waitFor(() =>
      expect(screen.getByTestId("PiWorkspaceAgentScreen").dataset.processState).toBe("stopped"),
    );
    expect(workspaceBSession.processState).toBe("running");
    expectLegacyAiAgentAuthorityToRemainDormant("workspace A Pi stop");

    fireEvent.click(screen.getByRole("button", { name: "Restart Pi" }));
    await waitFor(() =>
      expect(screen.getByTestId("PiWorkspaceAgentScreen").dataset.processState).toBe("running"),
    );
    expect(workspaceASession.sessionId).toBe("ide-workspace-one");
    expect(workspaceBSession.processState).toBe("running");
    expectLegacyAiAgentAuthorityToRemainDormant("workspace A Pi restart");
  });

  it("creates at the workspace root through FileTreeViewModel without flushSync warnings", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    testHarness.createFilePath = "backend/exact-created.ts";
    const { App } = await import("../App");
    render(<App />);

    await screen.findByText("Workspace: Workspace One");
    expect(screen.getByText("Location: Workspace root")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Create a new file"), { target: { value: "created.ts" } });
    fireEvent.click(screen.getByRole("button", { name: "Create File" }));

    await waitFor(() => {
      expect(testHarness.fileTreeViewModel.createFile).toHaveBeenCalledWith(
        "",
        "created.ts",
        expect.any(Function),
      );
      expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith("backend/exact-created.ts");
      expect(screen.getByTestId("Editor").dataset.filePath).toBe("backend/exact-created.ts");
    });
    expect(testHarness.fileTreeAdapter.createFile).not.toHaveBeenCalled();
    expect(
      consoleError.mock.calls.some((call) =>
        call.some((value) => String(value).includes("flushSync was called")),
      ),
    ).toBe(false);
    consoleError.mockRestore();
  });

  it("creates in the selected directory and labels that exact target", async () => {
    testHarness.createFilePath = "src/server-created.ts";
    const { App } = await import("../App");
    render(<App />);

    await screen.findByText("Workspace: Workspace One");
    fireEvent.click(screen.getByTestId("directory-src"));
    expect(screen.getByText("Location: src")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Create a new file"), { target: { value: "created.ts" } });
    fireEvent.click(screen.getByRole("button", { name: "Create File" }));

    await waitFor(() => {
      expect(testHarness.fileTreeViewModel.createFile).toHaveBeenCalledWith(
        "src",
        "created.ts",
        expect.any(Function),
      );
      expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith("src/server-created.ts");
    });
  });

  it("creates and opens a file from the FileTree context target", async () => {
    testHarness.createFilePath = "src/NewType.java";
    const { App } = await import("../App");
    render(<App />);

    await screen.findByText("Workspace: Workspace One");
    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "New File…" }));

    await waitFor(() => {
      expect(testHarness.fileTreeViewModel.createFile).toHaveBeenCalledWith(
        "src",
        "NewType.java",
        expect.any(Function),
      );
      expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith("src/NewType.java");
      expect(screen.getByTestId("Editor").dataset.filePath).toBe("src/NewType.java");
    });
  });

  it("routes Java package creation from FileTree through the workspace guard", async () => {
    const { App } = await import("../App");
    render(<App />);

    await screen.findByText("Workspace: Workspace One");
    fireEvent.contextMenu(screen.getByTestId("directory-src"));
    fireEvent.click(screen.getByRole("button", { name: "New Folder…" }));

    await waitFor(() => {
      expect(testHarness.fileTreeViewModel.createFolder).toHaveBeenCalledWith(
        "src",
        "example",
        expect.any(Function),
      );
    });
    expect(testHarness.editorViewModel.openFile).not.toHaveBeenCalled();
  });

  it("keeps the empty editor and surfaces create failures to the welcome form", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    testHarness.createFileError = new Error("File already exists");
    const { App } = await import("../App");
    render(<App />);

    await screen.findByText("Workspace: Workspace One");
    fireEvent.change(screen.getByLabelText("Create a new file"), { target: { value: "created.ts" } });
    fireEvent.click(screen.getByRole("button", { name: "Create File" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("File already exists");
      expect(screen.getByTestId("Editor").dataset.filePath).toBe("");
    });
    expect(testHarness.editorViewModel.openFile).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith(
      "[App] Empty-editor file creation failed",
      expect.objectContaining({ target: "<workspace-root>", errorType: "Error" }),
    );
    consoleError.mockRestore();
  });

  it("withdraws empty-editor creation while a workspace switch is in progress", async () => {
    const switchDeferred = createDeferred<any>();
    testHarness.workspaceAdapter.switchWorkspace.mockReturnValueOnce(switchDeferred.promise);
    const { App } = await import("../App");
    render(<App />);

    const workspaceTwo = await screen.findByRole("option", { name: /Workspace Two/ });
    fireEvent.click(workspaceTwo);
    await waitFor(() => expect(testHarness.workspaceAdapter.switchWorkspace).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Create File" })).toBeNull();
    expect(testHarness.fileTreeViewModel.createFile).not.toHaveBeenCalled();

    const switchedWorkspace = testHarness.workspaceRegistry.workspaces[1];
    switchDeferred.resolve(switchedWorkspace);
    await waitFor(() => {
      expect(workspaceTwo.getAttribute("aria-selected")).toBe("true");
      expect((screen.getByRole("option", { name: /Workspace One/ }) as HTMLButtonElement).disabled).toBe(false);
      expect(screen.getByRole("button", { name: "Create File" })).toBeDefined();
    });
  });

  it("does not open a path returned after the workspace generation changes", async () => {
    const createDeferredResult = createDeferred<string>();
    testHarness.createFilePromise = createDeferredResult.promise;
    const { App } = await import("../App");
    render(<App />);

    await screen.findByText("Workspace: Workspace One");
    fireEvent.change(screen.getByLabelText("Create a new file"), { target: { value: "created.ts" } });
    fireEvent.click(screen.getByRole("button", { name: "Create File" }));
    await waitFor(() => expect(testHarness.fileTreeViewModel.createFile).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("option", { name: /Workspace Two/ }));
    await waitFor(() => expect(testHarness.workspaceAdapter.switchWorkspace).toHaveBeenCalled());
    await act(async () => { createDeferredResult.resolve("old-workspace-created.ts"); });
    await screen.findByText("Workspace: Workspace Two");
    expect(screen.queryByText(/workspace changed before opening the created file/)).toBeNull();
    expect(testHarness.editorViewModel.openFile).not.toHaveBeenCalled();
  });

  it("commits the opening placeholder before starting the deferred native load", async () => {
    const deferred = createDeferred<void>();
    testHarness.openFilePromise = deferred.promise;
    const { App } = await import("../App");
    render(<App />);

    expect(screen.getByRole("heading", { name: "Workspace" })).toBeDefined();
    fireEvent.click(screen.getByTestId("file-src-main"));

    expect(screen.queryByRole("heading", { name: "Workspace" })).toBeNull();
    expect(screen.getByTestId("Editor").textContent).toContain("main.tsx");
    expect(screen.getByTestId("Editor").textContent).toContain("Opening editor");
    expect(screen.queryByTestId("monaco-editor")).toBeNull();
    expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith("src/main.tsx");
    expect(testHarness.openFileObservedEditorText).toContain("main.tsx");
    expect(testHarness.openFileObservedEditorText).toContain("Opening editor");
    expect(screen.getByTestId("Editor").textContent).toContain("Opening editor");

    deferred.resolve();
    await waitFor(() => {
      const editor = screen.getByTestId("Editor");
      expect(editor.dataset.filePath).toBe("src/main.tsx");
      expect(editor.dataset.content).toBe("content for src/main.tsx");
      expect(editor.dataset.isLoading).toBe("false");
      expect(screen.getByTestId("monaco-editor")).toBeDefined();
    });

    expect(testHarness.fileTreeState.selectedFilePath).toBe("src/main.tsx");
    expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith("src/main.tsx");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not invent an opening intent from file-tree selection alone", async () => {
    testHarness.fileTreeState.selectedFilePath = "src/main.tsx";
    const { App } = await import("../App");
    render(<App />);

    await screen.findByText("Workspace: Workspace One");
    expect(screen.getByRole("heading", { name: "Workspace" })).toBeDefined();
    expect(screen.getByTestId("Editor").dataset.filePath).toBe("");
    expect(testHarness.editorViewModel.openFile).not.toHaveBeenCalled();
  });

  it("shows a sanitized diagnostic and keeps the empty placeholder when opening fails", async () => {
    const error = new Error("read_file denied at /private/workspace/secret.ts");
    testHarness.openFileError = error;
    const { App } = await import("../App");

    render(<App />);

    fireEvent.click(screen.getByTestId("file-src-main"));

    await waitFor(() => {
      const editor = screen.getByTestId("Editor");
      expect(editor.dataset.filePath).toBe("");
      expect(editor.dataset.content).toBe("");
      expect(screen.getByRole("alert").textContent).toContain("Unable to open this file.");
      expect(screen.getByRole("alert").textContent).not.toContain("/private/workspace");
      expect(screen.getByRole("heading", { name: "Workspace" })).toBeDefined();
      expect(screen.queryByTestId("monaco-editor")).toBeNull();
    });

    expect(testHarness.fileTreeState.selectedFilePath).toBe("src/main.tsx");
    expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith("src/main.tsx");
  });

  it("returns to the empty placeholder when the adapter times out", async () => {
    vi.useFakeTimers();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    testHarness.openFilePromise = new Promise<void>((_resolve, reject) => {
      setTimeout(() => reject(new Error("File read timed out")), 10_000);
    });
    const { App } = await import("../App");
    render(<App />);

    fireEvent.click(screen.getByTestId("file-src-main"));
    expect(screen.getByTestId("Editor").textContent).toContain("Opening editor");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(screen.getByRole("alert").textContent).toContain("Unable to open this file.");
    expect(screen.getByRole("heading", { name: "Workspace" })).toBeDefined();
    expect(screen.queryByTestId("monaco-editor")).toBeNull();
    consoleError.mockRestore();
  });

  it("opens and resolves even when requestAnimationFrame never fires", async () => {
    const requestAnimationFrame = vi.fn(() => 1);
    vi.stubGlobal("requestAnimationFrame", requestAnimationFrame);
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const { App } = await import("../App");
    render(<App />);

    fireEvent.click(screen.getByTestId("file-src-main"));

    expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith("src/main.tsx");
    await waitFor(() => {
      expect(screen.getByTestId("Editor").dataset.content).toBe("content for src/main.tsx");
    });
    expect(requestAnimationFrame).not.toHaveBeenCalled();
  });

  it("activates an already-buffered target without waiting for a paint frame", async () => {
    testHarness.editorState.contents["src/main.tsx"] = "buffered content";
    const { App } = await import("../App");
    render(<App />);

    await screen.findByText("Workspace: Workspace One");
    fireEvent.click(screen.getByTestId("file-src-main"));
    expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith("src/main.tsx");
    await flushMicrotasks();
  });

  it("keeps only the newest opening intent and ignores stale completion", async () => {
    const openA = createDeferred<void>();
    const openB = createDeferred<void>();
    testHarness.openFilePromises["src/main.tsx"] = openA.promise;
    testHarness.openFilePromises["src/other.ts"] = openB.promise;
    const { App } = await import("../App");
    render(<App />);

    fireEvent.click(screen.getByTestId("file-src-main"));
    expect(screen.getByTestId("Editor").textContent).toContain("main.tsx");
    fireEvent.click(screen.getByTestId("file-src-other"));
    expect(screen.getByTestId("Editor").textContent).toContain("other.ts");
    expect(screen.getByTestId("Editor").dataset.filePath).toBe("src/other.ts");

    openB.resolve();
    await waitFor(() => {
      expect(screen.getByTestId("Editor").dataset.filePath).toBe("src/other.ts");
      expect(screen.getByTestId("Editor").dataset.content).toBe("content for src/other.ts");
      expect(screen.getByTestId("monaco-editor")).toBeDefined();
    });
    expect(screen.queryByRole("alert")).toBeNull();

    openA.resolve();
    await act(async () => Promise.resolve());
    expect(screen.getByTestId("Editor").dataset.filePath).toBe("src/other.ts");
    expect(screen.getByTestId("Editor").dataset.content).toBe("content for src/other.ts");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not enable Java synchronization or semantics for an opening path without a buffer", async () => {
    const deferred = createDeferred<void>();
    testHarness.openFilePromises["src/Main.java"] = deferred.promise;
    testHarness.languageServiceStatus = {
      ...testHarness.languageServiceStatus,
      state: "ready",
      capabilities: {
        ...testHarness.languageServiceStatus.capabilities,
        documentSync: true,
        completion: true,
        hover: true,
        signature: true,
      },
    };
    const { App } = await import("../App");
    render(<App />);
    await act(async () => Promise.resolve());

    fireEvent.click(screen.getByTestId("file-src-main-java"));
    expect(screen.getByTestId("Editor").textContent).toContain("Main.java");
    expect(screen.getByTestId("Editor").dataset.hasJavaSemantics).toBe("false");
    expect(testHarness.languageSessionAdapter.didOpen).not.toHaveBeenCalled();

    deferred.resolve();
    await waitFor(() => expect(testHarness.languageSessionAdapter.didOpen).toHaveBeenCalledOnce());
    expect(screen.getByTestId("Editor").dataset.filePath).toBe("src/Main.java");
  });

  it("accepts the provider's canonical active path without a duplicate App diagnostic", async () => {
    testHarness.openFileActiveFilePath = "src/other.ts";
    const { App } = await import("../App");

    render(<App />);

    fireEvent.click(screen.getByTestId("file-src-main"));

    await waitFor(() => {
      const editor = screen.getByTestId("Editor");
      expect(editor.dataset.filePath).toBe("src/other.ts");
      expect(editor.dataset.content).toBe("content for src/other.ts");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    expect(testHarness.fileTreeState.selectedFilePath).toBe("src/main.tsx");
    expect(testHarness.editorViewModel.openFile).toHaveBeenCalledWith("src/main.tsx");
  });

  it("starts and synchronizes Java only, coalescing changes with sent monotonic versions", async () => {
    vi.useFakeTimers();
    testHarness.languageServiceStatus.capabilities = {
      ...testHarness.languageServiceStatus.capabilities,
      documentSync: true,
      diagnostics: true,
    };
    const { App } = await import("../App");
    render(<App />);

    await act(async () => Promise.resolve());
    expect(testHarness.languageSessionAdapter.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("file-src-main"));
    await act(async () => Promise.resolve());
    expect(testHarness.languageSessionAdapter.start).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("file-src-main-java"));
    await flushMicrotasks();
    expect(testHarness.languageSessionAdapter.start).toHaveBeenCalledTimes(1);
    expect(testHarness.languageSessionAdapter.didOpen).toHaveBeenCalledTimes(1);
    expect(testHarness.languageSessionAdapter.didOpen.mock.calls[0][0].document).toEqual(
      expect.objectContaining({ path: "src/Main.java", version: 1, languageId: "java" }),
    );

    fireEvent.click(screen.getByText("Edit active file"));
    fireEvent.click(screen.getByText("Edit active file"));
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(testHarness.languageSessionAdapter.didChange).toHaveBeenCalledTimes(1);
    expect(testHarness.languageSessionAdapter.didChange.mock.calls[0][0].document.version).toBe(3);

    fireEvent.click(screen.getByTestId("file-src-main-java"));
    await act(async () => Promise.resolve());
    expect(testHarness.languageSessionAdapter.didOpen).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("exposes guarded Java semantics and flushes the optimistic version before delegation", async () => {
    vi.useFakeTimers();
    testHarness.languageServiceStatus = {
      ...testHarness.languageServiceStatus,
      state: "ready",
      capabilities: {
        ...testHarness.languageServiceStatus.capabilities,
        documentSync: true,
        completion: true,
        hover: true,
        signature: true,
      },
    };
    const failure = (request: any) =>
      Promise.resolve({
        ok: false,
        requestId: request.requestId,
        error: { kind: "provider-error" },
      });
    testHarness.javaIntelligenceAdapter.completion.mockImplementation(failure);
    testHarness.javaIntelligenceAdapter.hover.mockImplementation(failure);
    testHarness.javaIntelligenceAdapter.signatureHelp.mockImplementation(failure);

    const { App } = await import("../App");
    render(<App />);
    expect(screen.getByTestId("Editor").dataset.hasJavaSemantics).toBe("false");

    fireEvent.click(screen.getByTestId("file-src-main-java"));
    await flushMicrotasks();
    expect(screen.getByTestId("Editor").dataset.hasJavaSemantics).toBe("true");
    expect(screen.getByTestId("Editor").dataset.javaPath).toBe("src/Main.java");
    expect(screen.getByTestId("Editor").dataset.javaVersion).toBe("1");

    fireEvent.click(screen.getByText("Edit active file"));
    const semantics = testHarness.latestJavaSemantics;
    expect(semantics.context.document.version).toBe(2);
    const request = {
      ...semantics.context,
      document: { ...semantics.context.document },
      position: { line: 4, character: 7 },
      requestId: "completion-request",
      cancellationId: "completion-cancel",
      trigger: { kind: "invoked" },
      source: "must-not-cross-boundary",
    };
    await act(async () => {
      await semantics.completion(request);
    });
    expect(testHarness.languageSessionAdapter.didChange).toHaveBeenCalledBefore(
      testHarness.javaIntelligenceAdapter.completion,
    );
    expect(testHarness.languageSessionAdapter.didChange.mock.calls[0][0].document.version).toBe(2);
    expect(testHarness.javaIntelligenceAdapter.completion.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        position: { line: 4, character: 7 },
        document: expect.objectContaining({ version: 2 }),
      }),
    );
    expect(testHarness.javaIntelligenceAdapter.completion.mock.calls[0][0]).not.toHaveProperty(
      "source",
    );

    await semantics.hover({
      ...request,
      requestId: "hover-request",
      cancellationId: "hover-cancel",
    });
    await semantics.signatureHelp({
      ...request,
      requestId: "signature-request",
      cancellationId: "signature-cancel",
    });
    await semantics.cancel("exact-cancellation-id");
    expect(testHarness.javaIntelligenceAdapter.hover).toHaveBeenCalledOnce();
    expect(testHarness.javaIntelligenceAdapter.signatureHelp).toHaveBeenCalledOnce();
    expect(testHarness.javaIntelligenceAdapter.cancel).toHaveBeenCalledWith(
      "exact-cancellation-id",
    );
  });

  it("flushes Java changes on save, closes cleanly, and never logs source text on sync failure", async () => {
    vi.useFakeTimers();
    testHarness.languageServiceStatus.capabilities = {
      ...testHarness.languageServiceStatus.capabilities,
      documentSync: true,
      diagnostics: true,
    };
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByTestId("file-src-main-java"));
    await flushMicrotasks();
    expect(testHarness.languageSessionAdapter.didOpen).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByText("Edit active file"));
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await act(async () => Promise.resolve());
    expect(testHarness.languageSessionAdapter.didChange).toHaveBeenCalledTimes(1);
    expect(testHarness.languageSessionAdapter.didSave).toHaveBeenCalledTimes(1);
    expect(testHarness.languageSessionAdapter.didSave.mock.calls[0][0].document.version).toBe(2);

    const secret = "SECRET_JAVA_SOURCE_MUST_NOT_LEAK";
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    testHarness.languageSessionAdapter.didChange.mockRejectedValueOnce(new Error(secret));
    fireEvent.click(screen.getByText("Edit active file"));
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(warning).toHaveBeenCalledWith("[App] Java document change synchronization failed", {
      path: "src/Main.java",
    });
    expect(JSON.stringify(warning.mock.calls)).not.toContain(secret);
    expect(JSON.stringify(testHarness.aiAgentSessionMessages)).not.toContain(secret);
    warning.mockRestore();

    fireEvent.click(screen.getByText("Close active file"));
    await act(async () => Promise.resolve());
    expect(testHarness.languageSessionAdapter.didClose).toHaveBeenCalledWith({
      document: expect.objectContaining({ path: "src/Main.java", version: 3 }),
    });
  });

  it("closes synchronized Java documents before restart and workspace switch", async () => {
    testHarness.languageServiceStatus = {
      ...testHarness.languageServiceStatus,
      state: "ready",
      capabilities: {
        ...testHarness.languageServiceStatus.capabilities,
        documentSync: true,
        diagnostics: true,
      },
    };
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByTestId("file-src-main-java"));
    await waitFor(() =>
      expect(testHarness.languageSessionAdapter.didOpen).toHaveBeenCalledTimes(1),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "Java" }));
    fireEvent.click(screen.getByRole("button", { name: "Restart JDT LS" }));
    await waitFor(() => expect(testHarness.languageSessionAdapter.restart).toHaveBeenCalled());
    expect(testHarness.languageSessionAdapter.didClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("file-src-main"));
    await waitFor(() => expect(screen.getByTestId("Editor").dataset.filePath).toBe("src/main.tsx"));
    fireEvent.click(screen.getByTestId("file-src-main-java"));
    await waitFor(() =>
      expect(testHarness.languageSessionAdapter.didOpen).toHaveBeenCalledTimes(2),
    );
    fireEvent.click(screen.getByRole("option", { name: /Workspace Two/ }));
    await waitFor(() =>
      expect(testHarness.workspaceAdapter.switchWorkspace).toHaveBeenCalledWith("workspace-two"),
    );
    expect(testHarness.languageSessionAdapter.didClose).toHaveBeenCalledTimes(2);
  });

  it("closes a didOpen that finishes after unmount without accepting late diagnostics", async () => {
    testHarness.languageServiceStatus = {
      ...testHarness.languageServiceStatus,
      state: "ready",
      capabilities: {
        ...testHarness.languageServiceStatus.capabilities,
        documentSync: true,
        diagnostics: true,
      },
    };
    const didOpen = createDeferred<void>();
    testHarness.languageSessionAdapter.didOpen.mockReturnValueOnce(didOpen.promise);
    const { App } = await import("../App");
    const { unmount } = render(<App />);

    fireEvent.click(screen.getByTestId("file-src-main-java"));
    await waitFor(() =>
      expect(testHarness.languageSessionAdapter.didOpen).toHaveBeenCalledTimes(1),
    );
    unmount();
    await act(async () => didOpen.resolve());

    expect(testHarness.languageSessionAdapter.didClose).toHaveBeenCalledTimes(1);
    expect(testHarness.languageSessionAdapter.didClose).toHaveBeenCalledWith({
      document: expect.objectContaining({ workspaceId: "workspace-one", path: "src/Main.java" }),
    });
  });

  it("best-effort closes a didOpen that finishes while restart is pending", async () => {
    testHarness.languageServiceStatus = {
      ...testHarness.languageServiceStatus,
      state: "ready",
      capabilities: {
        ...testHarness.languageServiceStatus.capabilities,
        documentSync: true,
        diagnostics: true,
      },
    };
    const didOpen = createDeferred<void>();
    const restart = createDeferred<any>();
    testHarness.languageSessionAdapter.didOpen.mockReturnValueOnce(didOpen.promise);
    testHarness.languageSessionAdapter.restart.mockReturnValueOnce(restart.promise);
    const { App } = await import("../App");
    render(<App />);

    fireEvent.click(screen.getByTestId("file-src-main-java"));
    await waitFor(() =>
      expect(testHarness.languageSessionAdapter.didOpen).toHaveBeenCalledTimes(1),
    );
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("tab", { name: "Java" }));
    fireEvent.click(screen.getByRole("button", { name: "Restart JDT LS" }));
    await waitFor(() =>
      expect(testHarness.languageSessionAdapter.restart).toHaveBeenCalledTimes(1),
    );

    await act(async () => didOpen.resolve());
    expect(testHarness.languageSessionAdapter.didClose).toHaveBeenCalledTimes(1);
    act(() =>
      testHarness.emitLanguageServiceEvent("workspace-one", {
        type: "diagnostics",
        workspaceId: "workspace-one",
        generation: 3,
        provider: "jdt-ls",
        document: {
          workspaceId: "workspace-one",
          path: "src/Main.java",
          uri: "file:///workspace/one/src/Main.java",
          version: 1,
        },
        diagnostics: [
          {
            range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
            severity: "error",
            message: "stale diagnostic",
          },
        ],
      }),
    );
    expect(screen.getByTestId("Editor").dataset.diagnosticsCount).toBe("0");

    const restarted = { ...testHarness.languageServiceStatus, state: "ready", generation: 4 };
    testHarness.languageServiceStatus = restarted;
    await act(async () => restart.resolve(restarted));
  });

  it("does not let a pending old-workspace start open or block the same path after switching", async () => {
    testHarness.languageServiceStatus = {
      ...testHarness.languageServiceStatus,
      state: "stopped",
      capabilities: {
        ...testHarness.languageServiceStatus.capabilities,
        documentSync: true,
        diagnostics: true,
      },
    };
    const start = createDeferred<any>();
    testHarness.languageSessionAdapter.start.mockReturnValueOnce(start.promise);
    const { App } = await import("../App");
    render(<App />);

    fireEvent.click(screen.getByTestId("file-src-main-java"));
    await waitFor(() => expect(testHarness.languageSessionAdapter.start).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("option", { name: /Workspace Two/ }));
    await waitFor(() =>
      expect(testHarness.workspaceAdapter.switchWorkspace).toHaveBeenCalledWith("workspace-two"),
    );

    await act(async () =>
      start.resolve({
        ...testHarness.languageServiceStatus,
        workspaceId: "workspace-one",
        state: "ready",
        generation: 4,
      }),
    );
    await waitFor(() =>
      expect(testHarness.languageSessionAdapter.didOpen).toHaveBeenCalledTimes(1),
    );
    expect(testHarness.languageSessionAdapter.didOpen.mock.calls[0][0].document).toEqual(
      expect.objectContaining({ workspaceId: "workspace-two", path: "src/Main.java" }),
    );
    expect(
      testHarness.languageSessionAdapter.didOpen.mock.calls.some(
        ([request]: any[]) => request.document.workspaceId === "workspace-one",
      ),
    ).toBe(false);
  });

  it("rejects stale diagnostics, accepts clears, and navigates Problems with one-based reveal", async () => {
    testHarness.languageServiceStatus = {
      ...testHarness.languageServiceStatus,
      state: "ready",
      capabilities: {
        ...testHarness.languageServiceStatus.capabilities,
        documentSync: true,
        diagnostics: true,
      },
    };
    const { App } = await import("../App");
    render(<App />);
    fireEvent.click(screen.getByTestId("file-src-main-java"));
    await waitFor(() => expect(testHarness.languageSessionAdapter.didOpen).toHaveBeenCalled());
    const openedVersion = testHarness.languageSessionAdapter.didOpen.mock.calls.at(-1)![0].document.version;
    const checking = screen.getByRole("tab", { name: /Problems · checking/ });
    expect(checking.dataset.badgeCount).toBe("");
    expect(checking.getAttribute("aria-label")).toBe("Problems · checking");
    fireEvent.click(checking);
    expect(await screen.findByText("Waiting for JDT LS diagnostics for this file.")).toBeTruthy();

    const diagnostic = {
      range: { start: { line: 2, character: 4 }, end: { line: 2, character: 8 } },
      severity: "error",
      message: "Java syntax problem",
    };
    act(() =>
      testHarness.emitLanguageServiceEvent("workspace-one", {
        type: "diagnostics",
        workspaceId: "workspace-one",
        generation: testHarness.languageServiceStatus.generation,
        provider: "jdt-ls",
        document: {
          workspaceId: "workspace-one",
          path: "src/Main.java",
          uri: "file:///workspace/one/src/Main.java",
          version: openedVersion,
        },
        diagnostics: [diagnostic],
      }),
    );
    expect(screen.getByTestId("Editor").dataset.diagnosticsCount).toBe("1");
    const problemsTab = screen.getByRole("tab", { name: /Problems/ });
    expect(problemsTab.dataset.badgeCount).toBe("1");
    expect(problemsTab.dataset.badgeSeverity).toBe("error");
    expect(problemsTab.dataset.scope).toBe("project");
    fireEvent.click(screen.getByText("Java syntax problem"));
    await waitFor(() => {
      expect(screen.getByTestId("Editor").dataset.revealLine).toBe("3");
      expect(screen.getByTestId("Editor").dataset.revealColumn).toBe("5");
    });

    act(() =>
      testHarness.emitLanguageServiceEvent("workspace-one", {
        type: "diagnostics",
        workspaceId: "workspace-one",
        generation: testHarness.languageServiceStatus.generation,
        provider: "jdt-ls",
        document: {
          workspaceId: "workspace-one",
          path: "src/Main.java",
          uri: "file:///workspace/one/src/Main.java",
          version: openedVersion - 1,
        },
        diagnostics: [],
      }),
    );
    expect(screen.getByTestId("Editor").dataset.diagnosticsCount).toBe("1");
    act(() =>
      testHarness.emitLanguageServiceEvent("workspace-one", {
        type: "diagnostics",
        workspaceId: "workspace-one",
        generation: testHarness.languageServiceStatus.generation,
        provider: "jdt-ls",
        document: {
          workspaceId: "workspace-one",
          path: "src/Main.java",
          uri: "file:///workspace/one/src/Main.java",
          version: openedVersion + 1,
        },
        diagnostics: [],
      }),
    );
    expect(screen.getByTestId("Editor").dataset.diagnosticsCount).toBe("1");
    act(() =>
      testHarness.emitLanguageServiceEvent("workspace-one", {
        type: "diagnostics",
        workspaceId: "workspace-one",
        generation: testHarness.languageServiceStatus.generation,
        provider: "jdt-ls",
        document: {
          workspaceId: "workspace-one",
          path: "src/Main.java",
          uri: "file:///workspace/one/src/Main.java",
          version: openedVersion,
        },
        diagnostics: [],
      }),
    );
    expect(screen.getByTestId("Editor").dataset.diagnosticsCount).toBe("0");
    expect(screen.getByRole("tab", { name: /Problems/ }).dataset.badgeCount).toBe("0");
    expect(screen.getByText("No problems have been reported.")).toBeTruthy();

    fireEvent.click(screen.getByTestId("file-src-main"));
    await waitFor(() => {
      expect(screen.queryByRole("tab", { name: /Problems/ })).toBeNull();
      expect(screen.getByRole("tab", { name: "Terminal" }).getAttribute("aria-selected")).toBe(
        "true",
      );
    });
  });

  it("reopens a user-selected file after delayed session restore clobbers the active file", async () => {
    const deferredRestore = testHarness.createDeferredRestore();
    testHarness.restoreSessionClearsActiveFile = true;
    const { App } = await import("../App");

    render(<App />);

    fireEvent.click(screen.getByTestId("file-src-main"));

    await waitFor(() => {
      expect(testHarness.editorViewModel.openFile).toHaveBeenCalledTimes(1);
      expect(testHarness.editorViewModel.openFile).toHaveBeenLastCalledWith("src/main.tsx");
    });

    await act(async () => {
      deferredRestore.resolve();
      await deferredRestore.promise;
    });

    await waitFor(() => {
      expect(testHarness.editorViewModel.openFile).toHaveBeenCalledTimes(2);
      expect(testHarness.editorViewModel.openFile).toHaveBeenLastCalledWith("src/main.tsx");
    });
  });
});
