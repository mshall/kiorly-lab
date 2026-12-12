import { createHmac } from "node:crypto";
import { kiorlyEnv } from "../../common/env-compat";

/**
 * Query-string signature of the Kiorly partner settlement-statement route (LG-COM-19; spec `kiorex-platform/Docs/PARTNER_STATEMENT_CLIENT_CHANGES.md` section 2; pure, the same file ships in Pharmacy and Lab).
 * The contract request HMAC covers method, path and body hash only; this second HMAC (`X-Kiorly-Query-Signature`) covers the query string, with the request's own timestamp and nonce so it cannot be moved to another request.
 * canonical = "kiorly-query-v1\n" + timestamp + "\n" + nonce + "\n" + METHOD + "\n" + path + "\n" + canonicalQuery; signature = base64url(HMAC-SHA256(secret, canonical)), the same secret that signs the request.
 */
export const QUERY_SIGNATURE_HEADER = "X-Kiorly-Query-Signature";

/** Sorted `key=value` pairs (by key, then value), key and value percent-encoded with encodeURIComponent, joined with `&`; no query = empty string. */
export function canonicalQuery(query: string | URLSearchParams | undefined): string {
  const raw = typeof query === "string" ? (query.startsWith("?") ? query.slice(1) : query) : query;
  const pairs = [...new URLSearchParams(raw ?? "")];
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
}

export function signStatementQuery(secret: string, i: { timestamp: string; nonce: string; method: string; path: string; query: string | URLSearchParams | undefined }): string {
  const canonical = `kiorly-query-v1\n${i.timestamp}\n${i.nonce}\n${i.method.toUpperCase()}\n${i.path}\n${canonicalQuery(i.query)}`;
  return createHmac("sha256", secret).update(canonical).digest("base64url");
}

/**
 * The secret that signs the statement request. `KIORLY_STATEMENT_ORG_SECRET` (the per-organisation value Kiorly derives from its master, 16+ characters, secret by reference) wins when set;
 * otherwise the registered client secret is used (the platform accepts both while `COMMISSION_STATEMENT_CLINIC_AUTH` is `either`, and Pharmacy/Lab partners always use their registered secret).
 */
export function statementSigningSecret(registered: string, env: Record<string, string | undefined> = process.env): string {
  const own = kiorlyEnv(env, "STATEMENT_ORG_SECRET")?.trim();
  return own && own.length >= 16 ? own : registered;
}

/**
 * Wire headers of a statement request: the contract signer also returns the raw client secret as `X-Kiorly-Client-Secret`, but the platform verifies the HMAC with the secret it already holds and never reads that header,
 * so it is dropped here (the secret only signs; it is never sent, like the passport, consent and reference-feed clients). Case-insensitive.
 */
export function statementWireHeaders(signed: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(signed).filter(([k]) => k.toLowerCase() !== "x-kiorly-client-secret"));
}

/** The statement request leaves only over HTTPS in production (plain HTTP is allowed only for a loopback host or outside production), so a mis-set base URL cannot expose the signature, org ref or statement. */
export function assertStatementUrl(url: URL, env: Record<string, string | undefined> = process.env): void {
  if (url.protocol === "https:") return;
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.hostname.endsWith(".localhost");
  if (url.protocol === "http:" && (env.NODE_ENV !== "production" || loopback)) return;
  throw new Error("statement base URL must be https");
}
