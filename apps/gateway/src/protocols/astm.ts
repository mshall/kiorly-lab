import { astmQueryAnswer, astmQueryBarcodes, isAstmQuery, type HostQueryFn } from "./host-query.ts";
import type { WorklistEntry } from "../cloud/client.ts";
import type { IngestPipeline } from "../core/pipeline.ts";
import { isAcknowledgeable } from "../core/pipeline.ts";
import type { DuplexLike } from "./stream.ts";

export const ENQ = 0x05, ACK = 0x06, NAK = 0x15, EOT = 0x04, STX = 0x02, ETX = 0x03, ETB = 0x17, CR = 0x0d, LF = 0x0a;

/** ASTM E1381 checksum: sum of bytes from the frame number through ETX/ETB, modulo 256, two uppercase hex digits. */
export function astmChecksum(bytes: Buffer): string {
  let s = 0;
  for (const b of bytes) s = (s + b) & 0xff;
  return s.toString(16).toUpperCase().padStart(2, "0");
}

export function buildFrame(n: number, text: string, last = true): Buffer {
  const body = Buffer.concat([Buffer.from(String(n % 8)), Buffer.from(text, "latin1"), Buffer.from([last ? ETX : ETB])]);
  return Buffer.concat([Buffer.from([STX]), body, Buffer.from(astmChecksum(body)), Buffer.from([CR, LF])]);
}

export interface AstmSessionOptions {
  instrumentId: string; pipeline: IngestPipeline; source: string;
  /** "lowlevel" = ENQ/STX/ETX/EOT per E1381. "raw" = bare E1394 records over TCP, message ends at the L record. */
  framing?: "lowlevel" | "raw";
  rawAck?: boolean;
  maxBytes?: number;
  /** Lab Device Gateway: answer host queries (Q records) from the local worklist; a query is never queued or uploaded. Low-level framing only. */
  hostQuery?: HostQueryFn;
  /** How long to wait for the device's reply to each byte the gateway sends (ENQ, a frame). */
  replyTimeoutMs?: number;
}

const hasTerminator = (t: string) => /(^|\r)L\|/.test(t);
/** E1381: a sender retransmits a NAKed frame, and gives up after 6 attempts. */
export const MAX_FRAME_ATTEMPTS = 6;

/** ASTM session state machine over any stream. The last frame (the one carrying the L record) is ACKed only after the durable write. */
export class AstmSession {
  private state: "idle" | "receiving" | "sending" = "idle";
  private pendingQuery: string | undefined;
  private waiter: ((b: number) => void) | undefined;
  /** Host-query answers sent, and frames the device NAKed while the gateway was the sender (status page counts). */
  queriesAnswered = 0;
  framesRetransmitted = 0;
  private buf: Buffer = Buffer.alloc(0);
  private msg = "";
  private expect = 1;
  private lastAcceptedFrame = -1;
  private chain: Promise<void> = Promise.resolve();
  private readonly s: DuplexLike;
  private readonly o: AstmSessionOptions;
  constructor(s: DuplexLike, o: AstmSessionOptions) {
    this.s = s; this.o = o;
    s.onData((c) => this.push(c));
    s.onClose(() => { /* an incomplete message at disconnect is dropped; the device resends */ });
  }

  private push(chunk: Buffer) {
    if (this.state === "sending") { // the gateway is the sender: every byte from the device is a reply (ACK, NAK, EOT)
      for (const b of chunk) { const w = this.waiter; this.waiter = undefined; w?.(b); }
      return;
    }
    this.buf = Buffer.concat([this.buf, chunk]);
    if (this.buf.length > (this.o.maxBytes ?? 1_000_000)) { this.buf = Buffer.alloc(0); this.msg = ""; this.s.close(); return; }
    this.chain = this.chain.then(() => (this.o.framing === "raw" ? this.drainRaw() : this.drain()));
  }

  private async drainRaw() {
    const text = this.buf.toString("latin1");
    const m = /(^|\r|\n)L\|[^\r\n]*(\r\n|\r|\n|$)/.exec(text);
    if (!m) return;
    const end = m.index + m[0].length;
    const payload = text.slice(0, end).replace(/\r?\n/g, "\r").replace(/^[\x00-\x1f]+/, "");
    this.buf = this.buf.subarray(end);
    const v = await this.o.pipeline.accept({ instrumentId: this.o.instrumentId, protocol: "ASTM_E1394", payload: payload.endsWith("\r") ? payload : payload + "\r", source: this.o.source });
    if (this.o.rawAck) this.s.write(Buffer.from([isAcknowledgeable(v) ? ACK : NAK]));
  }

