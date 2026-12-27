// ---------------------------------------------------------------------------
// @ide/ui – EditorTab
// Single tab component: file name, close button, active indicator,
// dirty dot, VS‑Code style accent border on active tab.
// ---------------------------------------------------------------------------

import type { EditorTab as EditorTabType } from "@ide/contracts";
import { Icon } from "../ui/Icon";
import { iconForFile } from "../FileTree/FileTreeItem";

export interface EditorTabProps {
  tab: EditorTabType;
  label?: string;
  /** Called when the user clicks the tab to activate it. */
  onActivate: (filePath: string) => void;
  /** Called when the user clicks the close button. */
  onClose: (filePath: string) => void;
  /** Called when the user right-clicks the tab. */
  onContextMenu?: (filePath: string, point: { x: number; y: number }) => void;
}

export function EditorTab({ tab, label, onActivate, onClose, onContextMenu }: EditorTabProps): JSX.Element {
  const tabClass = tab.isActive ? "editor-tab editor-tab--active" : "editor-tab";
  const fileName = label ?? tab.filePath.split("/").pop() ?? tab.filePath;
  const { type: iconType, colorClass } = iconForFile(fileName);

  return (
    <div
      className={tabClass}
      onClick={() => onActivate(tab.filePath)}
      onContextMenu={(event) => {
        if (!onContextMenu) return;
        event.preventDefault();
        onContextMenu(tab.filePath, { x: event.clientX, y: event.clientY });
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onActivate(tab.filePath);
        }
      }}
      role="tab"
      tabIndex={0}
      aria-selected={tab.isActive}
      data-path={tab.filePath}
      title={tab.filePath}
    >
      {/* Unified file icon matching FileTree */}
      <Icon type={iconType} size={14} className={`shrink-0 ${colorClass}`} />

      <span className="truncate max-w-[160px]">{fileName}</span>

      {tab.isDirty && (
        <span
          className="inline-block h-2 w-2 rounded-full bg-[var(--accent-yellow)] ml-1"
          aria-label="Unsaved changes"
        />
      )}

      <button
        className="editor-tab-close ml-1"
        onClick={(e) => {
          e.stopPropagation();
          onClose(tab.filePath);
        }}
        aria-label={`Close ${tab.filePath}`}
      >
        <Icon type="close" size={10} />
      </button>
    </div>
  );
}
