// ---------------------------------------------------------------------------
// @ide/ui – FileTreeItem
// Single file‑node row: extension‑detected icon, name, click handler,
// active state highlight, indent guide lines (VS‑Code style).
// ---------------------------------------------------------------------------

import type { FileNode } from "@ide/contracts";
import { Icon } from "../ui/Icon";
import type { IconType } from "../ui/Icon";

export interface FileTreeItemProps {
  node: FileNode;
  /** Depth level for indentation (0 = root). */
  depth: number;
  /** Whether this file is the currently selected item. */
  isActive: boolean;
  /** Called when the user clicks this file. */
  onSelect: (node: FileNode) => void;
  /** Called when the user opens the context menu for this file. */
  onOpenFileMenu?: (
    node: FileNode,
    row: HTMLElement,
    point?: { x: number; y: number },
  ) => void;
}

/**
 * Map a file extension to an icon type and colour class.
 * Falls back to a generic "file" icon.
 */
export function iconForFile(name: string): { type: IconType; colorClass: string } {
  const lower = name.toLowerCase();
  if (lower === "pom.xml") {
    return { type: "maven", colorClass: "text-[#e08855]" };
  }
  if (lower === "build.gradle" || lower === "build.gradle.kts" || lower === "settings.gradle" || lower === "settings.gradle.kts") {
    return { type: "gradle", colorClass: "text-[#57965c]" };
  }

  const ext = (lower.split(".").pop() ?? "");
  switch (ext) {
    case "java":
      return { type: "java", colorClass: "text-[#e08855]" };
    case "kt":
    case "kts":
      return { type: "kotlin", colorClass: "text-[#a571e6]" };
    case "rs":
      return { type: "rust", colorClass: "text-[#cf8e6d]" };
    case "py":
    case "pyi":
      return { type: "python", colorClass: "text-[#56a8f5]" };
    case "c":
    case "h":
      return { type: "c", colorClass: "text-[#56a8f5]" };
    case "cc":
    case "cpp":
    case "cxx":
    case "c++":
    case "hh":
    case "hpp":
    case "hxx":
    case "h++":
    case "ipp":
    case "tpp":
    case "ixx":
    case "cppm":
    case "ccm":
    case "cxxm":
      return { type: "cpp", colorClass: "text-[#a571e6]" };
    case "go":
      return { type: "go", colorClass: "text-[#56a8f5]" };
    case "scala":
    case "sc":
      return { type: "scala", colorClass: "text-[#db5c5c]" };
    case "m":
    case "mm":
      return { type: "objc", colorClass: "text-[#56a8f5]" };
    case "swift":
      return { type: "swift", colorClass: "text-[#e08855]" };
    case "groovy":
      return { type: "groovy", colorClass: "text-[#56a8f5]" };
    case "gradle":
      return { type: "gradle", colorClass: "text-[#57965c]" };
    case "cs":
    case "csx":
      return { type: "csharp", colorClass: "text-[#57965c]" };
    case "clj":
    case "cljs":
    case "cljc":
    case "edn":
      return { type: "clojure", colorClass: "text-[#57965c]" };
    case "tsx":
      return { type: "react", colorClass: "text-[#56a8f5]" };
    case "ts":
      return { type: "typescript", colorClass: "text-[#3574f0]" };
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return { type: "javascript", colorClass: "text-[#f2c55c]" };
    case "json":
      return { type: "json", colorClass: "text-[#57965c]" };
    case "css":
    case "scss":
    case "less":
      return { type: "css", colorClass: "text-[#56a8f5]" };
    case "html":
    case "htm":
      return { type: "html", colorClass: "text-[#e08855]" };
    case "xml":
      return { type: "xml", colorClass: "text-[#e08855]" };
    case "yml":
    case "yaml":
      return { type: "yaml", colorClass: "text-[#db5c5c]" };
    case "toml":
      return { type: "toml", colorClass: "text-[#a5aab5]" };
    case "sh":
    case "bash":
    case "zsh":
      return { type: "shell", colorClass: "text-[#57965c]" };
    case "adoc":
    case "asciidoc":
      return { type: "adoc", colorClass: "text-[#56a8f5]" };
    case "md":
    case "mdx":
      return { type: "markdown", colorClass: "text-[var(--text-secondary)]" };
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "svg":
    case "webp":
    case "ico":
      return { type: "image", colorClass: "text-[#a571e6]" };
    default:
      return { type: "file", colorClass: "text-[var(--text-muted)]" };
  }
}

export function FileTreeItem({ node, depth, isActive, onSelect, onOpenFileMenu }: FileTreeItemProps): JSX.Element {
  const indentPadding = depth * 16;
  const { type: iconType, colorClass } = iconForFile(node.name);

  return (
    <div
      className={`file-tree-row ${isActive ? "file-tree-row--active" : ""}`}
      style={{ paddingLeft: `${8 + indentPadding}px` }}
      onClick={() => onSelect(node)}
      onContextMenu={(event) => {
        if (!onOpenFileMenu) return;
        event.preventDefault();
        onOpenFileMenu(node, event.currentTarget, { x: event.clientX, y: event.clientY });
      }}
      onKeyDown={(event) => {
        if ((event.shiftKey && event.key === "F10") || event.key === "ContextMenu") {
          if (onOpenFileMenu) {
            event.preventDefault();
            onOpenFileMenu(node, event.currentTarget);
          }
        } else if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(node);
        }
      }}
      role="treeitem"
      tabIndex={0}
      aria-level={depth + 1}
      aria-selected={isActive}
      data-path={node.path}
      title={node.path}
    >
      {/* Indent guide lines (VS‑Code style) */}
      {depth > 0 && (
        <span className="indent-guides" aria-hidden="true">
          {Array.from({ length: depth }).map((_, i) => (
            <span
              key={i}
              className="indent-guide"
              style={{ left: `${i * 16 + 8}px` }}
            />
          ))}
        </span>
      )}

      <span className="w-3 shrink-0" aria-hidden="true" />
      <Icon type={iconType} size={15} className={`shrink-0 ${colorClass}`} />
      <span className="truncate ml-1">{node.name}</span>
    </div>
  );
}
