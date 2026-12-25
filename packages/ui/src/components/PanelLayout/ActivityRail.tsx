import { type KeyboardEvent, type Ref, useRef } from "react";
import type { PanelLayoutActivityGroup } from "./activityContributions";
import { useVisibleToolTab } from "./useVisibleToolTab";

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

function RailButton({ label, caption = label, title, controls, expanded, disabled, onToggle }: RailAction) {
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
      <span className="activity-rail-label" aria-hidden="true">{caption}</span>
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
              className={`activity-rail-tab ${selected ? "activity-rail-tab--active" : ""}`}
              role="tab"
              tabIndex={selected ? 0 : -1}
              aria-selected={selected}
              aria-controls={panelId}
              aria-label={tab.label}
              title={tab.title ?? tab.label}
              onClick={() => onSelect(tab.id)}
              onKeyDown={event => navigate(event, index)}
            >
              <span className="activity-rail-label" aria-hidden="true">{tab.label}</span>
            </button>
          );
        })}
      </div>
      {(agent || sidebar) && (
        <div className="activity-rail-actions">
          {agent && <RailButton {...agent} />}
          {sidebar && (
            <RailButton
              label={sidebar.expanded ? "Collapse sidebar" : "Expand sidebar"}
              caption="Sidebar"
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
