import { useCallback, useState } from "react";
import type { SettingsPanelSection } from "@ide/ui";

export function useSettingsController() {
  const [isOpen, setIsOpen] = useState(false);
  const [requestedSection, requestSection] = useState<SettingsPanelSection>();
  const open = useCallback((): void => setIsOpen(true), []);
  const close = useCallback((): void => {
    setIsOpen(false);
    requestSection(undefined);
  }, []);

  return { isOpen, open, close, requestedSection, requestSection };
}

export interface UseSettingsOpenCoordinatorDependencies {
  open: () => void;
  loadAiAgentConfiguration: () => Promise<unknown>;
  loadAiAgentCommands: () => Promise<unknown>;
  loadWorkspaceMetadata: () => Promise<unknown>;
  refreshJavaLanguage: () => Promise<unknown>;
  refreshRefactorKitStatus: () => Promise<unknown>;
}

/** Opens Settings and refreshes each independently owned settings section. */
export function useSettingsOpenCoordinator({
  open,
  loadAiAgentConfiguration,
  loadAiAgentCommands,
  loadWorkspaceMetadata,
  refreshJavaLanguage,
  refreshRefactorKitStatus,
}: UseSettingsOpenCoordinatorDependencies) {
  return useCallback((): void => {
    open();
    void loadAiAgentConfiguration();
    void loadAiAgentCommands();
    void loadWorkspaceMetadata();
    void refreshJavaLanguage();
    void refreshRefactorKitStatus();
  }, [
    loadAiAgentCommands,
    loadAiAgentConfiguration,
    loadWorkspaceMetadata,
    open,
    refreshJavaLanguage,
    refreshRefactorKitStatus,
  ]);
}
