import { type KeyboardEvent, type Ref, useRef } from "react";
import { Icon, type IconType } from "../ui/Icon";
import type { PanelLayoutActivityGroup } from "./activityContributions";
import { useVisibleToolTab } from "./useVisibleToolTab";

function railIconForId(id: string): IconType {
  const key = id.toLowerCase();
  if (key === "explorer" || key.includes("file") || key.includes("workspace")) return "folder";
  if (key === "navigation" || key.includes("nav") || key.includes("symbol")) return "compass";
  if (key === "run" || key.includes("exec") || key.includes("debug") || key.includes("build")) return "play";
  if (key === "project" || key.includes("xcom") || key.includes("module")) return "layers";
  if (key.includes("git") || key.includes("source") || key.includes("scm")) return "git-branch";
  if (key.includes("search")) return "search";
  if (key.includes("db") || key.includes("data")) return "database";
  if (key.includes("http") || key.includes("api") || key.includes("request")) return "globe";
  if (key.includes("term")) return "terminal";
  if (key.includes("agent") || key.includes("ai")) return "sparkle";
  if (key.includes("lang") || key.includes("refactor") || key.includes("java") || key.includes("kotlin") || key.includes("tool")) return "wrench";
  if (key.includes("sidebar")) return "sidebar";
  return "layers";
}

interface RailAction {
  label: string;
  caption?: string;
  title?: string;
  controls?: string;
  expanded: boolean;
  disabled?: boolean;
  onToggle: () => void;
}

interface ActivityRailProps {
  elementRef: Ref<HTMLElement>;
  tabs: readonly PanelLayoutActivityGroup[];
  selectedId: string;
  idPrefix: string;
  panelId: string;
  onSelect: (id: string) => void;
  agent?: RailAction;
  sidebar?: Pick<RailAction, "expanded" | "onToggle">;
}

function tabAfterKey(tabs: readonly PanelLayoutActivityGroup[], index: number, key: string) {
  if (key === "Home") return tabs[0];
  if (key === "End") return tabs[tabs.length - 1];
  if (key === "ArrowUp" || key === "ArrowLeft") return tabs[(index - 1 + tabs.length) % tabs.length];
  if (key === "ArrowDown" || key === "ArrowRight") return tabs[(index + 1) % tabs.length];
}

function RailButton({ label, caption = label, title, controls, expanded, disabled, onToggle, icon }: RailAction & { icon?: IconType }) {
  return (
    <button
      type="button"
      className={`activity-rail-tab ${expanded ? "activity-rail-tab--active" : ""}`}
      aria-label={label}
      aria-expanded={expanded}
      aria-controls={controls}
      disabled={disabled}
      title={title ?? label}
      onClick={onToggle}
    >
      <Icon type={icon ?? railIconForId(label)} size={19} />
      <span className="sr-only">{caption}</span>
    </button>
  );
}

export function ActivityRail({ elementRef, tabs, selectedId, idPrefix, panelId, onSelect, agent, sidebar }: ActivityRailProps) {
  const { listRef, focusTab } = useVisibleToolTab("vertical", selectedId, tabs.map(tab => tab.id));
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = tabAfterKey(tabs, index, event.key);
    if (!next) return;
    event.preventDefault();
    focusTab(tabRefs.current.get(next.id));
    onSelect(next.id);
  }

  return (
    <nav ref={elementRef} className="activity-rail" aria-label="Primary activity">
      <div ref={listRef} className="activity-rail-tabs" role="tablist" aria-label="Sidebar views" aria-orientation="vertical">
        {tabs.map((tab, index) => {
          const selected = tab.id === selectedId;
          return (
            <button
              key={tab.id}
              id={`${idPrefix}-${tab.id}-tab`}
              ref={element => {
                if (element) tabRefs.current.set(tab.id, element);
                else tabRefs.current.delete(tab.id);
              }}
              type="button"
              className={`activity-rail-tab relative ${selected ? "activity-rail-tab--active" : ""}`}
              role="tab"
              tabIndex={selected ? 0 : -1}
              aria-selected={selected}
              aria-controls={panelId}
              aria-label={tab.badge && tab.badge > 0 ? `${tab.label} (${tab.badge})` : tab.label}
              title={tab.title ?? tab.label}
              onClick={() => onSelect(tab.id)}
              onKeyDown={event => navigate(event, index)}
            >
              <Icon type={railIconForId(tab.id)} size={19} />
              {tab.badge && tab.badge > 0 ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-1 top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[var(--badge-bg)] px-1 text-[9px] font-semibold leading-none text-[var(--badge-text)]"
                >
                  {tab.badge > 99 ? "99+" : tab.badge}
                </span>
              ) : null}
              <span className="sr-only">{tab.label}</span>
            </button>
          );
        })}
      </div>
      {(agent || sidebar) && (
        <div className="activity-rail-actions">
          {agent && <RailButton {...agent} icon="sparkle" />}
          {sidebar && (
            <RailButton
              label={sidebar.expanded ? "Collapse sidebar" : "Expand sidebar"}
              caption="Sidebar"
              icon="sidebar"
              expanded={sidebar.expanded}
              controls={panelId}
              onToggle={() => {
                if (!sidebar.expanded) focusTab(tabRefs.current.get(selectedId));
                sidebar.onToggle();
              }}
            />
          )}
        </div>
      )}
    </nav>
  );
}
