import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XtermTerminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { terminalAppearanceOptions, useTerminalTheme } from "../Terminal/terminal-theme";

import type { AgentTerminalFeedSource } from "@ide/contracts";

export interface AgentTerminalViewProps {
  feed: AgentTerminalFeedSource;
  isRunning: boolean;
  isLoading?: boolean;
  onData(data: string): void;
  onResize(cols: number, rows: number): void;
  supportsSize(cols: number, rows: number): boolean;
  terminalLabel: string;
  loadingLabel: string;
  hostAttributes?: Record<`data-${string}`, string>;
  encodeKey?(event: KeyboardEvent): string | undefined;
}

/** Renders backend-owned terminal bytes without interpreting the conversation. */
export function AgentTerminalView({
  feed, isRunning, isLoading = false, onData, onResize, supportsSize,
  terminalLabel, loadingLabel, hostAttributes, encodeKey,
}: AgentTerminalViewProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<XtermTerminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const onDataRef = useRef(onData);
  const onResizeRef = useRef(onResize);
  const encodeKeyRef = useRef(encodeKey);
  const [isReady, setIsReady] = useState(false);

  onDataRef.current = onData;
  onResizeRef.current = onResize;
  encodeKeyRef.current = encodeKey;

  useLayoutEffect(() => {
    // Hide the old xterm before paint; its passive cleanup and replacement
    // can remain outside the layout-critical phase.
    if (hostRef.current) hostRef.current.style.visibility = "hidden";
  }, [feed]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    const terminal = new XtermTerminal({
      cols: 80,
      rows: 24,
      allowProposedApi: false,
      allowTransparency: false,
      convertEol: false,
      cursorBlink: true,
      cursorStyle: "block",
      disableStdin: false,
      fontFamily: '"JetBrains Mono", "Fira Code", monospace',
      fontSize: 13,
      scrollback: 10_000,
      ...terminalAppearanceOptions(host),
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(host);
    host.style.visibility = "";

    terminal.attachCustomKeyEventHandler((event) => {
      const bytes = encodeKeyRef.current?.(event);
      if (bytes === undefined) return true;
      onDataRef.current(bytes);
      return false;
    });

    const dataDisposable = terminal.onData((data) => onDataRef.current(data));
    const resizeDisposable = terminal.onResize(({ cols, rows }) => {
      if (supportsSize(cols, rows)) onResizeRef.current(cols, rows);
    });
    const unsubscribeFeed = feed.subscribe((event) => {
      if (event.kind === "reset") terminal.reset();
      if (event.data.length > 0) terminal.write(event.data);
    });

    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;
    setIsReady(true);

    const fit = (): void => {
      if (host.clientWidth <= 0 || host.clientHeight <= 0) return;
      try {
        const size = fitAddon.proposeDimensions();
        if (size && supportsSize(size.cols, size.rows)) fitAddon.fit();
      } catch {
        // A hidden activity can report transient zero geometry; the next
        // ResizeObserver notification will retry without affecting the PTY.
      }
    };
    const resizeObserver = new ResizeObserver(fit);
    resizeObserver.observe(host);
    queueMicrotask(fit);

    return () => {
      resizeObserver.disconnect();
      unsubscribeFeed();
      dataDisposable.dispose();
      resizeDisposable.dispose();
      terminal.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
  }, [feed, supportsSize]);

  useEffect(() => {
    if (terminalRef.current) terminalRef.current.options.disableStdin = !isRunning;
  }, [isRunning]);

  useTerminalTheme(terminalRef, hostRef);

  return (
    <div className="relative h-full min-h-0 w-full overflow-hidden bg-[var(--surface-editor)]">
      <div
        ref={hostRef}
        className="h-full min-h-0 w-full overflow-hidden px-1 py-1"
        aria-label={terminalLabel}
        {...hostAttributes}
      />
      {!isReady || isLoading ? (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[var(--surface-editor)]/90 text-xs text-[var(--text-secondary)]"
          role="status"
        >
          {loadingLabel}
        </div>
      ) : null}
    </div>
  );
}
