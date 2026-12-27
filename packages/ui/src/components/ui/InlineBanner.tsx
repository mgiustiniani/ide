import type { ReactNode } from "react";
import { Icon } from "./Icon";

export type InlineBannerTone = "error" | "warning" | "info" | "success";

export interface InlineBannerProps {
  tone?: InlineBannerTone;
  children: ReactNode;
  className?: string;
  onDismiss?: () => void;
}

const TONE_CLASSES: Record<InlineBannerTone, string> = {
  error: "border-[var(--accent-red)]/40 bg-[var(--danger-bg)] text-[var(--danger-text)]",
  warning: "border-[var(--accent-yellow)]/40 bg-[var(--warning-bg)] text-[var(--warning-text)]",
  success: "border-[var(--accent-green)]/40 bg-[var(--success-bg)] text-[var(--success-text)]",
  info: "border-[var(--border-default)] bg-[var(--highlight-bg)] text-[var(--text-primary)]",
};

/**
 * Consistent theme-tokenized inline alert/status banner for workbench feedback.
 */
export function InlineBanner({
  tone = "info",
  children,
  className = "",
  onDismiss,
}: InlineBannerProps): JSX.Element {
  return (
    <div
      role={tone === "error" || tone === "warning" ? "alert" : "status"}
      className={`flex items-start justify-between gap-2 border-b px-3 py-1.5 text-xs ${TONE_CLASSES[tone]} ${className}`.trim()}
    >
      <div className="min-w-0 flex-1">{children}</div>
      {onDismiss ? (
        <button
          type="button"
          aria-label="Dismiss notice"
          className="shrink-0 rounded p-0.5 opacity-75 hover:opacity-100"
          onClick={onDismiss}
        >
          <Icon type="close" size={11} />
        </button>
      ) : null}
    </div>
  );
}
