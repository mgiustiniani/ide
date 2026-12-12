/** Run once on the next frame, even when the window stops producing frames. */
export function scheduleRevealFrame(callback: () => void): () => void {
  let pending = true;
  const cancel = () => {
    if (!pending) return;
    pending = false;
    cancelAnimationFrame(frame);
    clearTimeout(timeout);
  };
  const run = () => {
    if (!pending) return;
    cancel();
    callback();
  };
  const frame = requestAnimationFrame(run);
  const timeout = setTimeout(run, 50);
  return cancel;
}
