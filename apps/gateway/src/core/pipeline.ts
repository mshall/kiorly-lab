import { nullLogger, type Logger } from "./log.ts";
import { QueueFullError, type EncryptedQueue } from "../queue/encrypted-queue.ts";
import type { Protocol } from "./types.ts";

/** What an adapter must do with the device: acknowledge positively only for STORED and DUPLICATE. */
export type Verdict = "STORED" | "DUPLICATE" | "REJECTED_MALFORMED" | "BACKPRESSURE" | "ERROR";
export const isAcknowledgeable = (v: Verdict): boolean => v === "STORED" || v === "DUPLICATE";

export interface PipelineStats { received: number; stored: number; duplicates: number; malformed: number; backpressure: number; errors: number; lastReceivedAt?: string }

const MAX_PAYLOAD = 190_000; // under the API's 200 000 character limit

/**
 * Single entry for every adapter (TCP, serial, folder). A positive verdict means the message is durably on disk, encrypted.
 * Structure checks are deliberately shallow: the agent never interprets clinical content, the Lab API does.
 */
export class IngestPipeline {
  readonly stats: PipelineStats = { received: 0, stored: 0, duplicates: 0, malformed: 0, backpressure: 0, errors: 0 };
  onStored: (() => void) | undefined;
  private readonly queue: EncryptedQueue;
  private readonly log: Logger;
  constructor(queue: EncryptedQueue, log: Logger = nullLogger) { this.queue = queue; this.log = log; }

  structureProblem(protocol: Protocol, payload: string): string | undefined {
    if (payload.length === 0) return "empty";
    if (payload.length > MAX_PAYLOAD) return "too_large";
    if (protocol === "HL7_V2") {
      if (!payload.startsWith("MSH") || payload.length < 9) return "no_msh";
      if (payload.split("\r")[0].split(payload[3]).length < 10) return "msh_too_short";
    } else if (protocol === "ASTM_E1394") { if (!/(^|\r)H\|/.test(payload)) return "no_astm_header"; }
    else if (protocol === "FILE_CSV") { if (!/\r?\n|\r/.test(payload.trim())) return "csv_no_data_row"; }
    else if (protocol === "FILE_XML") { if (!payload.trimStart().startsWith("<")) return "not_xml"; }
    else if (protocol === "POCT1A") { if (!/<OBS\.R01\b/.test(payload)) return "not_poct_obs"; }
    if (protocol !== "HL7_V2" && protocol !== "ASTM_E1394" && payload.includes("\u0000")) return "nul_bytes"; // never sent: the API refuses NUL
    return undefined;
  }

  async accept(m: { instrumentId: string; protocol: Protocol; payload: string; source: string }): Promise<Verdict> {
    this.stats.received++;
    this.stats.lastReceivedAt = new Date().toISOString();
    const problem = this.structureProblem(m.protocol, m.payload);
    const base = { ...m, receivedAt: new Date().toISOString() };
    if (problem) {
      this.stats.malformed++;
      await this.queue.rejectToDead(base, `malformed:${problem}`).catch(() => undefined);
      this.log.warn("message.malformed", { instrumentId: m.instrumentId, protocol: m.protocol, problem, bytes: m.payload.length, source: m.source });
      return "REJECTED_MALFORMED";
    }
    try {
      const r = await this.queue.enqueue(base);
      if (r.duplicate) { this.stats.duplicates++; this.log.info("message.duplicate_local", { instrumentId: m.instrumentId, seq: r.seq }); return "DUPLICATE"; }
      this.stats.stored++;
      this.log.info("message.stored", { instrumentId: m.instrumentId, protocol: m.protocol, seq: r.seq, bytes: m.payload.length, source: m.source });
      this.onStored?.();
      return "STORED";
    } catch (e) {
      if (e instanceof QueueFullError) { this.stats.backpressure++; this.log.error("queue.full", { instrumentId: m.instrumentId }); return "BACKPRESSURE"; }
      this.stats.errors++;
      this.log.error("queue.write_failed", { err: e });
      return "ERROR";
    }
  }
}
