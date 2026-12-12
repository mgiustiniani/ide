import type {
  AiAgentCommand,
  PiAgentInstallResult,
  PiAgentSessionMessages,
  PiAgentSettings,
  PiAgentSettingsUpdate,
  PiAgentStatus,
  WorkspaceInfo,
} from "@ide/contracts";
import type {
  AiAgentActivityEvent,
  AiAgentMessage as AiAgentPanelMessage,
  AiAgentResponseMessage,
} from "@ide/ui";
import type { PiRpcAgentPort } from "@ide/web-core/ports";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  mergeAiAgentActivities,
  parseAiAgentActivityEvents,
  withAgentRunContext,
} from "./pi-activity-projection";
import {
  convertPiSessionMessagesToAiAgentMessages,
  getLatestAiAgentAssistantResponse,
} from "./pi-session-projection";

type AiAgentMessage = AiAgentResponseMessage;

type AiAgentWorkspaceUiState = {
  aiAgentMessages: AiAgentMessage[];
  aiAgentLatestResponse: string | null;
  aiAgentActivities: AiAgentActivityEvent[];
  isAiAgentResponsePanelOpen: boolean;
  aiAgentSendError: string | null;
  isAiAgentSending: boolean;
};

function createEmptyAiAgentWorkspaceUiState(): AiAgentWorkspaceUiState {
  return {
    aiAgentMessages: [],
    aiAgentLatestResponse: null,
    aiAgentActivities: [],
    isAiAgentResponsePanelOpen: false,
    aiAgentSendError: null,
    isAiAgentSending: false,
  };
}

function cloneAiAgentWorkspaceUiState(state: AiAgentWorkspaceUiState): AiAgentWorkspaceUiState {
  return {
    aiAgentMessages: [...state.aiAgentMessages],
    aiAgentLatestResponse: state.aiAgentLatestResponse,
    aiAgentActivities: [...state.aiAgentActivities],
    isAiAgentResponsePanelOpen: state.isAiAgentResponsePanelOpen,
    aiAgentSendError: state.aiAgentSendError,
    isAiAgentSending: state.isAiAgentSending,
  };
}

function getAiAgentWorkspaceStateKey(workspace: WorkspaceInfo | null | undefined): string {
  const workspaceId = workspace?.id?.trim();
  if (workspaceId) return workspaceId;

  const rootPath = workspace?.rootPath?.trim();
  if (rootPath) return rootPath;

  return "default";
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Unexpected error";
}

function createAiAgentWorkspaceUiStateFromSession(
  session: PiAgentSessionMessages,
): AiAgentWorkspaceUiState {
  const messages = convertPiSessionMessagesToAiAgentMessages(session.messages);
  return {
    ...createEmptyAiAgentWorkspaceUiState(),
    aiAgentMessages: messages,
    aiAgentLatestResponse: getLatestAiAgentAssistantResponse(messages),
    isAiAgentResponsePanelOpen: messages.length > 0,
  };
}

function toAiAgentPanelMessages(messages: readonly AiAgentMessage[]): AiAgentPanelMessage[] {
  return messages.map((message) => ({
    ...message,
    role: message.role === "tool" ? "system" : message.role,
  }));
}

export interface AiAgentWorkspaceCollaborator {
  beginWorkspaceSwitch(): void;
  activateWorkspace(workspace: WorkspaceInfo): string;
  loadCommands(workspaceKey: string): Promise<void>;
}

export interface UseAiAgentControllerDependencies {
  aiAgent: PiRpcAgentPort;
  workspaceInfo: WorkspaceInfo | null;
  isWorkspaceLoading: boolean;
  /** Desktop composition delegates workspace activation to useWorkspaceController. */
  deferWorkspaceActivation?: boolean;
  /**
   * Legacy React/RPC message projection. Native Pi TUI compositions disable it
   * so a second process never reads or owns the interactive Pi session.
   */
  projectSessionMessages?: boolean;
  /**
   * Legacy React/RPC run-trace projection. Native Pi TUI compositions disable it
   * so recent activity cannot be projected from a second session authority.
   */
  projectRunTraceActivities?: boolean;
}

