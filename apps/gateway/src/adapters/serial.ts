import type { Logger } from "../core/log.ts";
import { nullLogger } from "../core/log.ts";
import type { IngestPipeline } from "../core/pipeline.ts";
import type { Protocol } from "../core/types.ts";
import { attachAstm } from "../protocols/astm.ts";
import { attachMllp } from "../protocols/mllp.ts";
import type { DuplexLike } from "../protocols/stream.ts";

/** What the agent needs from a serial port. A real implementation (serialport) is loaded lazily; tests use `FakeSerialPort`. */
export interface SerialPortLike {
  open(): Promise<void>;
  write(data: Buffer): void;
  onData(cb: (chunk: Buffer) => void): void;
  onClose(cb: () => void): void;
  close(): Promise<void>;
}

export interface SerialSettings { path: string; baudRate: number; dataBits?: 7 | 8; parity?: "none" | "even" | "odd"; stopBits?: 1 | 2 }
export type SerialFactory = (s: SerialSettings) => Promise<SerialPortLike>;

/** In-memory serial port pair for tests and the simulator. `peer` is the "instrument side": what it writes arrives at the agent and vice versa. */
export class FakeSerialPort implements SerialPortLike {
  opened = false;
  closed = false;
  readonly written: Buffer[] = [];
  private dataCb: ((c: Buffer) => void) | undefined;
  private closeCb: (() => void) | undefined;
  private peerCb: ((c: Buffer) => void) | undefined;
  async open() { this.opened = true; }
  write(d: Buffer) { this.written.push(d); this.peerCb?.(d); }
  onData(cb: (c: Buffer) => void) { this.dataCb = cb; }
  onClose(cb: () => void) { this.closeCb = cb; }
  async close() { this.closed = true; this.closeCb?.(); }
  /** Instrument side. */
  readonly peer = {
    send: (d: Buffer) => this.dataCb?.(d),
    onReceive: (cb: (c: Buffer) => void) => { this.peerCb = cb; },
    unplug: () => { this.closeCb?.(); },
  };
}

/**
 * Lazy, optional real serial support. `serialport` is NOT a dependency of this package: install it on the lab PC only when a serial analyzer is
 * connected (`npm i serialport` in the agent directory). Without it a clear error is raised when a serial listener is configured.
 */
export const realSerialFactory: SerialFactory = async (s) => {
  let mod: { SerialPort: new (o: Record<string, unknown>) => any };
  try { mod = (await import("serialport" as string)) as typeof mod; } catch { throw new Error("serial support needs the optional 'serialport' package (npm i serialport); it is not installed"); }
  const port = new mod.SerialPort({ path: s.path, baudRate: s.baudRate, dataBits: s.dataBits ?? 8, parity: s.parity ?? "none", stopBits: s.stopBits ?? 1, autoOpen: false });
  return {
    open: () => new Promise<void>((res, rej) => port.open((e: Error | null) => (e ? rej(e) : res()))),
    write: (d) => { port.write(d); },
    onData: (cb) => { port.on("data", cb); },
    onClose: (cb) => { port.on("close", cb); },
    close: () => new Promise<void>((res) => port.close(() => res())),
  };
};

export class SerialAdapter {
  private port: SerialPortLike | undefined;
  private readonly o: { protocol: Protocol; instrumentId: string; settings: SerialSettings; pipeline: IngestPipeline; factory: SerialFactory; log?: Logger };
  constructor(o: { protocol: Protocol; instrumentId: string; settings: SerialSettings; pipeline: IngestPipeline; factory: SerialFactory; log?: Logger }) { this.o = o; }

  async start(): Promise<void> {
    const log = this.o.log ?? nullLogger;
    this.port = await this.o.factory(this.o.settings);
    const p = this.port;
    const stream: DuplexLike = { write: (d) => p.write(d), onData: (cb) => p.onData(cb), onClose: (cb) => p.onClose(cb), close: () => { void p.close(); } };
    const source = `serial:${this.o.instrumentId}`;
    if (this.o.protocol === "HL7_V2") attachMllp(stream, { instrumentId: this.o.instrumentId, pipeline: this.o.pipeline, source });
    else attachAstm(stream, { instrumentId: this.o.instrumentId, pipeline: this.o.pipeline, source });
    await p.open();
    log.info("serial.started", { instrumentId: this.o.instrumentId, path: this.o.settings.path });
  }
  async stop(): Promise<void> { await this.port?.close(); }
}
