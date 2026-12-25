export interface PanelDimension {
  preferred: number;
  size: number;
  min: number;
  max: number | undefined;
}

interface PanelPreference {
  preferred: number;
  minimum: number;
}

const hiddenPanel = { preferred: 0, minimum: 0 };
const preferredEditorMinimum = 440;

export function constrainPanel({ preferred, minimum }: PanelPreference, max?: number): PanelDimension {
  const min = Math.min(minimum, max ?? minimum);
  return { preferred, size: Math.max(min, Math.min(preferred, max ?? preferred)), min, max };
}

export function allocateWorkbenchWidth(
  width: number | undefined,
  sidebarLimit: number,
  left?: PanelPreference,
  right?: PanelPreference,
) {
  if (width === undefined) {
    return { sidebar: constrainPanel(left ?? hiddenPanel), dock: constrainPanel(right ?? hiddenPanel) };
  }

  const editorMinimum = Math.min(preferredEditorMinimum, Math.ceil(width / 2));
  const toolBudget = width - editorMinimum;
  const leftMinimum = Math.min(left?.minimum ?? 0, sidebarLimit, toolBudget);
  const rightMinimum = Math.min(right?.minimum ?? 0, Math.floor((width - leftMinimum) / 2));
  const combinedMinimum = leftMinimum + rightMinimum;
  const splitMinimums = combinedMinimum > toolBudget;
  const sidebarMinimum = splitMinimums ? Math.floor(toolBudget * leftMinimum / combinedMinimum) : leftMinimum;
  const dockMinimum = splitMinimums ? toolBudget - sidebarMinimum : rightMinimum;

  const sidebarMax = left ? Math.min(sidebarLimit, toolBudget - dockMinimum, width - 2 * dockMinimum) : 0;
  const sidebar = constrainPanel({ preferred: left?.preferred ?? 0, minimum: sidebarMinimum }, sidebarMax);
  const dockMax = right ? Math.min(toolBudget - sidebar.size, Math.floor((width - sidebar.size) / 2)) : 0;
  const dock = constrainPanel({ preferred: right?.preferred ?? 0, minimum: dockMinimum }, dockMax);
  return { sidebar, dock };
}
