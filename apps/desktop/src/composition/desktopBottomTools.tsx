import type { ComponentProps } from "react";
import { Icon, ProblemsPanel } from "@ide/ui";
import { HttpClientFeature } from "../features/http-client/HttpClientFeature";
import type { DesktopToolWindow } from "../features/shell/DesktopToolWindows";
import { WorkspaceTerminalPanel } from "../features/terminal/WorkspaceTerminalPanel";
import { DatabaseFeature } from "./DatabaseFeature";

interface Props {
  terminal: ComponentProps<typeof WorkspaceTerminalPanel>;
  http: ComponentProps<typeof HttpClientFeature>;
  database: ComponentProps<typeof DatabaseFeature>;
  problems: ComponentProps<typeof ProblemsPanel> & {
    projectContextAvailable: boolean;
  };
}

const severityOrder = ["error", "warning", "information", "info", "hint"] as const;

export function desktopBottomTools({ terminal, http, database, problems }: Props): DesktopToolWindow[] {
  const { projectContextAvailable, ...problemPanel } = problems;
  const tools: DesktopToolWindow[] = [
    {
      tab: { id: "terminal", label: "Terminal", icon: <Icon type="terminal" size={14} />, title: "Integrated terminal", scope: "core" },
      content: <WorkspaceTerminalPanel {...terminal} />,
    },
    {
      tab: { id: "http-client", label: "HTTP Client", title: "Send a bounded HTTP request and inspect its response", scope: "core" },
      content: <HttpClientFeature {...http} />,
      retainWhenInactive: true,
    },
    {
      tab: { id: "database", label: "Database", title: "Browse database providers and open their data tools", scope: "core" },
      content: visible => <DatabaseFeature {...database} visible={visible} />,
      retainWhenInactive: true,
    },
  ];
  if (projectContextAvailable || problemPanel.notice || problemPanel.pendingMessage || problemPanel.items.length > 0) {
    tools.push(problemsToolWindow(problemPanel));
  }
  return tools;
}

function problemsToolWindow(props: ComponentProps<typeof ProblemsPanel>): DesktopToolWindow {
  const { items, notice, pendingMessage } = props;
  const count = items.length;
  const severity = severityOrder.find(level => items.some(item => item.severity === level)) ?? "hint";
  const showCount = count > 0 || (!notice && !pendingMessage);
  return {
    tab: {
      id: "problems",
      label: notice ? "Problems · incomplete" : pendingMessage ? "Problems · checking" : "Problems",
      icon: <Icon type="circle-filled" size={10} />,
      title: notice ?? pendingMessage ?? "Problems in the current project",
      scope: "project",
      badge: showCount ? { count, severity, ariaLabel: `${count} ${count === 1 ? "problem" : "problems"}` } : undefined,
    },
    content: <ProblemsPanel {...props} />,
  };
}
