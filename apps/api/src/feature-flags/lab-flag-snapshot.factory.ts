import type { Prisma } from "../generated/prisma/client";
import { contractsFlagSnapshotCrypto, createDbFlagSnapshotStore, flagSnapshotConfig, splitSnapshotUrl } from "@kiorly/flag-snapshot";
import type { FlagSnapshotConsumerConfig, FlagSnapshotCrypto, FlagSnapshotStore } from "@kiorly/flag-snapshot";
import { lkgPolicy } from "./flag-lkg";
import { parseGateSatisfiedMaxStaleMs, resolveMaxStaleMs } from "./flag-stale-bound";

/**
 * Lab's glue for the shared signed flag snapshot consumer (`@kiorly/flag-snapshot`, kiorly-backend-components slim pack; vendored tarball, never a copy).
 * Everything here is a Lab-specific NAME or POLICY; no snapshot logic lives in this repository any more.
 *
 *  - The settings (`labFlagConfig`) read Lab's own variables (D-PHA-3) and nothing else: KIORLY_FLAGS_URL (the FULL snapshot URL; its presence is the only thing that
 *    makes the product "managed"), KIORLY_PRODUCT_KEY / KIORLY_PRODUCT_SECRET, FLAGS_POLL_ENABLED, FLAGS_POLL_INTERVAL_MS, KIORLY_FLAGS_MAX_STALE_MS,
 *    KIORLY_FLAGS_LKG_MAX_AGE_MS, KIORLY_FLAGS_FETCH_TIMEOUT_MS, KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS, KIORLY_FLAGS_ACCEPT_VERSION_RESET (= `kiorly-lab`).
 *    The shared module's own switches (KIORLY_CONTROL_PLANE_URL, KIORLY_FLAGS_HOLD_EXPIRED_OFF, KIORLY_FLAGS_LOCAL_OFF, KIORLY_FLAGS_TIMEOUT_MS, ...) are NEVER read:
 *    the config is built with `flagSnapshotConfig` (not `flagSnapshotConfigFromEnv`), so none of them can lift an expired OFF, hold a launch-locked flag open, or
 *    change the timeout here (pinned in `flag-snapshot-shared.node.test.ts`).
 *  - Sticky OFF is pinned to `outage` (an OFF whose expiry lapses while the cache cannot be confirmed is never lifted on this clock; a confirmed snapshot honours
 *    the expiry as before). D-PHA-2: it now also holds an OFF whose expiry was already past at the last confirmation (stricter).
 *  - The bound: unset = none unless polling is on (then 24 h, clamp 60 s to 30 d); an explicit KIORLY_FLAGS_MAX_STALE_MS wins and 0 or invalid means none; with no control
 *    plane and no polling nothing applies (Lab's `resolveMaxStaleMs`, unchanged: the shared parser treats an invalid value as the 24 h default instead).
 */
export const LAB_PRODUCT = "kiorly-lab";
type Env = Record<string, string | undefined>;

/** The variables the settings depend on: the service rebuilds the shared config only when one of them changed (Lab reads its environment at call time). */
export const LAB_FLAG_ENV = [
  "KIORLY_FLAGS_URL", "KIORLY_PRODUCT_KEY", "KIORLY_PRODUCT_SECRET", "FLAGS_POLL_ENABLED", "FLAGS_POLL_INTERVAL_MS", "KIORLY_FLAGS_MAX_STALE_MS",
  "KIORLY_FLAGS_LKG_MAX_AGE_MS", "KIORLY_FLAGS_FETCH_TIMEOUT_MS", "KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS", "KIORLY_FLAGS_ACCEPT_VERSION_RESET",
] as const;
export const labFlagEnvKey = (env: Env): string => LAB_FLAG_ENV.map((k) => env[k] ?? "\u0000").join("\u0001");

const NO_URL_PLACEHOLDER = "http://flag-control-plane.invalid";

export const labPollingOn = (env: Env = process.env): boolean => env.FLAGS_POLL_ENABLED === "true";

