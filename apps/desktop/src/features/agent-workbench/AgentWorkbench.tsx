import type { ReactNode } from "react";
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { LocalModelProfile } from "@ide/contracts";
import { Button } from "@ide/ui";
import type { AgentHarnessLaunchPort, AgentHarnessLaunchSnapshot, AgentHarnessSessionsPort } from "@ide/web-core/ports";
import { AgentHarnessSessionList } from "./AgentHarnessSessionList";
import { AgentHarnessConversations } from "./AgentHarnessConversations";
import { LocalModelHealthIndicator } from "./LocalModelHealthIndicator";
import { LocalModelLaunchForm } from "./LocalModelLaunchForm";
import type { LocalModelPresetStore } from "./localModelPresets";

type WorkbenchTab = "launch" | "sessions" | "history";

interface AgentWorkbenchProps {
  launcher: AgentHarnessLaunchPort;
  sessions?: AgentHarnessSessionsPort;
  localModelProfiles?: LocalModelPresetStore;
  workspaceAuthorityRevision?: number;
  workspaceId: string | null;
  generation: number;
  enabled: boolean;
  isWorkspaceCurrent(): boolean;
  openTerminal(): void;
  children: ReactNode;
}

interface ConfigurationAuthority {
  launcher: AgentHarnessLaunchPort;
  workspaceId: string;
  workspaceAuthorityRevision?: number;
  generation: number;
  id: string;
  discoveryId?: string;
}

interface FailedLaunch {
  launcher: AgentHarnessLaunchPort;
  workspaceId: string;
  workspaceAuthorityRevision?: number;
  generation: number;
  attempt: number;
}

function sameConfiguration(authority: ConfigurationAuthority, state: AgentHarnessLaunchSnapshot): boolean {
  return state.availability === "available" && state.authorized &&
    state.workspaceId === authority.workspaceId && state.generation === authority.generation &&
    state.harnesses.some((harness) => harness.id === authority.id &&
      harness.configuration === "local-model" && harness.discoveryId === authority.discoveryId);
}

function sameAuthority(expected: AgentHarnessLaunchSnapshot, current: AgentHarnessLaunchSnapshot): boolean {
  return expected.workspaceId === current.workspaceId && expected.generation === current.generation &&
    expected.availability === current.availability && expected.authorized === current.authorized &&
    expected.harnesses.length === current.harnesses.length &&
    expected.harnesses.every((item, index) => item.id === current.harnesses[index]?.id &&
      item.label === current.harnesses[index]?.label && item.configuration === current.harnesses[index]?.configuration &&
      item.discoveryId === current.harnesses[index]?.discoveryId && item.conversationHistory === current.harnesses[index]?.conversationHistory &&
      item.conversationFollowUp === current.harnesses[index]?.conversationFollowUp &&
      item.conversationStart === current.harnesses[index]?.conversationStart);
}