  private async drain() {
    for (;;) {
      if (this.buf.length === 0) return;
      const b = this.buf[0];
      if (b === ENQ) {
        this.buf = this.buf.subarray(1);
        if (this.state === "receiving") { this.s.write(Buffer.from([NAK])); continue; }
        this.state = "receiving"; this.msg = ""; this.expect = 1; this.lastAcceptedFrame = -1;
        this.s.write(Buffer.from([ACK]));
      } else if (b === EOT) {
        this.buf = this.buf.subarray(1);
        if (this.state === "receiving" && this.msg.length > 0) await this.deliver(this.msg); // no L record: store it anyway; the Lab API will flag it
        this.state = "idle"; this.msg = "";
        if (this.pendingQuery !== undefined) { const q = this.pendingQuery; this.pendingQuery = undefined; await this.answer(q); }
      } else if (b === STX) {
        const end = this.buf.findIndex((x, i) => i > 0 && (x === ETX || x === ETB));
        if (end < 0 || this.buf.length < end + 5) return; // wait for checksum + CR LF
        const frame = this.buf.subarray(0, end + 5);
        this.buf = this.buf.subarray(end + 5);
        await this.onFrame(frame, end);
      } else this.buf = this.buf.subarray(1); // stray byte
    }
  }

  private async onFrame(frame: Buffer, end: number) {
    if (this.state !== "receiving") { this.s.write(Buffer.from([NAK])); return; }
    const body = frame.subarray(1, end + 1); // frame number .. ETX/ETB
    const cs = frame.subarray(end + 1, end + 3).toString("latin1").toUpperCase();
    if (cs !== astmChecksum(body) || frame[end + 3] !== CR || frame[end + 4] !== LF) { this.s.write(Buffer.from([NAK])); return; }
    const n = Number(String.fromCharCode(body[0]));
    if (!Number.isInteger(n)) { this.s.write(Buffer.from([NAK])); return; }
    if (n === this.lastAcceptedFrame) { this.s.write(Buffer.from([ACK])); return; } // retransmission of an accepted frame
    if (n !== this.expect % 8) { this.s.write(Buffer.from([NAK])); return; }
    const text = body.subarray(1, body.length - 1).toString("latin1");
    const candidate = this.msg + text;
    if (body[body.length - 1] === ETX && hasTerminator(candidate) && this.o.hostQuery && isAstmQuery(candidate)) {
      this.pendingQuery = candidate; // answered after the device's EOT (the line is half duplex)
      this.msg = "";
    } else if (body[body.length - 1] === ETX && hasTerminator(candidate)) {
      const ok = await this.deliver(candidate);
      if (!ok) { this.s.write(Buffer.from([NAK])); return; } // device retransmits this frame; buffer is unchanged
      this.msg = "";
    } else this.msg = candidate;
    this.lastAcceptedFrame = n;
    this.expect++;
    this.s.write(Buffer.from([ACK]));
  }

  private reply(): Promise<number | undefined> {
    return new Promise((res) => {
      const t = setTimeout(() => { this.waiter = undefined; res(undefined); }, this.o.replyTimeoutMs ?? 15_000);
      this.waiter = (b) => { clearTimeout(t); res(b); };
    });
  }

  /** Sends the host-query answer as the E1381 sender: ENQ, one frame per record (retransmitted on NAK, at most 6 tries), EOT. */
  private async answer(query: string): Promise<void> {
    const found: WorklistEntry[] = [];
    for (const bc of astmQueryBarcodes(query)) { const e = await this.o.hostQuery!(bc); if (e) found.push(e); }
    const records = astmQueryAnswer(found);
    this.state = "sending";
    try {
      this.s.write(Buffer.from([ENQ]));
      if ((await this.reply()) !== ACK) return; // the device is busy or contending: it asks again later
      for (let i = 0; i < records.length; i++) {
        let ok = false;
        for (let attempt = 0; attempt < MAX_FRAME_ATTEMPTS && !ok; attempt++) {
          if (attempt > 0) this.framesRetransmitted++;
          this.s.write(buildFrame((i + 1) % 8, `${records[i]!}\r`, true));
          const r = await this.reply();
          if (r === EOT) return; // the device interrupts
          ok = r === ACK;
        }
        if (!ok) return;
      }
      this.queriesAnswered++;
    } finally {
      this.s.write(Buffer.from([EOT]));
      this.state = "idle"; this.waiter = undefined;
    }
  }

  private async deliver(payload: string): Promise<boolean> {
    const v = await this.o.pipeline.accept({ instrumentId: this.o.instrumentId, protocol: "ASTM_E1394", payload, source: this.o.source });
    return isAcknowledgeable(v);
  }
}

export const attachAstm = (stream: DuplexLike, o: AstmSessionOptions): AstmSession => new AstmSession(stream, o);
