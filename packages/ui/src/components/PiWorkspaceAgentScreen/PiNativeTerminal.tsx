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

export function PiNativeTerminal(props: PiNativeTerminalProps): JSX.Element {
  return (
    <AgentTerminalView
      {...props}
      terminalLabel="Interactive Pi terminal"
      loadingLabel="Attaching to Pi…"
      hostAttributes={{ "data-pi-native-terminal": "true" }}
      encodeKey={encodePiKey}
    />
  );
}