export function labFlagConfig(env: Env = process.env): FlagSnapshotConsumerConfig {
  const rawUrl = env.KIORLY_FLAGS_URL ?? "";
  const managed = rawUrl !== "";
  const polling = labPollingOn(env);
  // Polling on without a URL is a misconfiguration the previous code still aged out (the cache cannot be refreshed, so the bound applies): the shared consumer needs a base
  // URL to count as "refreshable", so a placeholder stands in and `labFetch` refuses every request while KIORLY_FLAGS_URL is unset (no request is ever made).
  let target = { controlPlaneUrl: managed ? rawUrl : polling ? NO_URL_PLACEHOLDER : "", snapshotPath: "" };
  // an unparsable URL still counts as managed; every poll then fails (last good kept), exactly as before
  try { if (managed) target = splitSnapshotUrl(rawUrl); } catch { /* keep the raw value */ }
  const policy = lkgPolicy(env);
  const maxStaleMs = resolveMaxStaleMs(env.KIORLY_FLAGS_MAX_STALE_MS, polling ? policy.maxAgeMs : null, managed || polling);
  const n = Number(env.FLAGS_POLL_INTERVAL_MS ?? 30_000);
  const pollMs = Number.isFinite(n) && n >= 1000 ? n : 30_000;
  return flagSnapshotConfig({
    product: LAB_PRODUCT,
    controlPlaneUrl: target.controlPlaneUrl,
    snapshotPath: target.snapshotPath,
    productKey: env.KIORLY_PRODUCT_KEY ?? "",
    secret: env.KIORLY_PRODUCT_SECRET || null,
    pollMs,
    // STALE only gates the sticky OFF (the stale alert has no listener here): two missed polls
    staleMs: Math.max(60_000, 2 * pollMs),
    maxStaleMs,
    gateSatisfiedMaxStaleMs: parseGateSatisfiedMaxStaleMs(env.KIORLY_FLAGS_GATE_SATISFIED_MAX_STALE_MS, maxStaleMs),
    hardValidityMs: null,
    timeoutMs: policy.fetchTimeoutMs,
    acceptVersionReset: env.KIORLY_FLAGS_ACCEPT_VERSION_RESET === LAB_PRODUCT,
    // pinned, never read from the environment (see the file comment)
    expiredOffHold: "outage",
    backoff: "exponential",
    strictShape: false,
    localOff: new Set(),
  });
}

/** The placeholder base (polling on, no KIORLY_FLAGS_URL) is never fetched: the poll fails before any request, as the previous code did. */
export const labFetchAllowed = (env: Env = process.env): boolean => (env.KIORLY_FLAGS_URL ?? "") !== "";

/** Lab never polled without a product key (the call failed before the network): the shared signer is kept but refuses an empty key, so the poll fails closed with no request. */
export const labCrypto: FlagSnapshotCrypto = {
  ...contractsFlagSnapshotCrypto,
  signRequest: (i) => {
    if (!i.productKey) throw new Error("KIORLY_PRODUCT_KEY is not configured");
    return contractsFlagSnapshotCrypto.signRequest(i);
  },
};

type CacheDelegate = {
  findUnique(a: { where: { product: string } }): Promise<{ body: unknown; etag: string | null; fetchedAt?: Date | null } | null>;
  upsert(a: { where: { product: string }; create: Record<string, unknown>; update: Record<string, unknown> }): Promise<unknown>;
  update(a: { where: { product: string }; data: Record<string, unknown> }): Promise<unknown>;
};

/**
 * The shared DB store adapter over Lab's own `FlagSnapshotCache` row (product, version, etag, body, fetchedAt): the table and its columns are unchanged, so a row written
 * by the previous code loads and a rollback of this change reads rows written by this one. No database: nothing is persisted (cold start on code defaults).
 * `onRow` sees the stored body (counters only). A row without a `fetchedAt` (the column is NOT NULL in the schema) gets the oldest age anchor: fail closed.
 */
export function labFlagStore(prisma: { flagSnapshotCache: CacheDelegate } | undefined, onRow: (body: unknown) => void = () => undefined): FlagSnapshotStore {
  if (!prisma) return { load: async () => null, save: async () => undefined };
  const where = { product: LAB_PRODUCT };
  return createDbFlagSnapshotStore({
    product: LAB_PRODUCT,
    find: async () => {
      const row = await prisma.flagSnapshotCache.findUnique({ where });
      if (!row) return null;
      onRow(row.body);
      return { payload: row.body, etag: row.etag ?? null, fetchedAt: row.fetchedAt ?? new Date(0) };
    },
    upsert: async (w) => {
      const body = w.payload as Prisma.InputJsonValue;
      await prisma.flagSnapshotCache.upsert({
        where,
        create: { product: LAB_PRODUCT, version: w.versionText, etag: w.etag, body, fetchedAt: w.fetchedAt },
        update: { version: w.versionText, etag: w.etag, body, fetchedAt: w.fetchedAt },
      });
    },
    // a 304 confirms the cache: move the age anchor (the table has no attempt or error column, so a failed attempt writes nothing)
    touch: async (p) => {
      if (!p.fetchedAt) return;
      await prisma.flagSnapshotCache.update({ where, data: { fetchedAt: p.fetchedAt } });
    },
  });
}
