import { Fragment, memo, useState, type ReactNode } from "react";
import { BottomPanel, type BottomPanelTab } from "@ide/ui";

export interface DesktopToolWindow {
  tab: Omit<BottomPanelTab, "isActive">;
  content: ReactNode | ((visible: boolean) => ReactNode);
  /** Once opened, keep the tool mounted while another tool is selected or the panel is collapsed. */
  retainWhenInactive?: boolean;
}

interface Props {
  tools: readonly DesktopToolWindow[];
  activeId: string | null;
  activate: (id: string) => void;
  visible?: boolean;
}

function renderContent(content: DesktopToolWindow["content"], visible: boolean) {
  return typeof content === "function" ? content(visible) : content;
}

function RetainedTool({ content, visible }: { content: DesktopToolWindow["content"]; visible: boolean }) {
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);
  if (!visible && !opened) return null;
  return <div className={visible ? "contents" : "hidden"} hidden={!visible}>{renderContent(content, visible)}</div>;
}

export const DesktopToolWindows = memo(function DesktopToolWindows({ tools, activeId, activate, visible = true }: Props) {
  const tabs = tools.map(({ tab }) => ({ ...tab, isActive: tab.id === activeId }));
  return (
    <BottomPanel tabs={tabs} onTabActivate={activate}>
      {tools.map(({ tab, content, retainWhenInactive }) => {
        const shown = visible && tab.id === activeId;
        if (retainWhenInactive) return <RetainedTool key={tab.id} content={content} visible={shown} />;
        return shown ? <Fragment key={tab.id}>{renderContent(content, true)}</Fragment> : null;
      })}
    </BottomPanel>
  );
});
