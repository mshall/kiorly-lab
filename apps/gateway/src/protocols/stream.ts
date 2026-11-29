/** Minimal duplex abstraction so the same protocol code runs over a TCP socket, a serial port or a test double. */
export interface DuplexLike {
  write(data: Buffer): void;
  onData(cb: (chunk: Buffer) => void): void;
  onClose(cb: () => void): void;
  close(): void;
}

import type { Socket } from "node:net";
export function socketStream(s: Socket): DuplexLike {
  return { write: (d) => { if (!s.destroyed) s.write(d); }, onData: (cb) => { s.on("data", cb); }, onClose: (cb) => { s.on("close", cb); }, close: () => s.destroy() };
}
