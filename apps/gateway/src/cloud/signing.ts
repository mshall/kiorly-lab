import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { sha256Hex } from "../core/hash.ts";

/**
 * Request signing (additive to `x-gateway-id` / `x-gateway-key`, which the Lab API authenticates with today).
 * Canonical string: v1 \n METHOD \n path \n timestamp(ms) \n nonce \n sha256(body).
 * HMAC secret = sha256(gateway key), the value the Lab API already stores as `keyHash`, so the server can verify without storing anything new.
 * The signature gives integrity, a freshness window and replay detection; authentication is still the key header. See _docs/lab/LAB_GATEWAY.md.
 */
export const SIG_VERSION = "v1";
export const signingSecret = (gatewayKey: string): string => sha256Hex(gatewayKey);

export function canonical(method: string, path: string, ts: string, nonce: string, body: string): string {
  return [SIG_VERSION, method.toUpperCase(), path, ts, nonce, sha256Hex(body)].join("\n");
}

export interface SignedHeaders { "x-gateway-timestamp": string; "x-gateway-nonce": string; "x-gateway-signature": string }

export function sign(gatewayKey: string, method: string, path: string, body: string, now = Date.now(), nonce = randomBytes(16).toString("base64url")): SignedHeaders {
  const ts = String(now);
  const mac = createHmac("sha256", signingSecret(gatewayKey)).update(canonical(method, path, ts, nonce, body)).digest("hex");
  return { "x-gateway-timestamp": ts, "x-gateway-nonce": nonce, "x-gateway-signature": `${SIG_VERSION}=${mac}` };
}

export type VerifyResult = { ok: true } | { ok: false; code: "SIGNATURE_MALFORMED" | "SIGNATURE_STALE" | "SIGNATURE_INVALID" | "NONCE_REPLAY" };

/** Server-side reference (used by the local stub and proposed for the Lab API). `secret` is the stored key hash. */
export class SignatureVerifier {
  private seen = new Map<string, number>();
  private readonly skewMs: number;
  private readonly now: () => number;
  constructor(skewMs = 5 * 60_000, now: () => number = Date.now) { this.skewMs = skewMs; this.now = now; }

  verify(secret: string, method: string, path: string, body: string, h: Partial<Record<keyof SignedHeaders, string>>): VerifyResult {
    const ts = h["x-gateway-timestamp"], nonce = h["x-gateway-nonce"], sig = h["x-gateway-signature"];
    if (!ts || !nonce || !sig || !/^\d{10,16}$/.test(ts) || nonce.length < 16 || nonce.length > 64 || !sig.startsWith(`${SIG_VERSION}=`)) return { ok: false, code: "SIGNATURE_MALFORMED" };
    if (Math.abs(this.now() - Number(ts)) > this.skewMs) return { ok: false, code: "SIGNATURE_STALE" };
    const want = Buffer.from(createHmac("sha256", secret).update(canonical(method, path, ts, nonce, body)).digest("hex"));
    const got = Buffer.from(sig.slice(SIG_VERSION.length + 1));
    if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, code: "SIGNATURE_INVALID" };
    for (const [n, t] of this.seen) if (this.now() - t > this.skewMs * 2) this.seen.delete(n);
    if (this.seen.has(nonce)) return { ok: false, code: "NONCE_REPLAY" };
    this.seen.set(nonce, this.now());
    return { ok: true };
  }
}
