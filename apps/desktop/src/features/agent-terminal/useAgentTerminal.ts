import type {
  AgentTerminalAttachment,
  AgentTerminalDetachedBinding,
  AgentTerminalOutputEvent,
  AgentTerminalProcessAuthority,
  AgentTerminalSessionSnapshot,
  AgentTerminalSessionSummary,
  WorkspaceInfo,
} from "@ide/contracts";
import type { AgentTerminalPort, AgentTerminalUnsubscribe } from "@ide/web-core/ports";
import { AgentTerminalUnavailableError } from "@ide/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentTerminalFeed } from "./AgentTerminalFeed";
import { AgentTerminalInputQueue } from "./AgentTerminalInputQueue";
import { AttachmentQueue } from "./AttachmentQueue";
import { LatestResizeQueue } from "./LatestResizeQueue";

const attachmentQueue = new AttachmentQueue();

interface AgentTerminalOptions<Version extends number> {
  port: AgentTerminalPort<Version>;
  workspace: WorkspaceInfo | null;
  viewId: string;
  initialSize: { cols: number; rows: number };
  onReady?(): void;
  openDetachedWindow?(workspaceId: string): Promise<AgentTerminalDetachedBinding>;
}

export function terminalFailureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Unexpected agent terminal error";
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

interface TerminalAttachmentAuthority {
  readonly feed: AgentTerminalFeed;
  readonly attachmentRequestId: number;
  readonly workspaceId: string;
  readonly processGeneration: number;
  readonly attachmentGeneration: number;
}

interface TerminalViewState<Version extends number> {
  readonly feed: AgentTerminalFeed;
  readonly attachment: AgentTerminalAttachment<Version> | null;
  readonly isAttaching: boolean;
  readonly error: string | null;
  readonly attachmentFailure: string | null;
}

function emptyTerminalView<Version extends number>(
  feed: AgentTerminalFeed, hasWorkspace: boolean,
): TerminalViewState<Version> {
  return { feed, attachment: null, isAttaching: hasWorkspace, error: null, attachmentFailure: null };
}

function projectSessionSummary(
  session: AgentTerminalSessionSnapshot | AgentTerminalSessionSummary,
): AgentTerminalSessionSummary {
  return {
    workspaceId: session.workspaceId,
    workspaceName: session.workspaceName,
    sessionId: session.sessionId,
    processState: session.processState,
    processGeneration: session.processGeneration,
    lastActivityAt: session.lastActivityAt,
    attachedViewCount: session.attachedViewCount,
  };
}

function projectRetainedSessionSummaries<Version extends number>(
  attachment: AgentTerminalAttachment<Version>,
): AgentTerminalAttachment<Version> {
  return {
    ...attachment,
    sessions: attachment.sessions.map(projectSessionSummary),
  };
}

