import type { ReactNode } from "react";

export interface PanelLayoutActivityGroup {
  readonly id: string;
  readonly label: string;
  readonly title?: string;
  readonly badge?: number;
}

export interface PanelLayoutActivityContribution extends PanelLayoutActivityGroup {
  readonly group?: PanelLayoutActivityGroup;
  readonly content: ReactNode;
}

interface ActivityEntry extends PanelLayoutActivityGroup {
  readonly views: PanelLayoutActivityContribution[];
}

const RESERVED_ACTIVITY_IDS = new Set(["explorer", "search", "docs", "settings"]);

function hasActivityLabel(entry: PanelLayoutActivityGroup | undefined): entry is PanelLayoutActivityGroup {
  return Boolean(entry && typeof entry.id === "string" && entry.id.length > 0 &&
    entry.id.trim() === entry.id && typeof entry.label === "string" && entry.label.trim() &&
    (entry.title === undefined || typeof entry.title === "string"));
}

/** Place a group at the first contributed view. Standalone views keep their order. */
export function organiseActivities(contributions: readonly PanelLayoutActivityContribution[]) {
  const ids = new Set(RESERVED_ACTIVITY_IDS);
  const views = contributions.filter((view) => {
    if (!hasActivityLabel(view) || ids.has(view.id) || !Object.hasOwn(view, "content")) return false;
    ids.add(view.id);
    return true;
  });
  const entries = new Map<string, ActivityEntry>();
  const entryByView = new Map<string, ActivityEntry>();
  for (const view of views) {
    const group = view.group;
    const placement = hasActivityLabel(group) && !ids.has(group.id) ? group : view;
    let entry = entries.get(placement.id);
    if (!entry) {
      entry = { id: placement.id, label: placement.label, title: placement.title, badge: placement.badge, views: [] };
      entries.set(entry.id, entry);
    }
    entry.views.push(view);
    entryByView.set(view.id, entry);
  }
  return { entries, entryByView };
}
