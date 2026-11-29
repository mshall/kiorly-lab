import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { after } from "node:test";

export const newKey = (): Buffer => randomBytes(32);

const dirs: string[] = [];
export async function tmp(): Promise<string> { const d = await mkdtemp(join(tmpdir(), "kx-gw-test-")); dirs.push(d); return d; }
after(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }); });

export async function waitFor(fn: () => boolean | Promise<boolean>, ms = 4000, what = "condition"): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await new Promise((r) => setTimeout(r, 15)); }
  throw new Error(`timeout waiting for ${what}`);
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
