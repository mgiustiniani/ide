import { TERMINAL_INPUT_QUEUE_BYTES } from "@ide/contracts";

interface InputChunk {
  data: Uint8Array;
  next?: InputChunk;
}

interface Input<Authority extends object> {
  authority: Authority;
  head?: InputChunk;
  tail?: InputChunk;
  bytes: number;
  writing: boolean;
}

/** Serializes bounded input for one terminal attachment and drops queued bytes on retirement. */
export class AgentTerminalInputQueue<Authority extends object> {
  private active?: Input<Authority>;
  private readonly encoder = new TextEncoder();

  retire() {
    if (this.active) {
      this.active.head = undefined;
      this.active.tail = undefined;
    }
    this.active = undefined;
  }

  submit(
    authority: Authority,
    text: string,
    write: (data: Uint8Array) => Promise<void>,
    onError: (error: unknown) => void,
  ): boolean {
    if (text.length > TERMINAL_INPUT_QUEUE_BYTES) return false;
    const data = this.encoder.encode(text);
    if (this.active?.authority !== authority) {
      this.retire();
      this.active = { authority, bytes: 0, writing: false };
    }
    const input = this.active;
    if (input.bytes + data.byteLength > TERMINAL_INPUT_QUEUE_BYTES) return false;
    input.bytes += data.byteLength;
    const chunk: InputChunk = { data };
    if (input.tail) input.tail.next = chunk;
    else input.head = chunk;
    input.tail = chunk;
    if (!input.writing) void this.flush(input, write, onError);
    return true;
  }

  private take(input: Input<Authority>): Uint8Array | undefined {
    const head = input.head;
    input.head = head?.next;
    if (!input.head) input.tail = undefined;
    return head?.data;
  }

  private async flush(
    input: Input<Authority>,
    write: (data: Uint8Array) => Promise<void>,
    onError: (error: unknown) => void,
  ) {
    input.writing = true;
    try {
      while (this.active === input) {
        const data = this.take(input);
        if (!data) return;
        try {
          await write(data);
        } catch (error) {
          if (this.active === input) {
            this.retire();
            onError(error);
          }
          return;
        } finally {
          input.bytes -= data.byteLength;
        }
      }
    } finally {
      input.writing = false;
    }
  }
}
