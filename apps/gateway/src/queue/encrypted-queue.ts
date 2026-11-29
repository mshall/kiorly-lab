import { mkdir, open as fopen, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { open as unseal, seal } from "../core/seal.ts";
import { messageHash } from "../core/hash.ts";
import type { InboundMessage, QueueEntry } from "../core/types.ts";

export class QueueFullError extends Error {
  constructor(message = "local queue is full") { super(message); this.name = "QueueFullError"; }
}

export interface QueueOptions {
  dir: string;
  key: Buffer;
  maxItems?: number;
  maxBytes?: number;
  /** Fraction (0..1) of capacity at which `pressure()` turns "high". */
  highWater?: number;
  maxDeadLetters?: number;
}

export type Pressure = "ok" | "high" | "full";
export interface DeadLetter { seq: number; reason: string; deadAt: string; entry: QueueEntry }

const pad = (n: number) => String(n).padStart(16, "0");

/**
 * Durable, ordered, AES-256-GCM encrypted queue. One sealed file per message: write to a temp file, fsync, rename, fsync the directory.
 * `enqueue` resolves only after the data is on disk; the caller acknowledges the device after that and not before.
 * Nothing but ciphertext and the sequence number (file name) is ever written.
 */
export class EncryptedQueue {
  readonly dir: string;
  private readonly deadDir: string;
  private readonly corruptDir: string;
  private readonly key: Buffer;
  private readonly maxItems: number;
  private readonly maxBytes: number;
  private readonly highWater: number;
  private readonly maxDead: number;
  private seq = 0;
  private items = new Map<number, number>(); // seq -> bytes
  private bytes = 0;
  private recent = new Set<string>();
  private recentOrder: string[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  private deadCount = 0;
  private corruptCount = 0;
  private droppedDead = 0;

  constructor(o: QueueOptions) {
    this.dir = join(o.dir, "queue");
    this.deadDir = join(o.dir, "dead");
    this.corruptDir = join(o.dir, "corrupt");
    this.key = o.key;
    this.maxItems = o.maxItems ?? 50_000;
    this.maxBytes = o.maxBytes ?? 512 * 1024 * 1024;
    this.highWater = o.highWater ?? 0.8;
    this.maxDead = o.maxDeadLetters ?? 10_000;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  async init(): Promise<void> {
    for (const d of [this.dir, this.deadDir, this.corruptDir]) await mkdir(d, { recursive: true, mode: 0o700 });
    let max = 0;
    for (const f of await readdir(this.dir)) {
      if (f.endsWith(".tmp")) { await rm(join(this.dir, f), { force: true }); continue; }
      const m = /^(\d{16})\.q$/.exec(f);
      if (!m) continue;
      const seq = Number(m[1]);
      const size = (await stat(join(this.dir, f))).size;
      this.items.set(seq, size);
      this.bytes += size;
      max = Math.max(max, seq);
    }
    for (const f of await readdir(this.deadDir)) {
      const m = /^(\d{16})\.dl$/.exec(f);
      if (m) { this.deadCount++; max = Math.max(max, Number(m[1])); }
    }
    this.corruptCount = (await readdir(this.corruptDir)).length;
    this.seq = max;
    // Warm the local duplicate filter from what is still queued.
    for (const seq of [...this.items.keys()].sort((a, b) => a - b).slice(-2000)) {
      const e = await this.read(seq).catch(() => undefined);
      if (e) this.remember(e.hash);
    }
  }

  private remember(h: string) {
    this.recent.add(h);
    this.recentOrder.push(h);
    if (this.recentOrder.length > 5000) this.recent.delete(this.recentOrder.shift() as string);
  }

  pressure(): Pressure {
    if (this.items.size >= this.maxItems || this.bytes >= this.maxBytes) return "full";
    if (this.items.size >= this.maxItems * this.highWater || this.bytes >= this.maxBytes * this.highWater) return "high";
    return "ok";
  }
  depth(): number { return this.items.size; }
  sizeBytes(): number { return this.bytes; }
  deadLetterCount(): number { return this.deadCount; }
  corruptedCount(): number { return this.corruptCount; }
  droppedDeadLetters(): number { return this.droppedDead; }

  private async writeSealed(path: string, aad: string, obj: unknown): Promise<number> {
    const blob = seal(this.key, Buffer.from(JSON.stringify(obj), "utf8"), aad);
    const tmp = `${path}.tmp`;
    const fh = await fopen(tmp, "w", 0o600);
    try { await fh.writeFile(blob); await fh.sync(); } finally { await fh.close(); }
    await rename(tmp, path);
    await this.syncDir(join(path, ".."));
    return blob.length;
  }

  private async syncDir(dir: string) {
    try { const d = await fopen(dir, "r"); try { await d.sync(); } finally { await d.close(); } } catch { /* some platforms cannot fsync a directory */ }
  }

  /** Returns `duplicate: true` when an identical message is already waiting (nothing new is stored; the device may still be acknowledged). */
  enqueue(m: InboundMessage): Promise<{ seq: number; hash: string; duplicate: boolean }> {
    return this.serial(async () => {
      const hash = messageHash(m.instrumentId, m.payload);
      if (this.recent.has(hash) && [...this.items.keys()].length > 0) {
        const existing = await this.findByHash(hash);
        if (existing) return { seq: existing.seq, hash, duplicate: true };
      }
      if (this.pressure() === "full") throw new QueueFullError();
      const seq = this.seq + 1;
      const entry: QueueEntry = { ...m, seq, hash, attempts: 0 };
      const size = await this.writeSealed(join(this.dir, `${pad(seq)}.q`), pad(seq), entry);
      this.seq = seq;
      this.items.set(seq, size);
      this.bytes += size;
      this.remember(hash);
      return { seq, hash, duplicate: false };
    });
  }

  private async findByHash(hash: string): Promise<QueueEntry | undefined> {
    for (const seq of [...this.items.keys()].sort((a, b) => b - a).slice(0, 2000)) {
      const e = await this.read(seq).catch(() => undefined);
      if (e?.hash === hash) return e;
    }
    return undefined;
  }

  private async read(seq: number): Promise<QueueEntry> {
    const blob = await readFile(join(this.dir, `${pad(seq)}.q`));
    return JSON.parse(unseal(this.key, blob, pad(seq)).toString("utf8")) as QueueEntry;
  }

  /** Oldest entry (ordered replay). Entries that cannot be decrypted are moved to `corrupt/` and counted, never silently dropped. */
  peek(): Promise<QueueEntry | undefined> {
    return this.serial(async () => {
      for (;;) {
        const seq = [...this.items.keys()].sort((a, b) => a - b)[0];
        if (seq === undefined) return undefined;
        try { return await this.read(seq); } catch {
          await rename(join(this.dir, `${pad(seq)}.q`), join(this.corruptDir, `${pad(seq)}.q`)).catch(() => undefined);
          this.bytes -= this.items.get(seq) ?? 0;
          this.items.delete(seq);
          this.corruptCount++;
        }
      }
    });
  }

  ack(seq: number): Promise<void> {
    return this.serial(async () => {
      await rm(join(this.dir, `${pad(seq)}.q`), { force: true });
      this.bytes -= this.items.get(seq) ?? 0;
      this.items.delete(seq);
    });
  }

  recordAttempt(entry: QueueEntry): Promise<void> {
    return this.serial(async () => {
      if (!this.items.has(entry.seq)) return;
      const e: QueueEntry = { ...entry, attempts: entry.attempts + 1, firstFailureAt: entry.firstFailureAt ?? new Date().toISOString() };
      const size = await this.writeSealed(join(this.dir, `${pad(entry.seq)}.q`), pad(entry.seq), e);
      this.bytes += size - (this.items.get(entry.seq) ?? 0);
      this.items.set(entry.seq, size);
    });
  }

  /** Moves a queued message to the dead-letter store (permanent failure). The reason is sealed with the message. */
  deadLetter(seq: number, reason: string): Promise<void> {
    return this.serial(async () => {
      const entry = await this.read(seq);
      await this.storeDead(seq, reason, entry);
      await rm(join(this.dir, `${pad(seq)}.q`), { force: true });
      this.bytes -= this.items.get(seq) ?? 0;
      this.items.delete(seq);
    });
  }

  /** A message the agent refused before queueing (malformed). Kept for diagnosis, capped. */
  rejectToDead(m: InboundMessage, reason: string): Promise<void> {
    return this.serial(async () => {
      if (this.deadCount >= this.maxDead) { this.droppedDead++; return; }
      const seq = ++this.seq;
      await this.storeDead(seq, reason, { ...m, seq, hash: messageHash(m.instrumentId, m.payload), attempts: 0 });
    });
  }

  private async storeDead(seq: number, reason: string, entry: QueueEntry) {
    const dl: DeadLetter = { seq, reason, deadAt: new Date().toISOString(), entry };
    await this.writeSealed(join(this.deadDir, `${pad(seq)}.dl`), `dead-${pad(seq)}`, dl);
    this.deadCount++;
  }

  async listDead(): Promise<DeadLetter[]> {
    const out: DeadLetter[] = [];
    for (const f of (await readdir(this.deadDir)).sort()) {
      const m = /^(\d{16})\.dl$/.exec(f);
      if (!m) continue;
      out.push(JSON.parse(unseal(this.key, await readFile(join(this.deadDir, f)), `dead-${m[1]}`).toString("utf8")) as DeadLetter);
    }
    return out;
  }

  /** Operator action after fixing the cause (e.g. instrument registered in the Lab app): put a dead letter back at the tail. */
  requeueDead(seq: number): Promise<void> {
    return this.serial(async () => {
      const p = join(this.deadDir, `${pad(seq)}.dl`);
      const dl = JSON.parse(unseal(this.key, await readFile(p), `dead-${pad(seq)}`).toString("utf8")) as DeadLetter;
      const next = this.seq + 1;
      const entry: QueueEntry = { ...dl.entry, seq: next, attempts: 0, firstFailureAt: undefined };
      const size = await this.writeSealed(join(this.dir, `${pad(next)}.q`), pad(next), entry);
      this.seq = next;
      this.items.set(next, size);
      this.bytes += size;
      await rm(p, { force: true });
      this.deadCount--;
    });
  }
}
