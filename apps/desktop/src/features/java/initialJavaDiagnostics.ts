const DIAGNOSTIC_REPLY_WAIT_MS = 4_000;

export function watchInitialJavaDiagnostics(
  isWaiting: () => boolean,
  revalidate: () => Promise<void>,
  onMissing: () => void,
): () => void {
  let replyTimer: ReturnType<typeof setTimeout> | undefined;
  const retryTimer = setTimeout(() => {
    if (!isWaiting()) return;
    replyTimer = setTimeout(() => {
      if (isWaiting()) onMissing();
    }, DIAGNOSTIC_REPLY_WAIT_MS);
    void revalidate().catch(() => undefined);
  }, DIAGNOSTIC_REPLY_WAIT_MS);

  return () => {
    clearTimeout(retryTimer);
    clearTimeout(replyTimer);
  };
}
