import type { AgentTerminalFeedSource } from "@ide/contracts";
import { AgentTerminalView, type AgentTerminalViewProps } from "../AgentTerminal/AgentTerminalView";

export type PiTerminalFeedSource = AgentTerminalFeedSource;
export type { AgentTerminalFeedEvent as PiTerminalFeedEvent } from "@ide/contracts";
export type PiNativeTerminalProps = Pick<AgentTerminalViewProps, "feed" | "isRunning" | "isLoading" | "onData" | "onResize">;

function encodePiKey(event: KeyboardEvent): string | undefined {
  if (event.type !== "keydown" || event.key !== "Enter" || event.ctrlKey || event.metaKey) return;
  if (event.shiftKey && !event.altKey) return "\u001b[13;2u";
  if (event.altKey && !event.shiftKey) return "\u001b[13;3u";
}

function supportsPiSize(cols: number, rows: number): boolean {
  return Number.isInteger(cols) && Number.isInteger(rows) &&
    cols >= 2 && cols <= 500 && rows >= 2 && rows <= 500;
}

export function PiNativeTerminal(props: PiNativeTerminalProps): JSX.Element {
  return (
    <AgentTerminalView
      {...props}
      terminalLabel="Interactive Pi terminal"
      loadingLabel="Attaching to Pi…"
      hostAttributes={{ "data-pi-native-terminal": "true" }}
      supportsSize={supportsPiSize}
      encodeKey={encodePiKey}
    />
  );
}
