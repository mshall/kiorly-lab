/**
 * W484 (Business-without-Marketplace, D1, Lab): which Kiorly peer a base URL belongs to, and no silent loopback in production.
 *
 * One configuration name (`KIORLY_BASE_URL`) used to serve three different peers (Marketplace connect and leads, Passport scan, the outbox target) and fell back to `http://localhost:4000` everywhere. Now each peer has its own optional name, the old names stay as the backward
 * compatible fallback, and a production deployment with nothing configured gets `null` (the caller answers its own typed refusal before any send).
 *
 * Precedence: the peer's own variable, the tenant's stored host (written when the pharmacy connected), `KIORLY_BASE_URL`, `KIORLY_API_URL`, then the
 * developer loopback host outside production only.
 */
export type KiorlyPeer = "marketplace" | "passport" | "outbox";
type Env = Record<string, string | undefined>;

export const KIORLY_PEER_ENV: Record<KiorlyPeer, string> = {
  marketplace: "KIORLY_MARKETPLACE_BASE_URL",
  passport: "KIORLY_PASSPORT_BASE_URL",
  outbox: "KIORLY_OUTBOX_BASE_URL",
};
export const KIORLY_DEV_HOST = "http://localhost:4000";

const clean = (v: string | null | undefined): string | undefined => { const t = v?.trim(); return t ? t : undefined; };
const strip = (u: string): string => u.replace(/\/+$/, "").replace(/\/api\/v1$/, "");

/** The base URL (no trailing slash, no `/api/v1`) for one peer, or `null` when production has none configured. */
export function kiorlyPeerBase(peer: KiorlyPeer, stored?: string | null, env: Env = process.env): string | null {
  const explicit = clean(env[KIORLY_PEER_ENV[peer]]) ?? clean(stored) ?? clean(env.KIORLY_BASE_URL) ?? clean(env.KIORLY_API_URL);
  if (explicit) return strip(explicit);
  return env.NODE_ENV === "production" ? null : KIORLY_DEV_HOST;
}

/**
 * The outbox delivery URL for a partner webhook path, or `null` (production, nothing configured). Order is unchanged from before for every deployment that
 * had a host: the tenant's stored host, else `KIORLY_WEBHOOK_URL` (a full URL), else the developer loopback host outside production. `KIORLY_OUTBOX_BASE_URL`
 * is the new explicit name for this peer and wins over the stored host.
 */
export function kiorlyOutboxUrl(path: string, stored?: string | null, env: Env = process.env): string | null {
  if (clean(env[KIORLY_PEER_ENV.outbox]) || clean(stored)) return `${kiorlyPeerBase("outbox", stored, env)}${path}`;
  const full = clean(env.KIORLY_WEBHOOK_URL);
  if (full) return full;
  return env.NODE_ENV === "production" ? null : `${KIORLY_DEV_HOST}${path}`;
}
