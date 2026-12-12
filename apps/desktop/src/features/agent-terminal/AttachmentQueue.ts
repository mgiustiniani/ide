/** Orders attachment and detachment for one provider and workspace view. */
export class AttachmentQueue {
  private readonly providers = new WeakMap<object, Map<string, Promise<void>>>();

  run<T>(provider: object, workspaceId: string, viewId: string, operation: () => Promise<T>): Promise<T> {
    let queues = this.providers.get(provider);
    if (!queues) {
      queues = new Map();
      this.providers.set(provider, queues);
    }
    const key = JSON.stringify([workspaceId, viewId]);
    const previous = queues.get(key) ?? Promise.resolve();
    const result = previous.then(operation);
    const settled = result.then(() => undefined, () => undefined);
    queues.set(key, settled);
    void settled.then(() => {
      if (queues.get(key) === settled) queues.delete(key);
    });
    return result;
  }
}
