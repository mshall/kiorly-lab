import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * ADR-064 report verification primitives. Pure: no I/O, no clock.
 * "Platform attestation" proves that THIS platform recorded exactly this report version and content hash. It is not a legally recognised individual
 * signature and not an organisational seal; the public page and the PDF must never say it is.
 */

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Opaque public token for the QR code: 18 random bytes (144 bits), base64url, 24 characters. Carries no patient or result data. */
export const newVerificationRef = (): string => randomBytes(18).toString("base64url");
export const isVerificationRef = (s: string): boolean => /^[A-Za-z0-9_-]{24}$/.test(s);

/** Human-readable reference: 16 Crockford base32 characters (80 bits), stored without dashes, shown as XXXX-XXXX-XXXX-XXXX. */
export function newShortCode(): string {
  const b = randomBytes(10);
  let bits = 0n;
  for (const x of b) bits = (bits << 8n) | BigInt(x);
  let out = "";
  for (let i = 15; i >= 0; i--) out += CROCKFORD[Number((bits >> BigInt(i * 5)) & 31n)];
  return out;
}
export const formatShortCode = (c: string): string => c.replace(/(.{4})(?=.)/g, "$1-");

/** Accepts what a person types: case-insensitive, dashes and spaces ignored, Crockford look-alikes (I L O) mapped. Returns null when it is not a valid code. */
export function normalizeShortCode(input: string): string | null {
  const s = input.toUpperCase().replace(/[\s-]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0");
  return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(s) ? s : null;
}

export interface AttestationInput { reportId: string; orgId: string; orderId: string; version: number; contentHash: string; signedAt: Date }

/** Canonical string that is sealed. Version-prefixed so the format can change without ambiguity. */
export const attestationMessage = (i: AttestationInput): string => ["kxlab-report-v1", i.reportId, i.orgId, i.orderId, String(i.version), i.contentHash, i.signedAt.toISOString()].join("|");

export const attest = (i: AttestationInput, key: string): string => createHmac("sha256", key).update(attestationMessage(i)).digest("hex");

export function attestationMatches(i: AttestationInput, stored: string, key: string): boolean {
  const want = Buffer.from(attest(i, key));
  const got = Buffer.from(stored);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Constant-time comparison of two hex SHA-256 strings (case-insensitive). */
export function sameSha256(a: string, b: string): boolean {
  if (!/^[0-9a-fA-F]{64}$/.test(a) || !/^[0-9a-fA-F]{64}$/.test(b)) return false;
  return timingSafeEqual(Buffer.from(a.toLowerCase()), Buffer.from(b.toLowerCase()));
}

export type VerificationStatus = "VALID" | "SUPERSEDED" | "REVOKED" | "INTEGRITY_FAILED";
