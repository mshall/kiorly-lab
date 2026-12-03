import { createServer, type Server, type Socket } from "node:net";
import { nullLogger, type Logger } from "../core/log.ts";
import type { IngestPipeline } from "../core/pipeline.ts";
import type { Protocol } from "../core/types.ts";
import { attachAstm } from "../protocols/astm.ts";
import { attachMllp } from "../protocols/mllp.ts";
import type { HostQueryFn } from "../protocols/host-query.ts";
import { attachPoct } from "../protocols/poct1a.ts";
import { socketStream } from "../protocols/stream.ts";

export interface TcpListenerOptions {
  protocol: Protocol;
  instrumentId: string;
  host: string;
  /** 0 = ephemeral (tests). */
  port: number;
  pipeline: IngestPipeline;
  log?: Logger;
  /** Optional allow-list of peer IP addresses (the analyzers). Empty = any peer on the bound interface. */
  allowPeers?: string[];
  idleTimeoutMs?: number;
  maxConnections?: number;
  maxMessageBytes?: number;
  astmFraming?: "lowlevel" | "raw";
  astmRawAck?: boolean;
  /** Lab Device Gateway: answer ASTM Q / HL7 QBP host queries from the local worklist. */
  hostQuery?: HostQueryFn;
}

/**
 * Listens for the analyzer on the lab LAN. This is the only inbound socket and it speaks only to instruments; nothing from the internet reaches
 * the agent. Bind it to the LAN interface of the analyzer network, not 0.0.0.0, and restrict peers where the analyzer has a fixed address.
 */
export class TcpDeviceListener {
  private server: Server | undefined;
  private readonly sockets = new Set<Socket>();
  readonly kind: string;
  connections = 0;
  rejectedPeers = 0;
  private readonly o: TcpListenerOptions;
  queriesAnswered = 0;
  constructor(o: TcpListenerOptions) { this.o = o; this.kind = o.protocol === "HL7_V2" ? "hl7-mllp" : o.protocol === "POCT1A" ? "poct1a-tcp" : "astm-tcp"; }

  get port(): number { const a = this.server?.address(); return a && typeof a === "object" ? a.port : this.o.port; }
  get active(): number { return this.sockets.size; }

  start(): Promise<void> {
    const log = this.o.log ?? nullLogger;
    this.server = createServer((sock) => {
      const peer = (sock.remoteAddress ?? "").replace(/^::ffff:/, "");
      if (this.o.allowPeers?.length && !this.o.allowPeers.includes(peer)) { this.rejectedPeers++; log.warn("listener.peer_rejected", { listener: this.kind, peer }); sock.destroy(); return; }
      if (this.sockets.size >= (this.o.maxConnections ?? 8)) { sock.destroy(); return; }
      this.sockets.add(sock);
      this.connections++;
      sock.setTimeout(this.o.idleTimeoutMs ?? 5 * 60_000, () => sock.destroy());
      sock.on("close", () => this.sockets.delete(sock));
      sock.on("error", (e) => log.warn("listener.socket_error", { listener: this.kind, err: e }));
      const stream = socketStream(sock);
      const source = `${this.kind}:${this.o.instrumentId}`;
      if (this.o.protocol === "HL7_V2") attachMllp(stream, { instrumentId: this.o.instrumentId, pipeline: this.o.pipeline, source, maxBytes: this.o.maxMessageBytes, onError: (e) => log.warn("listener.frame_error", { listener: this.kind, err: e }), hostQuery: this.o.hostQuery, onQuery: () => { this.queriesAnswered++; } });
      else if (this.o.protocol === "POCT1A") attachPoct(stream, { instrumentId: this.o.instrumentId, pipeline: this.o.pipeline, source, maxBytes: this.o.maxMessageBytes });
      else { const a = attachAstm(stream, { instrumentId: this.o.instrumentId, pipeline: this.o.pipeline, source, framing: this.o.astmFraming, rawAck: this.o.astmRawAck, maxBytes: this.o.maxMessageBytes, hostQuery: this.o.hostQuery }); sock.on("close", () => { this.queriesAnswered += a.queriesAnswered; }); }
    });
    return new Promise((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(this.o.port, this.o.host, () => { log.info("listener.started", { listener: this.kind, host: this.o.host, port: this.port, instrumentId: this.o.instrumentId }); resolve(); });
    });
  }

  stop(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    return new Promise((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}
