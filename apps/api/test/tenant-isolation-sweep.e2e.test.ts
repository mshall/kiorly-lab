import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { tenantSweep as ts } from "@kiorly/engines/testkit";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder, releaseOrder } from "./helpers/app";
import { post } from "./helpers/hmac";

/**
 * E03 tenant isolation sweep (Phase 0, P0 engine).
 *
 * Two organisations. Organisation A is loaded with real data (released order, report, invoice, payment, integration order, QC, catalogue).
 * Then EVERY route the application registers is exercised as organisation B (and, for the machine API, with B's HMAC client), using A's real
 * identifiers in every path parameter, and the suite fails if:
 *   - any 2xx response (read, list, export, print, FHIR, integration, mobile) contains an A identifier or A's personal data markers,
 *   - any binary 2xx response is served for an A identifier,
 *   - any A row (every table that carries an orgId) changed after B's whole sweep (writes cannot cross tenants),
 *   - an unauthenticated request reaches a route that is not on the pinned public-route list (a new public route forces a review).
 * Route discovery is dynamic, so a route added tomorrow is covered without editing this file. The generic sweep (route expansion, leak detector, cross-tenant,
 * low-privilege and widening sweeps, coverage guard, detector sensitivity) is @kiorly/engines/testkit tenantSweep; this file supplies the Lab fixtures,
 * the pinned public-route list, the HMAC machine API probes and the positive controls.
 */

interface RouteDef { method: string; path: string }

const SKIP_ROUTES = new Set<string>([
  // credential and session endpoints act on the caller's own session, not on tenant data; covered by auth tests
  "POST /api/v1/auth/oidc/backchannel-logout",
]);

/** Public (no bearer) routes pinned on 1 Dec 2026. A new public route must be reviewed and added here on purpose. */
const PUBLIC_PINNED = new Set<string>([
  // auth entry points
  "GET /api/v1/auth/config", "POST /api/v1/auth/login", "POST /api/v1/auth/oidc/exchange", "POST /api/v1/auth/handoff/exchange", "POST /api/v1/auth/handoff/login",
  "POST /api/v1/auth/password/forgot", "POST /api/v1/auth/password/reset", "POST /api/v1/onboarding/tenants",
  // development-only (AUTH_MODE=dev and not production; refused otherwise, asserted below)
  "GET /api/v1/auth/dev/orgs", "POST /api/v1/auth/dev-login",
  // health
  "GET /api/v1/health/live", "GET /api/v1/health/ready", "GET /api/v1/health/providers",
  // patient and public links: capability tokens, payloads checked by the "no A personal data" test
  "GET /api/v1/public/links/q/:code", "GET /api/v1/public/portal/:token/orders", "GET /api/v1/public/portal/:token/orders/:orderId/report.pdf",
  "GET /api/v1/public/reports/:token", "GET /api/v1/public/reports/:token/download", "POST /api/v1/public/reports/:token/otp", "POST /api/v1/public/reports/:token/verify",
  // supplier order link (contracts 1.45.0): the signed token is the only credential
  "GET /api/v1/public/supplier-orders/:token", "POST /api/v1/public/supplier-orders/:token/responses",
  "GET /api/v1/public/portal/:slug", "GET /api/v1/public/storefront/:slug", "GET /api/v1/public/storefront/:slug/bookings/:ref", "POST /api/v1/public/storefront/:slug/bookings",
  "GET /api/v1/public/track/:ref", "GET /api/v1/public/verify/:reportId", "GET /api/v1/public/verify/ref/:ref", "POST /api/v1/public/verify/ref/:ref/document",
  // machine endpoints that authenticate in the handler (gateway enrolment token, analyzer key, provider webhook signature, price feed)
  "POST /api/v1/analyzers/gateway/enrol", "POST /api/v1/analyzers/gateway/ingest", "POST /api/v1/analyzers/ingest",
  "GET /api/v1/webhooks/providers/:kind", "POST /api/v1/webhooks/providers/:kind",
  // Kiorly Pay product callbacks (WS5): signed with the Lab's callback secret, verified in the handler; the merchant reference must match the link's organisation
  "POST /api/v1/integration/v1/kiorly-pay/events", "GET /api/v1/integration/v1/plans", "POST /api/v1/integration/v1/plans/prices",
  // FIN-01 / FINAL-017 billing projection: plans-admin HMAC verified in the handler (no bearer)
  "GET /api/v1/marketplace/v1/billing-subscriptions",
  "GET /api/v1/marketplace/v1/adoption-signals",
]);

