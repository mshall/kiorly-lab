import { connect, type Socket } from "node:net";
import { ACK, ENQ, EOT, NAK, buildFrame } from "../protocols/astm.ts";
import { CR as MCR, EB, SB } from "../protocols/mllp.ts";
import type { WorklistSource } from "../cloud/worklist.ts";
import type { WorklistEntry } from "../cloud/client.ts";

/** Behaves like an analyzer from the gateway's point of view. Used by tests and `npm run simulate`; it is NOT evidence of compatibility with any real device. */
export class DeviceSimulator {
  private readonly host: string;
  private readonly port: number;
  constructor(host: string, port: number) { this.host = host; this.port = port; }

  private open(): Promise<Socket> {
    return new Promise((res, rej) => { const s = connect(this.port, this.host, () => res(s)); s.once("error", rej); });
  }
  private once(s: Socket, ms = 3000): Promise<Buffer> {
    return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error("device simulator: no reply")), ms); s.once("data", (d: Buffer) => { clearTimeout(t); res(d); }); s.once("close", () => { clearTimeout(t); rej(new Error("device simulator: connection closed")); }); });
  }

  /** Sends one MLLP message and returns the ACK text the gateway answered with. */
  async sendHl7(msg: string): Promise<string> {
    const s = await this.open();
    try {
      s.write(Buffer.concat([Buffer.from([SB]), Buffer.from(msg), Buffer.from([EB, MCR])]));
      return (await this.once(s)).toString("utf8").replace(/[\x0b\x1c]/g, "");
    } finally { s.destroy(); }
  }

  /** MLLP over an existing connection, several messages back to back (coalesced into one write). */
  async sendHl7Batch(msgs: string[]): Promise<string[]> {
    const s = await this.open();
    try {
      const acks: string[] = [];
      let buf = "";
      const done = new Promise<void>((res) => s.on("data", (d) => { buf += d.toString("utf8"); acks.splice(0, acks.length, ...buf.split("\x1c\r").filter(Boolean).map((x) => x.replace("\x0b", ""))); if (acks.length >= msgs.length) res(); }));
      s.write(Buffer.concat(msgs.map((m) => Buffer.concat([Buffer.from([SB]), Buffer.from(m), Buffer.from([EB, MCR])]))));
      await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error("no replies")), 3000))]);
      return acks;
    } finally { s.destroy(); }
  }

  /** Full ASTM E1381 session. Returns the byte the gateway answered to each frame: 0x06 ACK or 0x15 NAK. */
  async sendAstm(message: string, opts: { corruptChecksum?: boolean; frameSize?: number } = {}): Promise<{ enq: number; frames: number[] }> {
    const s = await this.open();
    try {
      s.write(Buffer.from([ENQ]));
      const enq = (await this.once(s))[0];
      if (enq !== ACK) return { enq, frames: [] };
      const size = opts.frameSize ?? 240;
      const chunks: string[] = [];
      for (let i = 0; i < message.length; i += size) chunks.push(message.slice(i, i + size));
      const frames: number[] = [];
      for (let i = 0; i < chunks.length; i++) {
        let f = buildFrame(i + 1, chunks[i], i === chunks.length - 1);
        if (opts.corruptChecksum) { f = Buffer.from(f); f[f.length - 4] = f[f.length - 4] === 0x30 ? 0x31 : 0x30; }
        s.write(f);
        const r = (await this.once(s))[0];
        frames.push(r);
        if (r !== ACK) break;
      }
      s.write(Buffer.from([EOT]));
      return { enq, frames };
    } finally { s.destroy(); }
  }

  /** Bare E1394 records over TCP. Returns the single reply byte if the gateway is configured to send one. */
  async sendAstmRaw(message: string, expectReply = false): Promise<number | undefined> {
    const s = await this.open();
    try { s.write(Buffer.from(message, "latin1")); return expectReply ? (await this.once(s))[0] : undefined; } finally { s.destroy(); }
  }

  /** Device outage: drops the connection halfway through a frame. */
  async dropMidMessage(message: string): Promise<void> {
    const s = await this.open();
    s.write(Buffer.from([ENQ]));
    await this.once(s);
    s.write(buildFrame(1, message, true).subarray(0, 20));
    await new Promise((r) => setTimeout(r, 30));
    s.destroy();
  }

  static readonly NAK = NAK;
  static readonly ACK = ACK;
}

/** Worklist provider for tests and the simulator. */
export class InMemoryWorklist implements WorklistSource {
  private items: WorklistEntry[];
  constructor(items: WorklistEntry[] = []) { this.items = items; }
  set(items: WorklistEntry[]) { this.items = items; }
  async fetch(): Promise<WorklistEntry[]> { return this.items; }
}
