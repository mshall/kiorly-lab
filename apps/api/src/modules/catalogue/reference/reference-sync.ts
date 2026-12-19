import { Inject, Injectable, Logger } from "@nestjs/common";
import { KIORLY_HEADERS, REFERENCE_FEED_DEFAULT_PAGE, REFERENCE_FEED_PATH, normaliseSearchText, signControlPlaneRequest, signKiorlyRequest, validateReferenceFeedPage, verifyReferenceFeedPage, type ReferenceFeedItem, type ReferenceFeedPage } from "@kiorly/contracts";
import { PrismaService } from "../../../prisma/prisma.service";
import { kiorlyEnv } from "../../../common/env-compat";
import { guardedFetch } from "../../../common/outbound-breaker";

export const KIND = "LAB_LOINC" as const;
const MAX_PAGES = 400;
const MAX_ITEMS = 300_000;
const MIN_MANUAL_GAP_MS = 60_000;

export interface FeedConn { baseUrl: string; key: string; secret: string; scheme: "product-key" | "client" }
/**
 * Where to pull from and with what. Two credentials, the first that is configured wins:
 *  1. the control-plane product key (KIORLY_PRODUCT_KEY / KIORLY_PRODUCT_SECRET, scheme `product-key`);
 *  2. the DEDICATED reference feed credential of this product and environment (KIORLY_REFERENCE_FEED_CLIENT_KEY / _SECRET, scheme `client`, secret at least 32 characters). It is NOT the plan-price pair
 *     (KIOREX_PLANS_ADMIN_CLIENT_*) and there is no fallback to it: the platform scopes each key to one catalogue and can revoke one product without the other.
 * Either way the secret is never sent and the response page is verified with it. The platform origin is KIORLY_REFERENCE_FEED_URL (the registry sets it per environment), else the origin of KIORLY_FLAGS_URL.
 * Nothing configured: not configured, the list stays as it is and the screen says so.
 */
export function feedConn(env: NodeJS.ProcessEnv = process.env): FeedConn | null {
  const pk = kiorlyEnv(env, "PRODUCT_KEY")?.trim(), ps = kiorlyEnv(env, "PRODUCT_SECRET")?.trim();
  const sk = kiorlyEnv(env, "REFERENCE_FEED_CLIENT_KEY")?.trim(), ss = kiorlyEnv(env, "REFERENCE_FEED_CLIENT_SECRET")?.trim();
  const cred = pk && ps ? { key: pk, secret: ps, scheme: "product-key" as const } : sk && ss && sk.length >= 8 && ss.length >= 32 ? { key: sk, secret: ss, scheme: "client" as const } : null;
  if (!cred) return null;
  let baseUrl = kiorlyEnv(env, "REFERENCE_FEED_URL")?.trim();
  if (!baseUrl) { const f = kiorlyEnv(env, "FLAGS_URL")?.trim(); if (!f) return null; try { baseUrl = `${new URL(f).origin}${REFERENCE_FEED_PATH}`; } catch { return null; } }
  return { baseUrl: baseUrl.replace(/\/$/, ""), ...cred };
}

/** Request headers for one feed call (the secret is used to sign and never sent). */
export function feedHeaders(conn: FeedConn, path: string): Record<string, string> {
  if (conn.scheme === "product-key") return signControlPlaneRequest({ productKey: conn.key, productSecret: conn.secret, method: "GET", path }).headers;
  const h = { ...signKiorlyRequest({ clientKey: conn.key, clientSecret: conn.secret, method: "GET", path }).headers };
  delete h[KIORLY_HEADERS.clientSecret];
  return h;
}

export type SyncResult = { status: "updated" | "unchanged" | "failed" | "not-configured" | "throttled"; snapshotSeq: number; fetched: number; error?: string };

