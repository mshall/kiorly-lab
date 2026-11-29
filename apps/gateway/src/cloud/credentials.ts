import { mkdir, readFile, rename, stat, open as fopen } from "node:fs/promises";
import { dirname, join } from "node:path";
import { open as unseal, seal } from "../core/seal.ts";
import { sha256Hex } from "../core/hash.ts";

export type CredentialState = "ACTIVE" | "CREDENTIAL_REJECTED" | "KEY_EXPIRED";

export interface Credentials {
  gatewayId: string;
  /** Key currently in use. */
  key: string;
  /** Staged replacement (rotation). Tried first; the old key stays as a fallback until the new one is proven. */
  nextKey?: string;
  state: CredentialState;
  /** Fingerprint of the key that was rejected, so a changed file resumes uploads and an unchanged one does not. */
  rejectedFingerprint?: string;
  enrolledAt?: string;
  updatedAt: string;
}

export const fingerprint = (key: string): string => sha256Hex(key).slice(0, 12);

/** Credentials are encrypted at rest with the same key as the queue. */
export class CredentialStore {
  private readonly path: string;
  private readonly key: Buffer;
  constructor(dir: string, key: Buffer) { this.key = key; this.path = join(dir, "credentials.enc"); }

  async load(): Promise<Credentials | undefined> {
    try { return JSON.parse(unseal(this.key, await readFile(this.path), "credentials").toString("utf8")) as Credentials; } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw e;
    }
  }
  async mtimeMs(): Promise<number> { try { return (await stat(this.path)).mtimeMs; } catch { return 0; } }

  async save(c: Credentials): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.tmp`;
    const fh = await fopen(tmp, "w", 0o600);
    try { await fh.writeFile(seal(this.key, Buffer.from(JSON.stringify(c)), "credentials")); await fh.sync(); } finally { await fh.close(); }
    await rename(tmp, this.path);
  }

  async set(gatewayId: string, key: string, enrolledAt?: string): Promise<Credentials> {
    const c: Credentials = { gatewayId, key, state: "ACTIVE", enrolledAt, updatedAt: new Date().toISOString() };
    await this.save(c);
    return c;
  }
  /** Rotation, step 1: after the Lab app issued a new key (old key valid for the grace window), stage it without stopping the agent. */
  async stageNext(nextKey: string): Promise<Credentials> {
    const c = await this.load();
    if (!c) throw new Error("not enrolled");
    const n: Credentials = { ...c, nextKey, state: "ACTIVE", rejectedFingerprint: undefined, updatedAt: new Date().toISOString() };
    await this.save(n);
    return n;
  }
  /** Rotation, step 2: the new key worked. */
  async promote(): Promise<Credentials> {
    const c = await this.load();
    if (!c?.nextKey) throw new Error("nothing staged");
    const n: Credentials = { ...c, key: c.nextKey, nextKey: undefined, state: "ACTIVE", rejectedFingerprint: undefined, updatedAt: new Date().toISOString() };
    await this.save(n);
    return n;
  }
  /** The staged key was rejected; drop it and keep the current one. */
  async dropNext(): Promise<void> { const c = await this.load(); if (c) await this.save({ ...c, nextKey: undefined, updatedAt: new Date().toISOString() }); }
  async mark(state: CredentialState, rejectedKey?: string): Promise<Credentials> {
    const c = await this.load();
    if (!c) throw new Error("not enrolled");
    const n: Credentials = { ...c, state, rejectedFingerprint: rejectedKey ? fingerprint(rejectedKey) : undefined, updatedAt: new Date().toISOString() };
    await this.save(n);
    return n;
  }
}