/** Presents discovered terminal harnesses alongside the existing workspace agent. */
export function AgentWorkbench({ launcher, sessions, localModelProfiles, workspaceAuthorityRevision, workspaceId, generation, enabled, isWorkspaceCurrent, openTerminal, children }: AgentWorkbenchProps) {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>("launch");
  const [failedLaunch, setFailedLaunch] = useState<FailedLaunch | null>(null);
  const [configuration, setConfiguration] = useState<ConfigurationAuthority | null>(null);
  const configurationAuthority = useRef<ConfigurationAuthority | null>(null);
  const launchAttempt = useRef(0);
  const launchAuthority = useRef<{ launcher: AgentHarnessLaunchPort; snapshot: AgentHarnessLaunchSnapshot; attempt: number } | null>(null);
  const subscribe = useCallback((listener: () => void) => launcher.subscribe(() => {
    const snapshot = launcher.getSnapshot();
    const configured = configurationAuthority.current;
    if (configured?.launcher === launcher && !sameConfiguration(configured, snapshot)) {
      configurationAuthority.current = null;
      setConfiguration(null);
    }
    const active = launchAuthority.current;
    if (active?.launcher === launcher && !sameAuthority(active.snapshot, snapshot)) {
      launchAuthority.current = null;
      launchAttempt.current += 1;
      setFailedLaunch(null);
    }
    listener();
  }), [launcher]);
  const state = useSyncExternalStore(subscribe, launcher.getSnapshot);
  useLayoutEffect(() => () => {
    launchAttempt.current += 1;
    launchAuthority.current = null;
    configurationAuthority.current = null;
  }, [launcher, workspaceId, workspaceAuthorityRevision, generation, enabled]);
  const current = () => {
    return enabled && isWorkspaceCurrent() && !!workspaceId && launcher.getSnapshot() === state &&
      state.workspaceId === workspaceId && state.generation === generation;
  };
  const ready = current() && state.availability !== "checking";
  const harnesses = ready && state.availability === "available" ? state.harnesses : [];
  const reportFailure = (attempt: number) => {
    const active = launchAuthority.current;
    if (active?.attempt === attempt && active.launcher === launcher &&
      launchAttempt.current === attempt && sameAuthority(active.snapshot, launcher.getSnapshot()) &&
      workspaceId && isWorkspaceCurrent()) {
      setFailedLaunch({ launcher, workspaceId, workspaceAuthorityRevision, generation, attempt });
    } else if (active?.attempt === attempt) {
      launchAuthority.current = null;
    }
  };
  const failedHere = failedLaunch?.launcher === launcher && failedLaunch.workspaceId === workspaceId &&
    failedLaunch.workspaceAuthorityRevision === workspaceAuthorityRevision &&
    failedLaunch.generation === generation && failedLaunch.attempt === launchAttempt.current;
  function showModelConfiguration(id: string) {
    const harness = state.harnesses.find((item) => item.id === id && item.configuration === "local-model");
    if (!current() || !workspaceId || !state.authorized || !harness) return;
    if (configuration?.id === id && configurationIsCurrent(configuration, state)) return;
    const authority = {
      launcher, workspaceId, workspaceAuthorityRevision, generation, id, discoveryId: harness.discoveryId,
    };
    configurationAuthority.current = authority;
    setConfiguration(authority);
    setActiveTab("launch");
  }

  function configurationIsCurrent(authority: ConfigurationAuthority, snapshot = launcher.getSnapshot()): boolean {
    return configurationAuthority.current === authority && authority.launcher === launcher &&
      authority.workspaceAuthorityRevision === workspaceAuthorityRevision &&
      isWorkspaceCurrent() && sameConfiguration(authority, snapshot);
  }

  async function inspectModels(authority: ConfigurationAuthority, port: number): Promise<readonly string[]> {
    const snapshot = launcher.getSnapshot();
    if (!launcher.discoverModels || !configurationIsCurrent(authority, snapshot)) {
      throw new Error("The local model selection is no longer current.");
    }
    const models = await launcher.discoverModels(authority.id, port, snapshot);
    if (!configurationIsCurrent(authority)) throw new Error("The local model selection is no longer current.");
    return models;
  }

  function closeConfiguration() {
    configurationAuthority.current = null;
    setConfiguration(null);
  }
  function start(harnessId: string, profile?: LocalModelProfile) {
    if (!current()) return;
    setFailedLaunch(null);
    const attempt = ++launchAttempt.current;
    openTerminal();
    if (!current() || !state.authorized || state.busy || state.refreshing || state.atCapacity) return;
    const form = profile ? configuration : null;
    if (profile && (!form || form.id !== harnessId || !configurationIsCurrent(form, state))) return;
    launchAuthority.current = { launcher, snapshot: state, attempt };
    const finish = (started: boolean) => {
      if (launchAuthority.current?.attempt !== attempt) return;
      if (!started) {
        reportFailure(attempt);
        return;
      }
      launchAuthority.current = null;
      if (form && configurationIsCurrent(form)) closeConfiguration();
    };
    try {
      const launch = profile ? launcher.start(harnessId, state, profile) : launcher.start(harnessId, state);
      return Promise.resolve(launch).then(finish, () => reportFailure(attempt));
    } catch { reportFailure(attempt); }
  }

  const showConfiguration = ready && configuration && configurationIsCurrent(configuration, state);
  const localModelHarness = harnesses.find((item) => item.configuration === "local-model");
  const hasSessions = Boolean(enabled && workspaceId && sessions);
  const hasHistory = Boolean(
    ready && workspaceId && workspaceAuthorityRevision &&
    (launcher.readConversationHistory || launcher.sendConversationTurn),
  );
  const effectiveTab: WorkbenchTab =
    activeTab === "sessions" && !hasSessions
      ? "launch"
      : activeTab === "history" && !hasHistory
        ? "launch"
        : activeTab;

  return (
    <section aria-label="AI Workbench" className="flex h-full min-h-0 flex-col">
      <div aria-label="Terminal agents" className="border-b border-[var(--border-default)] bg-[var(--surface-header)] px-2.5 py-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="tablist" aria-label="Agent workbench sections" className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === "launch"}
              onClick={() => setActiveTab("launch")}
              className={[
                "rounded-md border px-2.5 py-1 font-medium transition-colors",
                effectiveTab === "launch"
                  ? "border-[var(--border-active)] bg-[var(--highlight-bg)] text-[var(--text-primary)]"
                  : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--highlight-bg)] hover:text-[var(--text-primary)]",
              ].join(" ")}
            >
              Launch
            </button>
            {hasSessions && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === "sessions"}
                onClick={() => setActiveTab("sessions")}
                className={[
                  "rounded-md border px-2.5 py-1 font-medium transition-colors",
                  effectiveTab === "sessions"
                    ? "border-[var(--border-active)] bg-[var(--highlight-bg)] text-[var(--text-primary)]"
                    : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--highlight-bg)] hover:text-[var(--text-primary)]",
                ].join(" ")}
              >
                Sessions
              </button>
            )}
            {hasHistory && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === "history"}
                onClick={() => setActiveTab("history")}
                className={[
                  "rounded-md border px-2.5 py-1 font-medium transition-colors",
                  effectiveTab === "history"
                    ? "border-[var(--border-active)] bg-[var(--highlight-bg)] text-[var(--text-primary)]"
                    : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--highlight-bg)] hover:text-[var(--text-primary)]",
                ].join(" ")}
              >
                Conversations
              </button>
            )}
          </div>
          {ready && state.availability === "available" && launcher.refresh ? (
            <Button type="button" variant="secondary" size="sm" disabled={state.busy || state.refreshing}
              onClick={() => {
                if (current()) {
                  setFailedLaunch(null);
                  void launcher.refresh?.(state);
                }
              }}>
              {state.refreshing ? "Refreshing agents…" : "Refresh agents"}
            </Button>
          ) : null}
        </div>

        <div role="tabpanel" hidden={effectiveTab !== "launch"} className="mt-2">
          {!ready ? <p className="text-[var(--text-secondary)]">Terminal agent availability is not ready for this workspace.</p> :
            state.availability !== "available" ? <p className="text-[var(--text-secondary)]">{state.unavailableReason || "Workspace terminals are unavailable."}</p> :
            harnesses.length === 0 ? <p className="text-[var(--text-secondary)]">No additional terminal agents were found.</p> : (
              <div className="flex flex-wrap gap-2">
                {harnesses.map((harness) => (
                  <Button type="button" variant="secondary" size="sm" key={harness.id}
                    disabled={state.refreshing || (state.authorized &&
                      (state.busy || state.atCapacity || Boolean(harness.configuration && !launcher.discoverModels)))}
                    onClick={() => {
                      if (state.authorized && harness.configuration === "local-model") {
                        showModelConfiguration(harness.id);
                      } else {
                        start(harness.id);
                      }
                    }}>
                    {state.authorized
                      ? `${harness.configuration ? "Configure" : "Start"} ${harness.label}`
                      : `Open terminal to trust ${harness.label}`}
                  </Button>
                ))}
              </div>
            )}
          {ready && state.availability === "available" && state.authorized && localModelHarness && launcher.discoverModels ? (
            <LocalModelHealthIndicator
              disabled={Boolean(state.refreshing)}
              inspect={async (port) => {
                const snapshot = launcher.getSnapshot();
                if (!launcher.discoverModels || !current() || !sameAuthority(state, snapshot)) {
                  throw new Error("The workspace state changed. Retry the endpoint check.");
                }
                const models = await launcher.discoverModels(localModelHarness.id, port, snapshot);
                if (!current() || !sameAuthority(state, launcher.getSnapshot())) {
                  throw new Error("The workspace state changed. Retry the endpoint check.");
                }
                return models;
              }}
            />
          ) : null}
          {showConfiguration && configuration && launcher.discoverModels && <LocalModelLaunchForm
            key={configuration.id}
            canDiscover={!state.refreshing}
            canStart={!state.busy && !state.refreshing && !state.atCapacity}
            savedProfiles={localModelProfiles && workspaceAuthorityRevision ? {
              store: localModelProfiles,
              scope: { workspaceId: configuration.workspaceId, authorityRevision: workspaceAuthorityRevision, harnessId: configuration.id },
              isCurrent: () => configurationIsCurrent(configuration),
            } : undefined}
            inspect={(port) => inspectModels(configuration, port)}
            start={(profile) => start(configuration.id, profile)}
            close={closeConfiguration} />}
          {harnesses.length > 0 && !state.authorized ? <p className="mt-1 text-[var(--text-secondary)]">Trust workspace terminal execution before starting an agent.</p> : null}
          {harnesses.length > 0 && state.authorized && state.busy ? <p className="mt-1 text-[var(--text-secondary)]">Starting a terminal…</p> : null}
          {harnesses.length > 0 && state.authorized && !state.busy && state.atCapacity ? <p className="mt-1 text-[var(--text-secondary)]">Close a terminal before starting another agent.</p> : null}
          {ready && (state.error || failedHere) ? <p role="alert" className="mt-1 text-[var(--text-secondary)]">{state.error ?? "Could not start this agent. Check the terminal and try again."}</p> : null}
        </div>

        {hasSessions && sessions ? (
          <div role="tabpanel" hidden={effectiveTab !== "sessions"} className="mt-2">
            <AgentHarnessSessionList provider={sessions}
              workspaceId={workspaceId!} generation={generation} isWorkspaceCurrent={isWorkspaceCurrent}
              openTerminal={openTerminal} />
          </div>
        ) : null}
      </div>

      {hasHistory && workspaceId && workspaceAuthorityRevision ? (
        <div role="tabpanel" hidden={effectiveTab !== "history"} className="border-b border-[var(--border-default)]">
          <AgentHarnessConversations key={JSON.stringify([workspaceId, generation, workspaceAuthorityRevision])}
            launcher={launcher} workspaceId={workspaceId} generation={generation} authorityRevision={workspaceAuthorityRevision}
            isWorkspaceCurrent={isWorkspaceCurrent} />
        </div>
      ) : null}

      <div className="min-h-0 flex-1">{children}</div>
    </section>
  );
}