/** Everything that can go wrong with one page, as a plain Error: the caller leaves the previous version in place. */
export async function fetchSnapshot(conn: FeedConn, since: number, fetchImpl: typeof fetch = fetch): Promise<{ catalogue: ReferenceFeedPage["catalogue"]; snapshotSeq: number; items: ReferenceFeedItem[] }> {
  const items: ReferenceFeedItem[] = [];
  let after: string | undefined; let first: ReferenceFeedPage | null = null;
  for (let n = 0; n < MAX_PAGES; n++) {
    const url = new URL(`${conn.baseUrl}/${KIND}/snapshot`);
    url.searchParams.set("since", String(since)); url.searchParams.set("limit", String(REFERENCE_FEED_DEFAULT_PAGE)); if (after) url.searchParams.set("after", after);
    const headers = feedHeaders(conn, url.pathname);
    const res = await guardedFetch("marketplace.reference-feed", url, { headers, signal: AbortSignal.timeout(30_000) }, fetchImpl);
    if (!res.ok) throw new Error(`feed HTTP ${res.status}`);
    const page = (await res.json()) as ReferenceFeedPage;
    const problems = validateReferenceFeedPage(page);
    if (problems.length) throw new Error(`feed page rejected: ${problems[0]}`);
    if (!verifyReferenceFeedPage(conn.secret, page)) throw new Error("feed page signature invalid");
    if (page.kind !== KIND || page.since !== since) throw new Error("feed page does not answer the request");
    first ??= page;
    items.push(...page.items);
    if (items.length > MAX_ITEMS) throw new Error("feed is larger than this product accepts");
    if (!page.nextAfter) return { catalogue: first.catalogue, snapshotSeq: first.snapshotSeq, items };
    after = page.nextAfter;
  }
  throw new Error("feed has too many pages");
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
export function toRow(i: ReferenceFeedItem) {
  const x = i.payload as unknown as Record<string, unknown>;
  return {
    itemKey: i.itemKey, version: i.version, status: i.status, loincNum: i.code, nameEn: i.nameEn, nameAr: i.nameAr, shortName: str(x.shortName), component: str(x.component), property: str(x.property), timeAspect: str(x.timeAspect),
    system: str(x.system), scale: str(x.scale), method: str(x.method), loincClass: str(x.class), exampleUcumUnits: str(x.exampleUcumUnits), loincStatus: str(x.loincStatus), externalCopyrightNotice: str(x.externalCopyrightNotice), loincVersion: str(x.loincVersion) ?? i.source.sourceVersion,
    sortKey: normaliseSearchText(i.nameEn).slice(0, 120) || i.itemKey, searchText: normaliseSearchText([i.code, i.nameEn, i.nameAr, x.shortName, x.component, x.componentAr, x.system, x.systemAr].filter(Boolean).join(" ")),
    payload: JSON.stringify(i.payload), snapshotSeq: i.snapshotSeq, sourceName: i.source.name, sourceAsOf: i.source.asOf, licenceCode: i.source.licenceCode,
  };
}

@Injectable()
export class ReferenceSyncService {
  private readonly log = new Logger("reference-sync");
  private running = false;
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  configured() { return feedConn() !== null; }

  state() { return this.prisma.referenceCatalogueState.findUnique({ where: { kind: KIND } }); }

  /**
   * Pulls the signed snapshot since the sequence this product holds and applies it in ONE transaction. Any failure (network, bad signature, bad page, database) leaves the previous version in place
   * and records the failure; nothing partial is ever visible. `manual` calls are spaced by a minute (the same list serves every pharmacy).
   */
  async syncOnce(trigger: "schedule" | "manual", fetchImpl: typeof fetch = fetch): Promise<SyncResult> {
    const conn = feedConn();
    const st = await this.state();
    const seq = st?.snapshotSeq ?? 0;
    if (!conn) return { status: "not-configured", snapshotSeq: seq, fetched: 0 };
    if (this.running) return { status: "throttled", snapshotSeq: seq, fetched: 0 };
    if (trigger === "manual" && st?.lastAttemptAt && Date.now() - st.lastAttemptAt.getTime() < MIN_MANUAL_GAP_MS) return { status: "throttled", snapshotSeq: seq, fetched: 0 };
    this.running = true;
    try {
      await this.prisma.referenceCatalogueState.upsert({ where: { kind: KIND }, create: { kind: KIND, name: "Laboratory tests (LOINC)", attributionText: "", lastAttemptAt: new Date() }, update: { lastAttemptAt: new Date() } });
      let snap = await fetchSnapshot(conn, seq, fetchImpl);
      if (snap.snapshotSeq < seq) snap = await fetchSnapshot(conn, 0, fetchImpl); // the platform holds an older sequence than we do (restored database): take the full list again
      const rows = snap.items.map(toRow);
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL kiorly.reference_sync = 'on'`);
        for (let i = 0; i < rows.length; i += 300) {
          const chunk = rows.slice(i, i + 300); const params: unknown[] = [];
          const values = chunk.map((r, ix) => {
            const o = ix * 25;
            params.push(r.itemKey, r.version, r.status, r.loincNum, r.nameEn, r.nameAr, r.shortName, r.component, r.property, r.timeAspect, r.system, r.scale, r.method, r.loincClass, r.exampleUcumUnits, r.loincStatus, r.externalCopyrightNotice, r.loincVersion, r.sortKey, r.searchText, r.payload, r.snapshotSeq, r.sourceName, r.sourceAsOf, r.licenceCode);
            return `(${Array.from({ length: 25 }, (_x, k) => (k === 20 ? `$${o + k + 1}::jsonb` : k === 23 ? `$${o + k + 1}::date` : `$${o + k + 1}`)).join(",")})`;
          });
          await tx.$executeRawUnsafe(`INSERT INTO "ReferenceLabTest" ("itemKey", version, status, "loincNum", "nameEn", "nameAr", "shortName", component, property, "timeAspect", system, scale, method, "loincClass", "exampleUcumUnits", "loincStatus", "externalCopyrightNotice", "loincVersion", "sortKey", "searchText", payload, "snapshotSeq", "sourceName", "sourceAsOf", "licenceCode")
            VALUES ${values.join(",")} ON CONFLICT ("itemKey") DO UPDATE SET version = EXCLUDED.version, status = EXCLUDED.status, "loincNum" = EXCLUDED."loincNum", "nameEn" = EXCLUDED."nameEn", "nameAr" = EXCLUDED."nameAr", "shortName" = EXCLUDED."shortName", component = EXCLUDED.component, property = EXCLUDED.property, "timeAspect" = EXCLUDED."timeAspect", system = EXCLUDED.system, scale = EXCLUDED.scale, method = EXCLUDED.method, "loincClass" = EXCLUDED."loincClass", "exampleUcumUnits" = EXCLUDED."exampleUcumUnits", "loincStatus" = EXCLUDED."loincStatus", "externalCopyrightNotice" = EXCLUDED."externalCopyrightNotice", "loincVersion" = EXCLUDED."loincVersion", "sortKey" = EXCLUDED."sortKey", "searchText" = EXCLUDED."searchText", payload = EXCLUDED.payload, "snapshotSeq" = EXCLUDED."snapshotSeq", "sourceName" = EXCLUDED."sourceName", "sourceAsOf" = EXCLUDED."sourceAsOf", "licenceCode" = EXCLUDED."licenceCode", "syncedAt" = now()
            WHERE EXCLUDED.version >= "ReferenceLabTest".version`, ...params);
        }
        const [n] = await tx.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM "ReferenceLabTest" WHERE status = 'ACTIVE'`);
        const c = snap.catalogue;
        const data = { name: c.name, nameAr: c.nameAr ?? null, licenceCode: c.licenceCode ?? null, attributionText: c.attributionText, exportAllowed: c.exportAllowed, snapshotSeq: snap.snapshotSeq, asOf: c.asOf ? new Date(c.asOf) : null, sourceName: c.sourceName ?? null, sourceVersion: c.sourceVersion ?? null, itemCount: Number(n!.n), lastSyncAt: new Date(), lastStatus: "OK", lastError: null };
        await tx.referenceCatalogueState.upsert({ where: { kind: KIND }, create: { kind: KIND, ...data }, update: data });
      }, { timeout: 120_000, maxWait: 20_000 });
      return { status: rows.length ? "updated" : "unchanged", snapshotSeq: snap.snapshotSeq, fetched: rows.length };
    } catch (e) {
      const msg = String((e as Error).message ?? e).slice(0, 300);
      this.log.warn(`reference list sync failed (previous version kept): ${msg}`);
      await this.prisma.referenceCatalogueState.upsert({ where: { kind: KIND }, create: { kind: KIND, name: "Laboratory tests (LOINC)", attributionText: "", lastStatus: "FAILED", lastError: msg, lastAttemptAt: new Date() }, update: { lastStatus: "FAILED", lastError: msg, lastAttemptAt: new Date() } }).catch(() => undefined);
      return { status: "failed", snapshotSeq: seq, fetched: 0, error: msg };
    } finally { this.running = false; }
  }
}
