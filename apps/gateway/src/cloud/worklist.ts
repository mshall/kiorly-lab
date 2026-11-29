import { mkdir, readFile, rename, open as fopen } from "node:fs/promises";
import { join } from "node:path";
import { open as unseal, seal } from "../core/seal.ts";
import type { WorklistEntry } from "./client.ts";

/** Source of pending orders per instrument. The cloud client implements it against the PROPOSED worklist endpoint; the device simulator implements it in memory. */
export interface WorklistSource { fetch(instrumentId: string): Promise<WorklistEntry[]> }

/**
 * Downloads and caches worklists encrypted (they carry patient references). `lookup` answers a host query by specimen barcode locally,
 * so an analyzer keeps working during a cloud outage as long as the cache is fresh enough. NOT yet wired to the ASTM `Q` / HL7 `QRY` handlers.
 */
export class WorklistService {
  private cache = new Map<string, { at: number; items: WorklistEntry[] }>();
  private readonly o: { dir: string; key: Buffer; source: WorklistSource; maxAgeMs?: number; now?: () => number };
  constructor(o: { dir: string; key: Buffer; source: WorklistSource; maxAgeMs?: number; now?: () => number }) { this.o = o; }
  private path(id: string) { return join(this.o.dir, `worklist-${id.replace(/[^A-Za-z0-9_-]/g, "_")}.enc`); }
  private now() { return (this.o.now ?? Date.now)(); }

  async refresh(instrumentId: string): Promise<number> {
    const items = await this.o.source.fetch(instrumentId);
    this.cache.set(instrumentId, { at: this.now(), items });
    await mkdir(this.o.dir, { recursive: true, mode: 0o700 });
    const tmp = this.path(instrumentId) + ".tmp";
    const fh = await fopen(tmp, "w", 0o600);
    try { await fh.writeFile(seal(this.o.key, Buffer.from(JSON.stringify({ at: this.now(), items })), `worklist-${instrumentId}`)); await fh.sync(); } finally { await fh.close(); }
    await rename(tmp, this.path(instrumentId));
    return items.length;
  }

  private async load(instrumentId: string) {
    if (this.cache.has(instrumentId)) return this.cache.get(instrumentId);
    try {
      const v = JSON.parse(unseal(this.o.key, await readFile(this.path(instrumentId)), `worklist-${instrumentId}`).toString("utf8")) as { at: number; items: WorklistEntry[] };
      this.cache.set(instrumentId, v);
      return v;
    } catch { return undefined; }
  }

  /** Returns undefined when nothing is cached or the cache is older than `maxAgeMs` (default 12 h): a stale worklist is not served silently. */
  async lookup(instrumentId: string, specimenBarcode: string): Promise<WorklistEntry | undefined> {
    const c = await this.load(instrumentId);
    if (!c || this.now() - c.at > (this.o.maxAgeMs ?? 12 * 3_600_000)) return undefined;
    return c.items.find((i) => i.specimenBarcode === specimenBarcode);
  }
}

/** ASTM O record answering a host query, built only from the cached worklist. Opaque patient reference only. */
export function astmOrderRecord(e: WorklistEntry, seq = 1): string {
  const tests = e.tests.map((t) => `^^^${t}`).join("\\");
  return `O|${seq}|${e.specimenBarcode}||${tests}|${e.priority === "STAT" ? "S" : "R"}`;
}
