import { REFERENCE_FEED_CONTRACT } from "../../api/src/common/contract-wire";
import { CONTROL_PLANE_PRODUCT_KEY_HEADER } from "@kiorly/contracts";
const PK = CONTROL_PLANE_PRODUCT_KEY_HEADER.toLowerCase();
import { createServer, type Server } from "node:http";
import { signReferenceFeedPage, verifyControlPlaneRequest, verifyKiorlyRequest, type ReferenceCatalogueKind, type ReferenceFeedItem, type ReferenceFeedPage } from "@kiorly/contracts";

/** Stand-in for the Kiorly platform feed (the real one is covered by the platform's own integration tests). It checks the product-key signature like the platform and serves signed pages. TEST data only. */
export class FakeFeed {
  items: ReferenceFeedItem[] = []; seq = 0; down = false; tamper = false; wrongSecret = false; requests: string[] = [];
  readonly key = "ff_test_key"; readonly secret = "ff_test_secret_0123456789abcdef"; readonly clientKey = "rf-client-key-01"; readonly clientSecret = "reference-feed-secret-0123456789abcdef"; signWith: "product-key" | "client" = "product-key";
  server!: Server; url = "";
  constructor(private readonly kind: ReferenceCatalogueKind, private readonly port = 0) {}
  async start() {
    this.server = createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://x"); this.requests.push(u.pathname + u.search);
      const h = req.headers as Record<string, string>;
      const ok = h[PK]
        ? verifyControlPlaneRequest({ headers: h, method: req.method ?? "GET", path: u.pathname, body: "", secret: this.secret }).ok && h[PK] === this.key
        : h["x-kiorly-client-key"] === this.clientKey && verifyKiorlyRequest({ headers: h, method: req.method ?? "GET", path: u.pathname, body: "", secret: this.clientSecret }).ok && !h["x-kiorly-client-secret"];
      if (!ok) { res.statusCode = 401; res.end(JSON.stringify({ code: "HMAC" })); return; }
      if (this.down) { res.statusCode = 503; res.end("{}"); return; }
      const since = Number(u.searchParams.get("since") ?? 0), after = u.searchParams.get("after") ?? "", limit = Number(u.searchParams.get("limit") ?? 2000);
      const all = this.items.filter((i) => i.snapshotSeq > since && i.itemKey > after).sort((a, b) => (a.itemKey < b.itemKey ? -1 : 1));
      const page = all.slice(0, limit);
      const body = {
        contract: REFERENCE_FEED_CONTRACT, kind: this.kind, since, snapshotSeq: this.seq, items: page, nextAfter: all.length > limit ? page[page.length - 1]!.itemKey : null, generatedAt: new Date().toISOString(),
        catalogue: { kind: this.kind, name: this.kind === "DRUG_EG" ? "Registered medicines (TEST)" : "Laboratory tests (TEST)", nameAr: null, licenceCode: "TEST_FIXTURE" as const, attributionText: this.kind === "LAB_LOINC" ? "This material contains content from LOINC (http://loinc.org). TEST COPY" : "Source: TEST fixture, not the national list", exportAllowed: false, snapshotSeq: this.seq, asOf: "2026-11-01", sourceName: "TEST feed", sourceVersion: this.kind === "LAB_LOINC" ? "TEST 0.0" : null, itemCount: this.items.filter((i) => i.status === "ACTIVE").length },
      };
      const signed = signReferenceFeedPage(this.wrongSecret ? "another-secret-another-secret-1" : h[PK] ? this.secret : this.clientSecret, body);
      if (this.tamper) signed.items = signed.items.map((i) => ({ ...i, nameEn: `${i.nameEn} TAMPERED` }));
      res.setHeader("content-type", "application/json"); res.end(JSON.stringify(signed));
    });
    await new Promise<void>((r) => this.server.listen(this.port, "127.0.0.1", r));
    this.url = `http://127.0.0.1:${(this.server.address() as { port: number }).port}/api/v1/reference/v1`;
    return this;
  }
  env() { process.env.KIORLY_REFERENCE_FEED_URL = this.url; process.env.KIORLY_PRODUCT_KEY = this.key; process.env.KIORLY_PRODUCT_SECRET = this.secret; }
  /** Switches the product to its DEDICATED reference feed credential (no product key). */
  envClient() { process.env.KIORLY_REFERENCE_FEED_URL = this.url; delete process.env.KIORLY_PRODUCT_KEY; delete process.env.KIORLY_PRODUCT_SECRET; delete process.env.KIORLY_PLANS_ADMIN_CLIENT_KEY; delete process.env.KIORLY_PLANS_ADMIN_CLIENT_SECRET; process.env.KIORLY_REFERENCE_FEED_CLIENT_KEY = this.clientKey; process.env.KIORLY_REFERENCE_FEED_CLIENT_SECRET = this.clientSecret; }
  async stop() { await new Promise((r) => this.server.close(r)); }
  /** Publishes a new snapshot: the given items are the ones that changed in it. */
  publish(items: Array<Partial<ReferenceFeedItem> & { itemKey: string }>) {
    this.seq += 1;
    for (const x of items) {
      const prev = this.items.find((i) => i.itemKey === x.itemKey);
      const item = { ...(prev ?? this.blank(x.itemKey)), ...x, version: (prev?.version ?? 0) + 1, snapshotSeq: this.seq } as ReferenceFeedItem;
      this.items = [...this.items.filter((i) => i.itemKey !== x.itemKey), item];
    }
  }
  private blank(itemKey: string): ReferenceFeedItem {
    return { itemKey, version: 0, status: "ACTIVE", code: itemKey, nameEn: `TEST ${itemKey}`, nameAr: null, snapshotSeq: 0, effectiveFrom: "2026-11-01T00:00:00.000Z", source: { name: "TEST feed", asOf: "2026-11-01", licenceCode: "TEST_FIXTURE", sourceVersion: null }, payload: {} as never };
  }
}
export type { ReferenceFeedPage };
