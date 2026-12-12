/** Retains the most recent bytes without copying the entire history on each append. */
export class BoundedByteBuffer {
  private bytes: Uint8Array | undefined;
  private start = 0;
  private length = 0;

  constructor(private readonly capacity: number) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError("Invalid buffer capacity.");
  }

  clear(): void {
    this.bytes = undefined;
    this.start = 0;
    this.length = 0;
  }

  append(data: Uint8Array): void {
    if (!data.length) return;
    const bytes = this.bytes ??= new Uint8Array(this.capacity);
    const tail = data.subarray(Math.max(0, data.length - this.capacity));
    const overflow = Math.max(0, this.length + tail.length - this.capacity);
    this.start = (this.start + overflow) % this.capacity;
    this.length -= overflow;
    const end = (this.start + this.length) % this.capacity;
    const first = Math.min(tail.length, this.capacity - end);
    bytes.set(tail.subarray(0, first), end);
    bytes.set(tail.subarray(first), 0);
    this.length += tail.length;
  }

  snapshot(): Uint8Array {
    const result = new Uint8Array(this.length);
    if (!this.bytes) return result;
    const first = Math.min(this.length, this.capacity - this.start);
    result.set(this.bytes.subarray(this.start, this.start + first));
    result.set(this.bytes.subarray(0, this.length - first), first);
    return result;
  }
}