export interface AiAgentController {
  settings: PiAgentSettings | undefined;
  status: PiAgentStatus | null;
  commands: AiAgentCommand[];
  isCommandsLoading: boolean;
  commandsError: string | null;
  messages: AiAgentMessage[];
  panelMessages: AiAgentPanelMessage[];
  latestResponse: string | null;
  activities: AiAgentActivityEvent[];
  isResponsePanelOpen: boolean;
  isResponsePanelVisible: boolean;
  isSending: boolean;
  sendError: string | null;
  isInitialLoading: boolean;
  initialError: string | null;
  panelError: string | null;
  isEnabled: boolean;
  isAvailable: boolean;
  workspaceCollaborator: AiAgentWorkspaceCollaborator;
  loadConfiguration(): Promise<void>;
  loadCommands(workspaceKey?: string): Promise<void>;
  refreshStatus(): Promise<PiAgentStatus>;
  saveSettings(settings: PiAgentSettingsUpdate): Promise<PiAgentSettings>;
  installPiAgent(): Promise<PiAgentInstallResult>;
  sendPrompt(prompt: string): Promise<void>;
  closeResponsePanel(): void;
}

function getErrorType(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

/**
 * Application-layer owner of Pi Agent configuration and workspace-scoped orchestration.
 * The concrete desktop adapter is supplied through the AI Agent port boundary.
 */
export function useAiAgentController(
  dependencies: UseAiAgentControllerDependencies,
): AiAgentController {
  const configurationRequestRef = useRef(0);
  const commandsLoadRequestRef = useRef(0);
  const sessionLoadRequestRef = useRef(0);
  const traceLoadRequestRef = useRef(0);
  const sendRequestSequenceRef = useRef(0);
  const activeSendRequestsRef = useRef<Map<string, number>>(new Map());
  const workspaceStateCacheRef = useRef<Map<string, AiAgentWorkspaceUiState>>(new Map());
  const currentWorkspaceKeyRef = useRef(getAiAgentWorkspaceStateKey(null));
  const workspaceStateRef = useRef<AiAgentWorkspaceUiState>(createEmptyAiAgentWorkspaceUiState());

  const [settings, setSettings] = useState<PiAgentSettings | undefined>(undefined);
  const [status, setStatus] = useState<PiAgentStatus | null>(null);
  const [commands, setCommands] = useState<AiAgentCommand[]>([]);
  const [isCommandsLoading, setIsCommandsLoading] = useState(false);
  const [commandsError, setCommandsError] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiAgentMessage[]>([]);
  const [latestResponse, setLatestResponse] = useState<string | null>(null);
  const [activities, setActivities] = useState<AiAgentActivityEvent[]>([]);
  const [isResponsePanelOpen, setIsResponsePanelOpen] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [initialError, setInitialError] = useState<string | null>(null);

  const setVisibleWorkspaceState = useCallback((state: AiAgentWorkspaceUiState): void => {
    const nextState = cloneAiAgentWorkspaceUiState(state);
    workspaceStateRef.current = nextState;
    setMessages(nextState.aiAgentMessages);
    setLatestResponse(nextState.aiAgentLatestResponse);
    setActivities(nextState.aiAgentActivities);
    setIsResponsePanelOpen(nextState.isAiAgentResponsePanelOpen);
    setSendError(nextState.aiAgentSendError);
    setIsSending(nextState.isAiAgentSending);
  }, []);

  const updateWorkspaceState = useCallback(
    (
      workspaceKey: string,
      updater: (state: AiAgentWorkspaceUiState) => AiAgentWorkspaceUiState,
    ): void => {
      const baseState =
        workspaceKey === currentWorkspaceKeyRef.current
          ? workspaceStateRef.current
          : (workspaceStateCacheRef.current.get(workspaceKey) ??
            createEmptyAiAgentWorkspaceUiState());
      const nextState = cloneAiAgentWorkspaceUiState(updater(baseState));
      workspaceStateCacheRef.current.set(workspaceKey, nextState);

      if (workspaceKey === currentWorkspaceKeyRef.current) {
        setVisibleWorkspaceState(nextState);
      }
    },
    [setVisibleWorkspaceState],
  );

  const saveCurrentWorkspaceState = useCallback((): void => {
    workspaceStateCacheRef.current.set(
      currentWorkspaceKeyRef.current,
      cloneAiAgentWorkspaceUiState(workspaceStateRef.current),
    );
  }, []);

  const loadConfiguration = useCallback(async (): Promise<void> => {
    const requestId = configurationRequestRef.current + 1;
    configurationRequestRef.current = requestId;
    setIsInitialLoading(true);
    setInitialError(null);

    try {
      const [loadedSettings, loadedStatus] = await Promise.all([
        dependencies.aiAgent.getSettings(),
        dependencies.aiAgent.getStatus(),
      ]);

      if (configurationRequestRef.current !== requestId) return;
      setSettings(loadedSettings);
      setStatus(loadedStatus);
    } catch (error) {
      if (configurationRequestRef.current !== requestId) return;
      setInitialError(getErrorMessage(error));
      console.error("[AiAgent] Failed to load Pi Agent configuration", {
        errorType: getErrorType(error),
      });
    } finally {
      if (configurationRequestRef.current === requestId) {
        setIsInitialLoading(false);
      }
    }
  }, [dependencies.aiAgent]);

  const loadCommands = useCallback(
    async (workspaceKey?: string): Promise<void> => {
      const targetWorkspaceKey = workspaceKey ?? currentWorkspaceKeyRef.current;
      const requestId = commandsLoadRequestRef.current + 1;
      commandsLoadRequestRef.current = requestId;
      setIsCommandsLoading(true);
      setCommandsError(null);

      try {
        const loadedCommands = await dependencies.aiAgent.listCommands();
        if (
          commandsLoadRequestRef.current !== requestId ||
          currentWorkspaceKeyRef.current !== targetWorkspaceKey
        ) {
          return;
        }
        setCommands(loadedCommands);
      } catch (error) {
        if (
          commandsLoadRequestRef.current !== requestId ||
          currentWorkspaceKeyRef.current !== targetWorkspaceKey
        ) {
          return;
        }
        setCommandsError(getErrorMessage(error));
        console.error("[AiAgent] Failed to load Pi Agent commands", {
          errorType: getErrorType(error),
        });
      } finally {
        if (
          commandsLoadRequestRef.current === requestId &&
          currentWorkspaceKeyRef.current === targetWorkspaceKey
        ) {
          setIsCommandsLoading(false);
        }
      }
    },
    [dependencies.aiAgent],
  );

  const loadSessionMessages = useCallback(
    async (workspaceKey?: string): Promise<boolean> => {
      const targetWorkspaceKey = workspaceKey ?? currentWorkspaceKeyRef.current;
      if (
        dependencies.projectSessionMessages === false ||
        typeof dependencies.aiAgent.getSessionMessages !== "function"
      ) {
        return false;
      }

      const requestId = sessionLoadRequestRef.current + 1;
      sessionLoadRequestRef.current = requestId;

      try {
        const session = await dependencies.aiAgent.getSessionMessages();
        if (
          sessionLoadRequestRef.current !== requestId ||
          currentWorkspaceKeyRef.current !== targetWorkspaceKey
        ) {
          return false;
        }

        const restoredState = createAiAgentWorkspaceUiStateFromSession(session);
        updateWorkspaceState(targetWorkspaceKey, (state) => {
          if (state.aiAgentMessages.length > 0 || state.isAiAgentSending) return state;
          return {
            ...state,
            aiAgentMessages: restoredState.aiAgentMessages,
            aiAgentLatestResponse: restoredState.aiAgentLatestResponse,
            isAiAgentResponsePanelOpen:
              state.isAiAgentResponsePanelOpen || restoredState.isAiAgentResponsePanelOpen,
            aiAgentSendError: null,
          };
        });
        return true;
      } catch (error) {
        if (
          sessionLoadRequestRef.current === requestId &&
          currentWorkspaceKeyRef.current === targetWorkspaceKey
        ) {
          console.warn("[AiAgent] Failed to restore Pi Agent session messages", {
            errorType: getErrorType(error),
          });
        }
        return false;
      }
    },
    [dependencies.aiAgent, dependencies.projectSessionMessages, updateWorkspaceState],
  );

  const loadRecentTraceActivities = useCallback(
    async (mode: "replace" | "append" = "replace", workspaceKey?: string): Promise<void> => {
      const targetWorkspaceKey = workspaceKey ?? currentWorkspaceKeyRef.current;
      if (
        dependencies.projectRunTraceActivities === false ||
        typeof dependencies.aiAgent.listAgentRuns !== "function" ||
        typeof dependencies.aiAgent.getAgentRunTrace !== "function"
      ) {
        return;
      }

      const requestId = traceLoadRequestRef.current + 1;
      traceLoadRequestRef.current = requestId;

      try {
        const runs = await dependencies.aiAgent.listAgentRuns(5);
        if (
          traceLoadRequestRef.current !== requestId ||
          currentWorkspaceKeyRef.current !== targetWorkspaceKey
        ) {
          return;
        }

        const traceEventGroups = await Promise.all(
          runs.map(async (run) => {
            try {
              const trace = await dependencies.aiAgent.getAgentRunTrace(run.runId);
              return trace.events.map((event, index) => withAgentRunContext(run, event, index));
            } catch (error) {
              if (
                traceLoadRequestRef.current === requestId &&
                currentWorkspaceKeyRef.current === targetWorkspaceKey
              ) {
                console.warn("[AiAgent] Failed to load a Pi Agent trace", {
                  errorType: getErrorType(error),
                });
              }
              return [];
            }
          }),
        );

        if (
          traceLoadRequestRef.current !== requestId ||
          currentWorkspaceKeyRef.current !== targetWorkspaceKey
        ) {
          return;
        }

        const parsedActivities = parseAiAgentActivityEvents(traceEventGroups.flat());
        updateWorkspaceState(targetWorkspaceKey, (state) => ({
          ...state,
          aiAgentActivities:
            mode === "append"
              ? mergeAiAgentActivities(state.aiAgentActivities, parsedActivities)
              : parsedActivities,
        }));
      } catch (error) {
        if (
          traceLoadRequestRef.current === requestId &&
          currentWorkspaceKeyRef.current === targetWorkspaceKey
        ) {
          console.warn("[AiAgent] Failed to load recent Pi Agent traces", {
            errorType: getErrorType(error),
          });
        }
      }
    },
    [dependencies.aiAgent, dependencies.projectRunTraceActivities, updateWorkspaceState],
  );

  const activateWorkspaceState = useCallback(
    (workspaceKey: string): void => {
      currentWorkspaceKeyRef.current = workspaceKey;
      const cachedState = workspaceStateCacheRef.current.get(workspaceKey);
      if (cachedState) {
        setVisibleWorkspaceState(cachedState);
        return;
      }

      const emptyState = createEmptyAiAgentWorkspaceUiState();
      workspaceStateCacheRef.current.set(workspaceKey, emptyState);
      setVisibleWorkspaceState(emptyState);
      void loadSessionMessages(workspaceKey);
      void loadRecentTraceActivities("replace", workspaceKey);
    },
    [loadRecentTraceActivities, loadSessionMessages, setVisibleWorkspaceState],
  );

  const invalidateWorkspaceRequests = useCallback((): void => {
    sessionLoadRequestRef.current += 1;
    traceLoadRequestRef.current += 1;
    commandsLoadRequestRef.current += 1;
  }, []);

  const beginWorkspaceSwitch = useCallback((): void => {
    saveCurrentWorkspaceState();
    invalidateWorkspaceRequests();
    setCommands([]);
    setCommandsError(null);
    setIsCommandsLoading(false);
  }, [invalidateWorkspaceRequests, saveCurrentWorkspaceState]);

  const activateWorkspace = useCallback(
    (workspace: WorkspaceInfo): string => {
      const workspaceKey = getAiAgentWorkspaceStateKey(workspace);
      activateWorkspaceState(workspaceKey);
      return workspaceKey;
    },
    [activateWorkspaceState],
  );

  const refreshStatus = useCallback(async (): Promise<PiAgentStatus> => {
    const requestId = configurationRequestRef.current + 1;
    configurationRequestRef.current = requestId;
    try {
      const refreshedStatus = await dependencies.aiAgent.getStatus();
      if (configurationRequestRef.current === requestId) {
        setStatus(refreshedStatus);
        setInitialError(null);
      }
      return refreshedStatus;
    } finally {
      if (configurationRequestRef.current === requestId) setIsInitialLoading(false);
    }
  }, [dependencies.aiAgent]);

  const saveSettings = useCallback(
    async (update: PiAgentSettingsUpdate): Promise<PiAgentSettings> => {
      const requestId = configurationRequestRef.current + 1;
      configurationRequestRef.current = requestId;
      try {
        const savedSettings = await dependencies.aiAgent.updateSettings(update);
        const refreshedStatus = await dependencies.aiAgent.getStatus();
        if (configurationRequestRef.current === requestId) {
          setSettings(savedSettings);
          setStatus(refreshedStatus);
          setInitialError(null);
          void loadCommands();
        }
        return savedSettings;
      } finally {
        if (configurationRequestRef.current === requestId) setIsInitialLoading(false);
      }
    },
    [dependencies.aiAgent, loadCommands],
  );

  const installPiAgent = useCallback(async (): Promise<PiAgentInstallResult> => {
    const requestId = configurationRequestRef.current + 1;
    configurationRequestRef.current = requestId;
    try {
      const result = await dependencies.aiAgent.installPiAgent();
      const [loadedSettings, loadedStatus] = await Promise.all([
        dependencies.aiAgent.getSettings(),
        dependencies.aiAgent.getStatus(),
      ]);
      if (configurationRequestRef.current === requestId) {
        setSettings(loadedSettings);
        setStatus(loadedStatus);
        setInitialError(null);
        void loadCommands();
      }
      return result;
    } finally {
      if (configurationRequestRef.current === requestId) setIsInitialLoading(false);
    }
  }, [dependencies.aiAgent, loadCommands]);

  const sendPrompt = useCallback(
    async (prompt: string): Promise<void> => {
      const trimmedPrompt = prompt.trim();
      const workspaceKey = currentWorkspaceKeyRef.current;
      if (!trimmedPrompt || workspaceStateRef.current.isAiAgentSending) return;

      const requestId = sendRequestSequenceRef.current + 1;
      sendRequestSequenceRef.current = requestId;
      activeSendRequestsRef.current.set(workspaceKey, requestId);
      const userMessage: AiAgentMessage = {
        id: `user-${Date.now()}-${requestId}`,
        role: "user",
        content: trimmedPrompt,
        createdAt: new Date().toLocaleTimeString(),
      };

      traceLoadRequestRef.current += 1;
      updateWorkspaceState(workspaceKey, (state) => ({
        ...state,
        aiAgentMessages: [...state.aiAgentMessages, userMessage],
        aiAgentLatestResponse: null,
        aiAgentActivities: [],
        isAiAgentResponsePanelOpen: true,
        aiAgentSendError: null,
        isAiAgentSending: true,
      }));

      try {
        if (!dependencies.aiAgent.sendPrompt) {
          throw new Error("AI Agent prompt adapter unavailable");
        }

        // Privacy boundary: only the explicit, trimmed panel prompt crosses the port.
        const response = await dependencies.aiAgent.sendPrompt(trimmedPrompt);
        if (activeSendRequestsRef.current.get(workspaceKey) !== requestId) return;

        const assistantMessage: AiAgentMessage = {
          id: `assistant-${Date.now()}-${requestId}`,
          role: "assistant",
          content: response.text,
          createdAt: new Date().toLocaleTimeString(),
        };
        const responseActivities = parseAiAgentActivityEvents(response.metadata?.events);
        updateWorkspaceState(workspaceKey, (state) => ({
          ...state,
          aiAgentLatestResponse: response.text,
          aiAgentActivities: responseActivities,
          aiAgentMessages: [...state.aiAgentMessages, assistantMessage],
          aiAgentSendError: null,
        }));
        if (currentWorkspaceKeyRef.current === workspaceKey) setInitialError(null);
      } catch (error) {
        if (activeSendRequestsRef.current.get(workspaceKey) !== requestId) return;
        updateWorkspaceState(workspaceKey, (state) => ({
          ...state,
          aiAgentSendError: getErrorMessage(error),
        }));
        console.error("[AiAgent] Failed to send AI Agent prompt", {
          errorType: getErrorType(error),
        });
      } finally {
        if (activeSendRequestsRef.current.get(workspaceKey) === requestId) {
          activeSendRequestsRef.current.delete(workspaceKey);
          updateWorkspaceState(workspaceKey, (state) => ({
            ...state,
            isAiAgentSending: false,
          }));
          if (currentWorkspaceKeyRef.current === workspaceKey) {
            void loadRecentTraceActivities("append", workspaceKey);
          }
        }
      }
    },
    [dependencies.aiAgent, loadRecentTraceActivities, updateWorkspaceState],
  );

  const closeResponsePanel = useCallback((): void => {
    updateWorkspaceState(currentWorkspaceKeyRef.current, (state) => ({
      ...state,
      isAiAgentResponsePanelOpen: false,
    }));
  }, [updateWorkspaceState]);

  useEffect(
    () => () => {
      configurationRequestRef.current += 1;
      invalidateWorkspaceRequests();
      activeSendRequestsRef.current.clear();
    },
    [invalidateWorkspaceRequests],
  );

  useEffect(() => {
    void loadConfiguration();
  }, [loadConfiguration]);

  useEffect(() => {
    if (!dependencies.deferWorkspaceActivation) void loadCommands();
  }, [dependencies.deferWorkspaceActivation, loadCommands]);

  useEffect(() => {
    if (
      dependencies.deferWorkspaceActivation ||
      isInitialLoading ||
      dependencies.isWorkspaceLoading
    ) {
      return;
    }

    const workspaceKey = getAiAgentWorkspaceStateKey(dependencies.workspaceInfo);
    if (workspaceKey === currentWorkspaceKeyRef.current) {
      if (!workspaceStateCacheRef.current.has(workspaceKey)) {
        activateWorkspaceState(workspaceKey);
      }
      return;
    }

    saveCurrentWorkspaceState();
    invalidateWorkspaceRequests();
    activateWorkspaceState(workspaceKey);
    setCommands([]);
    setCommandsError(null);
    setIsCommandsLoading(false);
    void loadCommands(workspaceKey);
  }, [
    activateWorkspaceState,
    dependencies.deferWorkspaceActivation,
    dependencies.isWorkspaceLoading,
    dependencies.workspaceInfo,
    invalidateWorkspaceRequests,
    isInitialLoading,
    loadCommands,
    saveCurrentWorkspaceState,
  ]);

  const panelMessages = useMemo(() => toAiAgentPanelMessages(messages), [messages]);
  const workspaceCollaborator = useMemo<AiAgentWorkspaceCollaborator>(
    () => ({ beginWorkspaceSwitch, activateWorkspace, loadCommands }),
    [activateWorkspace, beginWorkspaceSwitch, loadCommands],
  );

  return {
    settings,
    status,
    commands,
    isCommandsLoading,
    commandsError,
    messages,
    panelMessages,
    latestResponse,
    activities,
    isResponsePanelOpen,
    isResponsePanelVisible: isResponsePanelOpen || isSending,
    isSending,
    sendError,
    isInitialLoading,
    initialError,
    panelError: sendError ?? initialError,
    isEnabled: settings?.enabled ?? status?.enabled ?? false,
    isAvailable: status?.available ?? false,
    workspaceCollaborator,
    loadConfiguration,
    loadCommands,
    refreshStatus,
    saveSettings,
    installPiAgent,
    sendPrompt,
    closeResponsePanel,
  };
}