/** Owns one renderer attachment while the backend retains process lifetime. */
export function useAgentTerminal<Version extends number>({
  port,
  workspace,
  viewId,
  initialSize,
  onReady,
  openDetachedWindow,
}: AgentTerminalOptions<Version>) {
  const terminalFeed = useMemo(() => new AgentTerminalFeed(), [port, workspace?.id, workspace?.rootPath]);
  const activeFeedRef = useRef(terminalFeed);
  activeFeedRef.current = terminalFeed;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const viewIdRef = useRef(viewId);
  const terminalSizeRef = useRef(initialSize);
  const terminalSizeRevisionRef = useRef(0);
  const inputQueue = useMemo(() => new AgentTerminalInputQueue<TerminalAttachmentAuthority>(), []);
  const sessionGenerationRef = useRef(-1);
  const feedGenerationRef = useRef(-1);
  const feedSequenceRef = useRef(-1);
  const attachmentRequestRef = useRef(0);
  const attachmentAuthorityRef = useRef<TerminalAttachmentAuthority | null>(null);
  const resizeQueue = useMemo(() => new LatestResizeQueue<TerminalAttachmentAuthority>(), []);
  const currentWorkspaceIdRef = useRef<string | null>(workspace?.id ?? null);
  currentWorkspaceIdRef.current = workspace?.id ?? null;

  const currentPortRef = useRef(port);
  currentPortRef.current = port;

  const captureAttachment = useCallback(() => {
    const id = attachmentRequestRef.current;
    return () => mountedRef.current && attachmentRequestRef.current === id && currentPortRef.current === port &&
      currentWorkspaceIdRef.current === workspace?.id && activeFeedRef.current === terminalFeed;
  }, [port, terminalFeed, workspace?.id]);

  const hasWorkspace = Boolean(workspace);
  const [attachmentAttempt, setAttachmentAttempt] = useState(0);
  const [viewState, setViewState] = useState<TerminalViewState<Version>>(
    () => emptyTerminalView(terminalFeed, hasWorkspace),
  );
  const view = viewState.feed === terminalFeed ? viewState : emptyTerminalView<Version>(terminalFeed, hasWorkspace);
  const updateView = useCallback((update: (state: TerminalViewState<Version>) => TerminalViewState<Version>) => {
    setViewState((previous) => {
      if (!mountedRef.current || activeFeedRef.current !== terminalFeed) return previous;
      return update(previous.feed === terminalFeed ? previous : emptyTerminalView(terminalFeed, hasWorkspace));
    });
  }, [hasWorkspace, terminalFeed]);
  const setAttachment = useCallback((next: AgentTerminalAttachment<Version> | null |
    ((current: AgentTerminalAttachment<Version> | null) => AgentTerminalAttachment<Version> | null)) => {
    updateView((state) => ({ ...state, attachment: typeof next === "function" ? next(state.attachment) : next }));
  }, [updateView]);
  const setIsAttaching = useCallback((isAttaching: boolean) =>
    updateView((state) => ({ ...state, isAttaching })), [updateView]);
  const setError = useCallback((error: string | null) =>
    updateView((state) => ({ ...state, error })), [updateView]);
  const failedRequest = view.attachmentFailure ? attachmentRequestRef.current : null;
  const retryAttachment = useCallback(() => {
    if (failedRequest === null || !mountedRef.current || !workspace ||
        activeFeedRef.current !== terminalFeed || attachmentRequestRef.current !== failedRequest ||
        attachmentAuthorityRef.current !== null) return;
    attachmentRequestRef.current += 1;
    updateView(state => ({ ...state, isAttaching: true, error: null, attachmentFailure: null }));
    setAttachmentAttempt(attempt => attempt + 1);
  }, [failedRequest, terminalFeed, updateView, workspace]);

  const advanceAttachmentAuthority = useCallback(
    (workspaceId: string, processGeneration: number): void => {
      const current = attachmentAuthorityRef.current;
      if (
        current &&
        current.workspaceId === workspaceId &&
        current.attachmentRequestId === attachmentRequestRef.current &&
        processGeneration > current.processGeneration
      ) {
        attachmentAuthorityRef.current = { ...current, processGeneration };
        inputQueue.retire();
      }
    },
    [inputQueue],
  );

  const requestResize = useCallback(
    (authority: TerminalAttachmentAuthority, cols: number, rows: number): void => {
      if (
        !mountedRef.current || attachmentAuthorityRef.current !== authority ||
        activeFeedRef.current !== authority.feed ||
        attachmentRequestRef.current !== authority.attachmentRequestId ||
        currentWorkspaceIdRef.current !== authority.workspaceId
      ) {
        return;
      }

      resizeQueue.submit(authority, async () => {
        if (!mountedRef.current || attachmentAuthorityRef.current !== authority ||
          activeFeedRef.current !== authority.feed ||
          attachmentRequestRef.current !== authority.attachmentRequestId ||
          currentWorkspaceIdRef.current !== authority.workspaceId) return;
        try {
          await port.resize({ workspaceId: authority.workspaceId, cols, rows,
            processGeneration: authority.processGeneration, attachmentGeneration: authority.attachmentGeneration });
        } catch (resizeFailure) {
          if (
            mountedRef.current && attachmentAuthorityRef.current === authority &&
            activeFeedRef.current === authority.feed &&
            attachmentRequestRef.current === authority.attachmentRequestId &&
            currentWorkspaceIdRef.current === authority.workspaceId
          ) {
            setError(terminalFailureMessage(resizeFailure));
          }
        }
      });
    },
    [port, resizeQueue, setError],
  );

  const applyAttachment = useCallback(
    (next: AgentTerminalAttachment<Version>): void => {
      const generation = next.session.processGeneration;
      if (
        !mountedRef.current || activeFeedRef.current !== terminalFeed ||
        currentWorkspaceIdRef.current !== next.session.workspaceId ||
        (attachmentAuthorityRef.current !== null &&
          attachmentAuthorityRef.current.attachmentGeneration !== next.attachmentGeneration) ||
        generation < sessionGenerationRef.current ||
        generation < feedGenerationRef.current ||
        (generation === feedGenerationRef.current &&
          next.transcriptSequence < feedSequenceRef.current)
      ) {
        return;
      }

      const projected = projectRetainedSessionSummaries(next);
      advanceAttachmentAuthority(projected.session.workspaceId, generation);
      sessionGenerationRef.current = generation;
      feedGenerationRef.current = generation;
      feedSequenceRef.current = projected.transcriptSequence;
      setAttachment(projected);
      terminalFeed.reset({
        workspaceId: projected.session.workspaceId,
        processGeneration: generation,
        sequence: projected.transcriptSequence,
        data: decodeBase64(projected.transcriptBase64),
      });
    },
    [advanceAttachmentAuthority, setAttachment, terminalFeed],
  );

  const refresh = useCallback(async (): Promise<void> => {
    if (!mountedRef.current || !workspace || activeFeedRef.current !== terminalFeed) return;
    const current = captureAttachment();
    const next = await port.snapshot(workspace.id);
    if (current()) applyAttachment(next);
  }, [applyAttachment, captureAttachment, port, terminalFeed, workspace]);

  useEffect(() => {
    const requestId = attachmentRequestRef.current + 1;
    attachmentRequestRef.current = requestId;
    attachmentAuthorityRef.current = null;
    inputQueue.retire();
    updateView(() => emptyTerminalView(terminalFeed, Boolean(workspace)));
    if (!workspace) return undefined;

    let disposed = false;
    let attachedGeneration: number | null = null;
    const subscriptions = new Set<AgentTerminalUnsubscribe>();
    let subscriptionsClosed = false;
    const capture = async (subscription: Promise<AgentTerminalUnsubscribe>) => {
      const unsubscribe = await subscription;
      if (subscriptionsClosed) unsubscribe();
      else subscriptions.add(unsubscribe);
    };
    const closeSubscriptions = () => {
      subscriptionsClosed = true;
      for (const unsubscribe of subscriptions) unsubscribe();
      subscriptions.clear();
    };
    const pendingOutput: AgentTerminalOutputEvent<Version>[] = [];
    sessionGenerationRef.current = -1;
    feedGenerationRef.current = -1;
    feedSequenceRef.current = -1;

    const setup = async (): Promise<void> => {
      try {
        await Promise.all([
          capture(port.subscribeOutput((event) => {
            if (
              disposed ||
              activeFeedRef.current !== terminalFeed ||
              currentWorkspaceIdRef.current !== workspace.id ||
              event.workspaceId !== workspace.id
            ) {
              return;
            }
            if (feedGenerationRef.current < 0) {
              pendingOutput.push(event);
              if (pendingOutput.length > 1000) pendingOutput.shift();
              return;
            }
            if (
              event.processGeneration !== feedGenerationRef.current ||
              event.sequence <= feedSequenceRef.current
            ) {
              return;
            }
            feedSequenceRef.current = event.sequence;
            terminalFeed.append({
              workspaceId: event.workspaceId,
              processGeneration: event.processGeneration,
              sequence: event.sequence,
              data: decodeBase64(event.dataBase64),
            });
          })),
          capture(port.subscribeStatus((event) => {
            const eventGeneration = event.session.processGeneration;
            if (
              disposed ||
              activeFeedRef.current !== terminalFeed ||
              currentWorkspaceIdRef.current !== workspace.id ||
              event.session.workspaceId !== workspace.id ||
              eventGeneration < sessionGenerationRef.current ||
              eventGeneration < feedGenerationRef.current
            ) {
              return;
            }

            advanceAttachmentAuthority(event.session.workspaceId, eventGeneration);
            sessionGenerationRef.current = eventGeneration;
            setAttachment((current) => {
              if (
                !current ||
                current.session.workspaceId !== workspace.id ||
                eventGeneration < current.session.processGeneration
              ) {
                return current;
              }
              return {
                ...current,
                session: event.session,
                sessions: current.sessions.map((session) =>
                  projectSessionSummary(
                    session.workspaceId === event.session.workspaceId ? event.session : session,
                  ),
                ),
              };
            });
            void port
              .snapshot(workspace.id)
              .then((next) => {
                if (!disposed && activeFeedRef.current === terminalFeed && currentWorkspaceIdRef.current === workspace.id) {
                  applyAttachment(next);
                }
              })
              .catch(() => undefined);
          })),
        ]);
        if (disposed || activeFeedRef.current !== terminalFeed) return;

        const size = terminalSizeRef.current;
        const sizeRevision = terminalSizeRevisionRef.current;
        const next = await attachmentQueue.run(port, workspace.id, viewIdRef.current, async () => {
          if (disposed || activeFeedRef.current !== terminalFeed) return null;
          const result = await port.attach({
            workspaceId: workspace.id,
            workspaceName: workspace.name,
            viewId: viewIdRef.current,
            cols: size.cols,
            rows: size.rows,
          });
          if (disposed || activeFeedRef.current !== terminalFeed || attachmentRequestRef.current !== requestId) {
            await port.detach({ workspaceId: workspace.id, viewId: viewIdRef.current,
              attachmentGeneration: result.attachmentGeneration });
            return null;
          }
          attachedGeneration = result.attachmentGeneration;
          return result;
        });
        if (!next || disposed || activeFeedRef.current !== terminalFeed || attachmentRequestRef.current !== requestId) return;

        applyAttachment(next);
        if (next.session.workspaceId === workspace.id) {
          attachmentAuthorityRef.current = {
            feed: terminalFeed,
            attachmentRequestId: requestId,
            workspaceId: workspace.id,
            attachmentGeneration: next.attachmentGeneration,
            processGeneration: Math.max(
              next.session.processGeneration,
              sessionGenerationRef.current,
            ),
          };
        }
        for (const event of pendingOutput
          .filter(
            (candidate) =>
              candidate.processGeneration === feedGenerationRef.current &&
              candidate.sequence > feedSequenceRef.current,
          )
          .sort((left, right) => left.sequence - right.sequence)) {
          feedSequenceRef.current = event.sequence;
          terminalFeed.append({
            workspaceId: event.workspaceId,
            processGeneration: event.processGeneration,
            sequence: event.sequence,
            data: decodeBase64(event.dataBase64),
          });
        }
        if (terminalSizeRevisionRef.current !== sizeRevision) {
          const authority = attachmentAuthorityRef.current;
          const latestSize = terminalSizeRef.current;
          if (authority) requestResize(authority, latestSize.cols, latestSize.rows);
        }
        setIsAttaching(false);
        onReady?.();
      } catch (attachFailure) {
        closeSubscriptions();
        if (attachmentAuthorityRef.current?.attachmentRequestId === requestId) {
          attachmentAuthorityRef.current = null;
        }
        if (!disposed && attachmentRequestRef.current === requestId) {
          const error = terminalFailureMessage(attachFailure);
          const attachmentFailure = attachFailure instanceof AgentTerminalUnavailableError
            ? error
            : "Could not open the agent terminal.";
          updateView(state => ({ ...state, isAttaching: false, error, attachmentFailure }));
        }
      }
    };

    void setup();
    return () => {
      disposed = true;
      if (attachmentRequestRef.current === requestId) {
        attachmentRequestRef.current += 1;
        inputQueue.retire();
      }
      if (attachmentAuthorityRef.current?.attachmentRequestId === requestId) {
        attachmentAuthorityRef.current = null;
      }
      closeSubscriptions();
      if (attachedGeneration !== null) {
        const generation = attachedGeneration;
        attachedGeneration = null;
        void attachmentQueue
          .run(port, workspace.id, viewIdRef.current, () => port.detach({ workspaceId: workspace.id,
            viewId: viewIdRef.current, attachmentGeneration: generation }))
          .catch(() => undefined);
      }
    };
  }, [
    advanceAttachmentAuthority,
    applyAttachment,
    attachmentAttempt,
    inputQueue,
    port,
    onReady,
    requestResize,
    setAttachment,
    setIsAttaching,
    terminalFeed,
    updateView,
    workspace,
  ]);

  const write = useCallback(
    (data: string): void => {
      const authority = attachmentAuthorityRef.current;
      if (!mountedRef.current || activeFeedRef.current !== terminalFeed ||
        !workspace || !data || authority?.workspaceId !== workspace.id) return;
      const isAttached = captureAttachment();
      const isCurrent = () => isAttached() && attachmentAuthorityRef.current === authority;
      const queued = inputQueue.submit(authority, data, async (bytes) => {
        if (isCurrent())
          await port.write(workspace.id, bytes, authority.processGeneration, authority.attachmentGeneration);
      }, (writeFailure) => {
        if (isCurrent()) setError(terminalFailureMessage(writeFailure));
      });
      if (!queued) setError("Terminal input is busy. Paste at most 64 KiB at a time.");
    },
    [captureAttachment, inputQueue, port, setError, terminalFeed, workspace],
  );

  const resize = useCallback(
    (cols: number, rows: number): void => {
      if (!mountedRef.current || activeFeedRef.current !== terminalFeed) return;
      terminalSizeRef.current = { cols, rows };
      terminalSizeRevisionRef.current += 1;
      const authority = attachmentAuthorityRef.current;
      if (!workspace || !authority || authority.workspaceId !== workspace.id) return;
      requestResize(authority, cols, rows);
    },
    [requestResize, terminalFeed, workspace],
  );

  const start = useCallback(async (): Promise<void> => {
    if (!mountedRef.current || !workspace || activeFeedRef.current !== terminalFeed) return;
    const authority = attachmentAuthorityRef.current;
    const session = view.attachment?.session;
    if (!authority || !session || session.workspaceId !== workspace.id ||
        session.processGeneration !== authority.processGeneration ||
        (session.processState !== "stopped" && session.processState !== "exited" && session.processState !== "failed")) {
      setError("The Pi session changed. Review it before starting.");
      return;
    }
    setError(null);
    const size = terminalSizeRef.current;
    const sizeRevision = terminalSizeRevisionRef.current;
    const current = captureAttachment();
    try {
      const next = await port.start({ workspaceId: workspace.id,
        processGeneration: authority.processGeneration, attachmentGeneration: authority.attachmentGeneration,
        processState: session.processState }, size.cols, size.rows);
      if (!current()) return;
      applyAttachment(next);
      if (terminalSizeRevisionRef.current !== sizeRevision) {
        const authority = attachmentAuthorityRef.current;
        const latestSize = terminalSizeRef.current;
        if (authority) requestResize(authority, latestSize.cols, latestSize.rows);
      }
      onReady?.();
    } catch (startFailure) {
      if (current()) setError(terminalFailureMessage(startFailure));
    }
  }, [applyAttachment, captureAttachment, port, onReady, requestResize, setError, terminalFeed, view.attachment, workspace]);

  const stop = useCallback(async (expected: AgentTerminalProcessAuthority): Promise<void> => {
    if (!mountedRef.current || !workspace || activeFeedRef.current !== terminalFeed) return;
    const authority = attachmentAuthorityRef.current;
    if (!authority || expected.workspaceId !== workspace.id ||
        authority.processGeneration !== expected.processGeneration ||
        authority.attachmentGeneration !== expected.attachmentGeneration) {
      setError("The Pi session changed. Review it before stopping.");
      return;
    }
    setError(null);
    const current = captureAttachment();
    try {
      const next = await port.stop(expected, true);
      if (current()) applyAttachment(next);
    } catch (stopFailure) {
      if (current()) setError(terminalFailureMessage(stopFailure));
    }
  }, [applyAttachment, captureAttachment, port, setError, terminalFeed, workspace]);

  const openDetached = useCallback(async (): Promise<AgentTerminalDetachedBinding | null> => {
    if (!mountedRef.current || !workspace || !openDetachedWindow || activeFeedRef.current !== terminalFeed) return null;
    setError(null);
    const current = captureAttachment();
    try {
      const binding = await openDetachedWindow(workspace.id);
      if (!current()) return null;
      if (binding.workspaceId !== workspace.id) {
        setError(
          `The existing detached Agent remains pinned to ${binding.workspaceName}; close it before detaching ${workspace.name}.`,
        );
      }
      return binding;
    } catch (detachFailure) {
      if (current()) setError(terminalFailureMessage(detachFailure));
      return null;
    }
  }, [captureAttachment, openDetachedWindow, setError, terminalFeed, workspace]);

  return {
    workspace,
    attachment: view.attachment,
    session: view.attachment?.session ?? null,
    terminalFeed,
    isAttaching: view.isAttaching,
    error: view.error,
    attachmentFailure: view.attachmentFailure,
    viewId: viewIdRef.current,
    write,
    resize,
    refresh,
    retryAttachment,
    start,
    stop,
    openDetached,
  };
}