function listRoutes(t: TestApp): RouteDef[] {
  const inst: any = t.app.getHttpAdapter().getInstance();
  const out: RouteDef[] = [];
  for (const l of (inst.router ?? inst._router).stack) {
    if (!l.route) continue;
    for (const m of Object.keys(l.route.methods)) out.push({ method: m.toUpperCase(), path: l.route.path });
  }
  return out;
}

const PREFIX = "/api/v1";
const stripPrefix = (p: string) => (p.startsWith(PREFIX) ? p.slice(PREFIX.length) : p);

describe("E03 tenant isolation sweep: every route, two organisations", () => {
  let t: TestApp;
  let a: Lab;
  let b: Lab;
  let routes: RouteDef[];
  let idsByTable: Map<string, string[]>;
  let aIds: Set<string>;
  let markers: string[];
  let aClients: { kx: { key: string; secret: string }; clinic: { key: string; secret: string } };
  let bClients: { kx: { key: string; secret: string }; clinic: { key: string; secret: string } };
  let aSourceRef: string;
  let aReportId: string;
  let cfg: ts.SweepConfig;
  const binaryServed: string[] = [];

  const PATIENT_A = { fullName: "Zqleakmark Alpha", dateOfBirth: "1971-02-03", sex: "F", phone: "+201099900111" };

  async function orgTables(): Promise<string[]> {
    const rows: any[] = await t.prisma.$queryRawUnsafe(`select table_name from information_schema.columns where table_schema='public' and column_name='orgId' order by 1`);
    return rows.map((r) => r.table_name as string);
  }

  async function snapshotA(): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const tbl of await orgTables()) {
      const rows: any[] = await t.prisma.$queryRawUnsafe(`select coalesce(string_agg(x::text, '|' order by x::text), '') as s from "${tbl}" x where x."orgId" = $1`, a.orgId);
      out[tbl] = createHash("sha256").update(rows[0].s).digest("hex");
    }
    return out;
  }

  before(async () => {
    t = await bootApp();
    a = await makeLab(t);
    b = await makeLab(t);
    // organisation A gets real, personal data of many kinds
    const f = await makeOrder(t, a, ["CBC", "GLU"], { patient: PATIENT_A });
    const rel = await releaseOrder(t, a, f);
    aReportId = rel.reportId;
    const inv = await call(t, "POST", `/orders/${f.orderId}/invoice`, { token: a.tokens.RECEPTION });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    const pay = await call(t, "POST", `/invoices/${inv.body.id}/payments`, { token: a.tokens.FINANCE, headers: { "idempotency-key": "iso-a-1" }, body: { method: "CASH", amount: 10 } });
    assert.equal(pay.status, 201, JSON.stringify(pay.body));
    await makeOrder(t, a, ["TSH"], { patient: { ...PATIENT_A, fullName: "Zqleakmark Beta", phone: "+201099900222" } });
    await makeOrder(t, b, ["GLU"], { patient: { fullName: "Bnormal Bravo", dateOfBirth: "1980-01-01", sex: "M", phone: "+201088800111" } });
    const mk = async (lab: Lab) => ({
      kx: (await call(t, "POST", "/integration-clients", { token: lab.tokens.OWNER, body: { source: "KIORLY_BOOKING" } })).body,
      clinic: (await call(t, "POST", "/integration-clients", { token: lab.tokens.OWNER, body: { source: "KIORLY_CLINIC" } })).body,
    });
    aClients = await mk(a);
    bClients = await mk(b);
    aSourceRef = "iso_ref_a_1";
    const booked = await post(t, aClients.kx, "/integration/v1/orders", { sourceRef: aSourceRef, patient: { fullName: "Zqleakmark Gamma", phone: "+201099900333", dateOfBirth: "1990-01-01", externalId: "sub_iso_a", sex: "M" }, testCodes: ["CBC"], consentChannels: ["KIORLY_VAULT"] });
    assert.equal(booked.status, 200, JSON.stringify(booked.body));
    // the sweep's id pool: every row id of organisation A
    idsByTable = new Map();
    aIds = new Set();
    for (const tbl of await orgTables()) {
      const rows = (await t.prisma.$queryRawUnsafe(`select id::text as id from "${tbl}" where "orgId" = $1 order by 1 limit 60`, a.orgId).catch(() => [])) as any[];
      const ids = rows.map((r) => r.id as string).filter((x) => x && x.length >= 20);
      if (ids.length) idsByTable.set(tbl, ids);
      ids.forEach((i) => aIds.add(i));
    }
    markers = [a.orgId, a.slug, "Zqleakmark", "+201099900", "1099900111"];
    routes = listRoutes(t);
    const inventory = ts.buildInventory(idsByTable, [a.orgId, ...a.analytes ? Object.values(a.analytes) : []], [a.labId]);
    const doc = SwaggerModule.createDocument(t.app, new DocumentBuilder().build());
    cfg = { routes: ts.routesFromOpenApi(doc as never), inventory, skip: /^\/api\/v1\/(auth|integration\/v1)\b|\/docs/, leaks: ts.makeLeakDetector(markers, inventory) };
  });
  after(async () => t.close());

  const candidatesFor = (r: RouteDef): string[] => {
    const segs = stripPrefix(r.path).split("/").filter((s) => s && !s.startsWith(":")).join(" ").toLowerCase().replace(/[^a-z]/g, "");
    const picked: string[] = [];
    const core = ["Order", "Patient", "Specimen", "Invoice", "Report", "OrderItem", "Payment", "StaffUser"];
    for (const [tbl, ids] of idsByTable) {
      const name = tbl.toLowerCase();
      const hit = segs.includes(name) || segs.includes(name.replace(/s$/, "")) || (name.endsWith("y") && segs.includes(name.slice(0, -1))) || core.some((c) => c === tbl);
      if (hit) picked.push(...ids.slice(0, tbl === "Order" || tbl === "Patient" || tbl === "Invoice" ? 4 : 3));
    }
    return [...new Set(picked)].slice(0, 24);
  };

  const fill = (path: string, id: string): string =>
    stripPrefix(path).replace(/:([A-Za-z]+)(?:\([^)]*\))?(\.[a-z]+)?/g, (_m, name: string, ext?: string) => {
      const v = name === "type" || name === "kind" ? "Patient" : id;
      return v + (ext ?? "");
    });

  const isText = (h: Headers) => /json|text|xml|csv/i.test(h.get("content-type") ?? "");

  function leaks(status: number, bodyText: string, headers: Headers, rawLen: number, requestedId?: string): string | null {
    if (status < 200 || status >= 300) return markers.some((m) => bodyText.includes(m)) ? `error body contains A marker` : null;
    if (!isText(headers)) return rawLen > 0 && requestedId ? "binary response served for an A identifier" : null;
    for (const m of markers) if (bodyText.includes(m)) return `2xx body contains A marker "${m}"`;
    for (const id of aIds) if (id !== requestedId && bodyText.includes(id)) return `2xx body contains A id ${id}`;
    if (requestedId && bodyText.includes(requestedId)) return `2xx body echoes the A id ${requestedId}`;
    return null;
  }


  /** A kit Caller bound to one actor's bearer token; binary 2xx answers for an A identifier are recorded (the kit's leak detector reads bodies only). */
  const as = (token: string): ts.Caller => async (method, url, opts) => {
    const res = await call(t, method.toUpperCase(), url.replace(/^\/api\/v1/, ""), { token, headers: opts?.headers, body: method === "get" || method === "delete" ? undefined : (opts?.body ?? {}) });
    if (res.status >= 200 && res.status < 300 && !isText(res.headers) && res.raw.length > 0 && [...aIds].some((i) => url.includes(i))) binaryServed.push(`${method.toUpperCase()} ${url}`);
    return { status: res.status, body: isText(res.headers) ? (res.headers.get("content-type")?.includes("json") ? res.body : res.raw.toString("utf8")) : "" };
  };
  const anonymous: ts.Caller = async (method, url) => { const res = await call(t, method.toUpperCase(), url.replace(/^\/api\/v1/, ""), { body: method === "get" || method === "delete" ? undefined : {} }); return { status: res.status, body: res.status < 300 && isText(res.headers) ? res.raw.toString("utf8") : "" }; };

  it("discovers the full route table", () => {
    assert.ok(routes.length > 500, `routes found: ${routes.length}`);
    assert.ok(idsByTable.get("LabOrder")?.length, "A has orders");
    assert.ok(idsByTable.size > 10, `A id pool spans ${idsByTable.size} tables`);
  });

  it("unauthenticated: only the pinned public routes answer without a bearer token", async () => {
    const publicSeen: string[] = [];
    for (const r of routes) {
      const key = `${r.method} ${r.path}`;
      if (SKIP_ROUTES.has(key)) continue;
      const p = fill(r.path, "x-nonexistent");
      const res = await call(t, r.method, p, { body: ["POST", "PUT", "PATCH"].includes(r.method) ? {} : undefined });
      if (res.status !== 401) publicSeen.push(key);
    }
    if (process.env.PRINT_PUBLIC) console.log("PUBLIC_ROUTES\n" + publicSeen.sort().join("\n"));
    // the pinned set is the reviewed list of routes allowed to answer without a bearer token
    assert.deepEqual(publicSeen.sort(), [...PUBLIC_PINNED].sort(), "public route set changed: review it, then update PUBLIC_PINNED");
  });

  it("unauthenticated requests carrying A identifiers never return A personal data", async () => {
    const bad: string[] = [];
    for (const r of routes) {
      if (SKIP_ROUTES.has(`${r.method} ${r.path}`) || !/:/.test(r.path)) continue;
      for (const id of [...(idsByTable.get("LabOrder") ?? []).slice(0, 2), ...(idsByTable.get("Report") ?? []).slice(0, 2)]) {
        const res = await call(t, r.method, fill(r.path, id), { body: ["POST", "PUT", "PATCH"].includes(r.method) ? {} : undefined });
        if (res.status === 401) break;
        const why = leaks(res.status, isText(res.headers) ? res.raw.toString("utf8") : "", res.headers, res.raw.length);
        const phi = /Zqleakmark|\+201099900|1971-02-03/.test(isText(res.headers) ? res.raw.toString("utf8") : "");
        if (why || phi) bad.push(`${r.method} ${r.path} (${id}): ${why ?? "PHI"}`);
      }
    }
    assert.deepEqual(bad, []);
  });

  it("development-only auth routes are refused outside AUTH_MODE=dev and in production", async () => {
    const prev = process.env.AUTH_MODE;
    process.env.AUTH_MODE = "oidc";
    try {
      assert.equal((await call(t, "GET", "/auth/dev/orgs")).status, 403);
      assert.equal((await call(t, "POST", "/auth/dev-login", { body: { orgSlug: a.slug, email: `owner@${a.slug}.test` } })).status, 403);
    } finally { if (prev === undefined) delete process.env.AUTH_MODE; else process.env.AUTH_MODE = prev; }
  });

  it("coverage: the sweep reaches every route class and the detector sees A's own data (a green sweep is not vacuous)", async () => {
    console.log("E03 sweep classes", JSON.stringify(ts.assertCoverage(cfg, { routes: 400, exportOrPrint: 5, byId: 100, list: 40, tables: 10, ids: 40 })));
    const seen = await ts.detectorSeesOwnData(cfg, as(a.tokens.OWNER));
    assert.ok(seen >= 5, `the detector found A's own data on only ${seen} routes`);
  });

  it("organisation B (owner, every permission) sweeps every route with A's identifiers: no A data, no 500, no binary served", async () => {
    await ts.assertUnchanged(snapshotA, async () => {
      const r = await ts.crossTenantSweep(cfg, as(b.tokens.OWNER));
      console.log(`E03 sweep issued ${r.calls} cross-tenant requests`);
      assert.ok(r.calls > 1000, `requests issued: ${r.calls}`);
      assert.deepEqual(r.failures, [], r.failures.join("\n"));
      assert.deepEqual(binaryServed, [], "binary responses served for an A identifier");
    }, "a row of organisation A changed during B's sweep (writes crossed tenants)");
  });

  it("lower-privilege roles of B are equally blind to A, and tenant ids in query or header never switch tenant", async () => {
    const who = (["RECEPTION", "TECHNOLOGIST", "FINANCE", "AUTHORIZED_SIGNATORY"] as const).map((r) => ({ name: r, call: as(b.tokens[r]) }));
    const low = await ts.lowPrivilegeSweep(cfg, who);
    assert.deepEqual(low, [], low.join("\n"));
    const wide = await ts.wideningSweep(cfg, as(b.tokens.OWNER), `orgId=${a.orgId}&tenantId=${a.orgId}&labId=${a.labId}`, { "x-org-id": a.orgId, "x-tenant-id": a.orgId });
    assert.deepEqual(wide, [], wide.join("\n"));
  });

  it("machine API: B's HMAC clients cannot read or cancel A's orders, custody or report PDFs", async () => {
    const bad: string[] = [];
    const ids = [aSourceRef, aReportId, ...(idsByTable.get("LabOrder") ?? []).slice(0, 3), ...(idsByTable.get("Report") ?? []).slice(0, 3)];
    for (const client of [bClients.kx, bClients.clinic]) {
      for (const r of routes.filter((x) => stripPrefix(x.path).startsWith("/integration/v1"))) {
        const cands = /:/.test(r.path) ? ids : [""];
        for (const id of cands) {
          const path = /:/.test(r.path) ? fill(r.path, id) : stripPrefix(r.path);
          const write = r.method !== "GET";
          const res = await post(t, client, path, write ? {} : undefined, { method: r.method });
          const text = isText(res.headers) ? res.raw.toString("utf8") : "";
          const why = leaks(res.status, text, res.headers, res.raw.length, /:/.test(r.path) ? id : undefined);
          if (why) bad.push(`${r.method} ${path} (${client.key.slice(0, 6)}) -> ${res.status}: ${why}`);
        }
      }
    }
    assert.deepEqual(bad, []);
    // positive control: A's own client does see its own order, so the checks above are not vacuous
    const own = await post(t, aClients.kx, `/integration/v1/orders/${aSourceRef}`, undefined, { method: "GET" });
    assert.equal(own.status, 200, JSON.stringify(own.body));
    const cross = await post(t, bClients.kx, `/integration/v1/orders/${aSourceRef}`, undefined, { method: "GET" });
    assert.equal(cross.status, 404);
    assert.equal((await post(t, bClients.kx, `/integration/v1/orders/${aSourceRef}/cancel`, {}, { method: "POST" })).status, 404);
    assert.equal(await t.prisma.labOrder.count({ where: { orgId: a.orgId, sourceRef: aSourceRef, status: "CANCELLED" } }), 0);
  });

  it("list, export, print, FHIR and mobile classes: positive controls (A sees its own data, B sees none of it)", async () => {
    const listChecks: [string, "json" | "text"][] = [
      ["/orders", "json"], ["/patients?q=Zqleak", "json"], ["/invoices", "json"], ["/audit-logs", "json"], ["/reports", "json"],
      ["/exports/orders.csv", "text"], ["/exports/invoices.csv", "text"], ["/mobile/search?q=Zqleak", "json"], ["/fhir/Patient", "json"], ["/fhir/DiagnosticReport", "json"], ["/fhir/Observation", "json"],
    ];
    for (const [path] of listChecks) {
      const rb = await call(t, "GET", path, { token: b.tokens.OWNER });
      const text = rb.raw.toString("utf8");
      assert.ok(!markers.some((m) => text.includes(m)), `B must not see A's data on ${path} (status ${rb.status})`);
    }
    const ownOrders = await call(t, "GET", "/orders", { token: a.tokens.OWNER });
    assert.equal(ownOrders.status, 200);
    assert.ok(ownOrders.raw.toString("utf8").includes(a.orgId), "positive control: A sees its own orders");
    // FHIR export is flag-gated; with the export enabled for A only, B still gets nothing of A
    await call(t, "PUT", "/fhir-export/settings", { token: a.tokens.OWNER, body: { enabled: true } });
    await call(t, "PUT", "/fhir-export/settings", { token: b.tokens.OWNER, body: { enabled: true } });
    for (const type of ["Patient", "Observation", "DiagnosticReport", "ServiceRequest"]) {
      const rb = await call(t, "GET", `/fhir/${type}`, { token: b.tokens.OWNER });
      assert.ok(!markers.some((m) => rb.raw.toString("utf8").includes(m)), `B FHIR ${type}`);
      const ra = await call(t, "GET", `/fhir/${type}`, { token: a.tokens.OWNER });
      if (type === "Patient") assert.ok(ra.raw.toString("utf8").includes("Zqleakmark"), "positive control: A's own FHIR export shows A's patient");
      for (const id of idsByTable.get("Patient") ?? []) {
        const rr = await call(t, "GET", `/fhir/${type}/${id}`, { token: b.tokens.OWNER });
        assert.ok(rr.status >= 400 || !rr.raw.toString("utf8").includes(id), `B FHIR ${type}/${id}`);
      }
    }
    // print: label and report PDFs of A are not served to B
    const sp = (idsByTable.get("Specimen") ?? [])[0];
    assert.equal((await call(t, "GET", `/specimens/${sp}/label`, { token: b.tokens.OWNER })).status, 404);
    assert.ok([403, 404].includes((await call(t, "GET", `/reports/${aReportId}/pdf`, { token: b.tokens.OWNER })).status));
    assert.ok(![200, 201].includes((await call(t, "GET", `/reports/${aReportId}`, { token: b.tokens.OWNER })).status));
  });
});
