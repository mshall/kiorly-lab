import { connect, createServer, type Server, type Socket } from "node:net";
import { ACK, ENQ, EOT, NAK, buildFrame } from "../protocols/astm.ts";
import { CR as MCR, EB, SB, MllpDecoder, frameMllp } from "../protocols/mllp.ts";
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

  /**
   * Host query as an ASTM E1381 device: sends H, Q, L for the barcode, then becomes the receiver of the host's answer. Returns the records the host sent
   * (empty if the host never answered). `nakFrames` NAKs the first N frames the host sends, to exercise its retransmission.
   */
  async queryAstm(barcode: string, opts: { nakFrames?: number } = {}): Promise<{ records: string[]; naked: number }> {
    const s = await this.open();
    const replies: Buffer[] = [];
    let wake: (() => void) | undefined;
    s.on("data", (d: Buffer) => { replies.push(d); const w = wake; wake = undefined; w?.(); });
    const next = async (ms = 3000): Promise<number> => {
      for (;;) {
        const head = replies[0];
        if (head && head.length) { const b = head[0]!; replies[0] = head.subarray(1); if (!replies[0].length) replies.shift(); return b; }
        if (head && !head.length) { replies.shift(); continue; }
        await new Promise<void>((res, rej) => { const t = setTimeout(() => rej(new Error("device simulator: no reply")), ms); wake = () => { clearTimeout(t); res(); }; });
      }
    };
    try {
      s.write(Buffer.from([ENQ]));
      if ((await next()) !== ACK) return { records: [], naked: 0 };
      s.write(buildFrame(1, `H|\\^&|||SIM-ANALYZER\rQ|1|^${barcode}||^^^ALL||||||||O\rL|1|N\r`, true));
      if ((await next()) !== ACK) return { records: [], naked: 0 };
      s.write(Buffer.from([EOT]));
      if ((await next()) !== ENQ) return { records: [], naked: 0 };
      s.write(Buffer.from([ACK]));
      const records: string[] = [];
      let naked = 0, toNak = opts.nakFrames ?? 0;
      for (;;) {
        const b = await next();
        if (b === EOT) break;
        if (b !== 0x02) continue;
        let frame = "";
        for (let c = await next(); c !== 0x0a; c = await next()) frame += String.fromCharCode(c);
        if (toNak > 0) { toNak--; naked++; s.write(Buffer.from([NAK])); continue; }
        records.push(...frame.slice(1, frame.search(/[\x03\x17]/)).split("\r").filter(Boolean));
        s.write(Buffer.from([ACK]));
      }
      return { records, naked };
    } finally { s.destroy(); }
  }

  /** HL7 QBP^Q11 host query for a barcode over MLLP; returns the gateway's RSP^K11. */
  async queryHl7(barcode: string, control = `Q${Date.now()}`): Promise<string> {
    return this.sendHl7(`MSH|^~\\&|SimAnalyzer|LAB|KIORLY|LAB|20261203101500||QBP^Q11^QBP_Q11|${control}|P|2.5.1\rQPD|WOS^Work Order Step^IHE_LABTF|${control}|${barcode}\rRCP|I||R\r`);
  }

  /** POCT1-A conversation: sends the messages back to back and returns every message the gateway answered with. */
  async sendPoct(messages: string[], expectReplies: number): Promise<string[]> {
    const s = await this.open();
    try {
      let buf = "";
      const got = new Promise<string[]>((res, rej) => {
        const t = setTimeout(() => rej(new Error(`no POCT replies: ${buf.slice(0, 200)}`)), 3000);
        s.on("data", (d: Buffer) => { buf += d.toString("utf8"); const all = buf.match(/<([A-Z]{3}\.R01)\b[\s\S]*?<\/\1>/g) ?? []; if (all.length >= expectReplies) { clearTimeout(t); res(all); } });
      });
      s.write(Buffer.from(messages.join(""), "utf8"));
      return await got;
    } finally { s.destroy(); }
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

/** An analyzer that accepts unsolicited orders (OML^O21 over MLLP): records what it received and answers AA, or AE when told to refuse. */
export class SimulatedOrderPort {
  readonly received: string[] = [];
  refuse = false;
  private server: Server | undefined;
  get port(): number { const a = this.server?.address(); return a && typeof a === "object" ? a.port : 0; }
  start(): Promise<void> {
    this.server = createServer((sock) => {
      const dec = new MllpDecoder();
      sock.on("data", (d: Buffer) => {
        for (const m of dec.push(d)) {
          this.received.push(m);
          const ctrl = m.split("\r")[0]!.split("|")[9] ?? "";
          sock.write(frameMllp(`MSH|^~\\&|SIM|LAB|KIORLY-GATEWAY|LAB|20261203||ACK^O21|A${ctrl}|P|2.5.1\rMSA|${this.refuse ? "AE" : "AA"}|${ctrl}\r`));
        }
      });
    });
    return new Promise((r) => this.server!.listen(0, "127.0.0.1", () => r()));
  }
  stop(): Promise<void> { return new Promise((r) => (this.server ? this.server.close(() => r()) : r())); }
}
