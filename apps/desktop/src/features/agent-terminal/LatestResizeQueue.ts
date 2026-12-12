/** Serializes one attachment's resizes while keeping only its newest pending size. */
export class LatestResizeQueue<Authority extends object> {
  private readonly running = new WeakMap<Authority, { pending?: () => Promise<void> }>();

  submit(authority: Authority, resize: () => Promise<void>): void {
    const active = this.running.get(authority);
    if (active) {
      active.pending = resize;
      return;
    }
    const entry: { pending?: () => Promise<void> } = {};
    this.running.set(authority, entry);
    this.send(authority, entry, resize);
  }

  private send(authority: Authority, entry: { pending?: () => Promise<void> }, resize: () => Promise<void>): void {
    void resize().catch(() => undefined).finally(() => {
      const next = entry.pending;
      entry.pending = undefined;
      if (next) this.send(authority, entry, next);
      else this.running.delete(authority);
    });
  }
}
