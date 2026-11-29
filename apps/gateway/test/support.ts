import type { DuplexLike } from "../src/protocols/stream.ts";
import { EncryptedQueue } from "../src/queue/encrypted-queue.ts";
import { IngestPipeline } from "../src/core/pipeline.ts";
import { newKey, tmp } from "./helpers.ts";

/** In-memory duplex: `feed` plays the device, `out` collects what the gateway wrote. */
export class MemStream implements DuplexLike {
  out: Buffer[] = [];
  private d: ((c: Buffer) => void) | undefined;
  closed = false;
  write(b: Buffer) { this.out.push(b); }
  onData(cb: (c: Buffer) => void) { this.d = cb; }
  onClose() {}
  close() { this.closed = true; }
  feed(b: Buffer | string) { this.d?.(Buffer.isBuffer(b) ? b : Buffer.from(b, "latin1")); }
  bytes(): number[] { return Buffer.concat(this.out).toJSON().data; }
}

export async function pipelineWithQueue(o: { maxItems?: number } = {}) {
  const dir = await tmp();
  const queue = new EncryptedQueue({ dir, key: newKey(), maxItems: o.maxItems });
  await queue.init();
  return { dir, queue, pipeline: new IngestPipeline(queue) };
}
