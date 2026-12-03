import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { nullLogger, type Logger } from "../core/log.ts";
import { isAcknowledgeable, type IngestPipeline } from "../core/pipeline.ts";
import type { Protocol } from "../core/types.ts";

export interface FolderAdapterOptions {
  dir: string; instrumentId: string; protocol: Protocol; pipeline: IngestPipeline; log?: Logger;
  pollMs?: number;
  /** A file is read only once its size and mtime have not changed for this long (the instrument may still be writing). */
  settleMs?: number;
  maxFileBytes?: number;
  /** "delete" (default) removes PHI from the watched folder once the encrypted copy is durable; "archive" moves it to `processed/` (plaintext PHI stays on disk). */
  afterSuccess?: "delete" | "archive";
  extensions?: string[];
  now?: () => number;
}

/**
 * File-exchange adapter for analyzers or middleware that drop result files into a folder. Polling, not fs.watch: it behaves the same on network
 * shares. The file is removed or moved only after the pipeline reports the message durable; unacceptable files go to `rejected/`.
 */
export class FolderAdapter {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private seen = new Map<string, { sig: string; since: number }>();
  processed = 0;
  rejected = 0;
  private readonly o: FolderAdapterOptions;
  constructor(o: FolderAdapterOptions) { this.o = o; }

  async start(): Promise<void> {
    await mkdir(this.o.dir, { recursive: true });
    await mkdir(join(this.o.dir, "rejected"), { recursive: true, mode: 0o700 });
    if (this.o.afterSuccess === "archive") await mkdir(join(this.o.dir, "processed"), { recursive: true, mode: 0o700 });
    this.timer = setInterval(() => { void this.scan(); }, this.o.pollMs ?? 1000);
    this.timer.unref();
  }
  stop(): void { if (this.timer) clearInterval(this.timer); }

  /** One scan; exported for tests. */
  async scan(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const log = this.o.log ?? nullLogger;
    const now = this.o.now ?? Date.now;
    try {
      const exts = (this.o.extensions ?? (this.o.protocol === "FILE_CSV" ? [".csv", ".txt"] : this.o.protocol === "FILE_XML" ? [".xml"] : [".hl7", ".txt", ".astm", ".msg", ".oru"])).map((e) => e.toLowerCase());
      for (const name of (await readdir(this.o.dir)).sort()) {
        if (name.startsWith(".") || !exts.some((e) => name.toLowerCase().endsWith(e))) continue;
        const path = join(this.o.dir, name);
        const st = await stat(path).catch(() => undefined);
        if (!st?.isFile()) continue;
        const sig = `${st.size}:${st.mtimeMs}`;
        const prev = this.seen.get(name);
        if (!prev || prev.sig !== sig) { this.seen.set(name, { sig, since: now() }); continue; }
        if (now() - prev.since < (this.o.settleMs ?? 1500)) continue;
        if (st.size === 0 || st.size > (this.o.maxFileBytes ?? 1_000_000)) { await this.reject(name, st.size === 0 ? "empty" : "too_large"); continue; }
        const text = (await readFile(path)).toString("utf8");
        // HL7/ASTM records are CR-separated; a CSV or XML export is uploaded byte for byte (the Lab parses it)
        const payload = this.o.protocol === "FILE_CSV" || this.o.protocol === "FILE_XML" ? text : text.replace(/\r?\n/g, "\r").replace(/^\x0b|\x1c\r?$/g, "");
        const v = await this.o.pipeline.accept({ instrumentId: this.o.instrumentId, protocol: this.o.protocol, payload: payload.endsWith("\r") || this.o.protocol !== "ASTM_E1394" ? payload : payload + "\r", source: `folder:${this.o.instrumentId}` });
        if (isAcknowledgeable(v)) {
          if (this.o.afterSuccess === "archive") await rename(path, join(this.o.dir, "processed", name)); else await rm(path, { force: true });
          this.seen.delete(name);
          this.processed++;
        } else if (v === "REJECTED_MALFORMED") { await rm(path, { force: true }); this.seen.delete(name); this.rejected++; log.warn("folder.rejected", { why: "malformed" }); } // an encrypted copy is in the dead-letter store; no plaintext PHI is left behind
        else log.warn("folder.deferred", { verdict: v }); // backpressure or write error: leave the file, try again next scan
      }
    } catch (e) { log.error("folder.scan_failed", { err: e }); } finally { this.busy = false; }
  }

  private async reject(name: string, why: string) {
    await rename(join(this.o.dir, name), join(this.o.dir, "rejected", name)).catch(() => undefined);
    this.seen.delete(name);
    this.rejected++;
    (this.o.log ?? nullLogger).warn("folder.rejected", { why });
  }
}
