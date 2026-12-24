import { createHash } from "node:crypto";

/**
 * Deterministic payload corpus for the specimen QR golden test (W392): synthetic label payloads in the real shape
 * `KLB|<accession>|<barcode>|<order>` (cut to 100 characters like `specimens.service.ts`), report verification URLs, every length from 0 to the
 * 106 byte limit, Arabic text (UTF-8 bytes), digits only and upper-case only texts.
 */
const ALNUM = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0x100000000; };
}
export function specimenPayloads(): string[] {
  const rnd = lcg(3922);
  const pick = (n: number) => Array.from({ length: n }, () => ALNUM[Math.floor(rnd() * ALNUM.length)]).join("");
  const out: string[] = [];
  for (let i = 0; i < 60; i += 1) out.push(`KLB|CAI2612${String(i).padStart(2, "0")}-${String(1000 + i).padStart(4, "0")}|${pick(12)}|ORD-${pick(8)}`.slice(0, 100));
  for (let i = 0; i < 20; i += 1) out.push(`KLB|${pick(14)}|${String(Math.floor(rnd() * 1e12)).padStart(12, "0")}|`.slice(0, 100));
  for (let i = 0; i < 20; i += 1) out.push(`https://lab.kiorly.test/verify/rep_${pick(20)}`);
  for (let n = 0; n <= 106; n += 1) out.push(("KLB|0123456789ABCDEF".repeat(8) + "x".repeat(106)).slice(0, n));
  for (let n = 1; n <= 12; n += 1) out.push("مختبر النور ".repeat(n).slice(0, 35));
  out.push("1234567890".repeat(10), "ABCDEFGHIJ".repeat(10), "a".repeat(106), "\u00e9".repeat(53));
  return out;
}
export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");
