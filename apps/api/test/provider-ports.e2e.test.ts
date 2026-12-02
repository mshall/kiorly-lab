import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { providers } from "@kiorex/engines";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";
import { ProviderPortsService } from "../src/provider-ports/provider-ports.service";
import { parseAstm as labParseAstm, parseHl7Oru as labParseHl7 } from "../src/modules/analyzers/parsers";

/**
 * Provider ports (@kiorex/engines 0.5.0) wired into Lab behind OFF-by-default switches, FIXTURE_TESTED only. Nothing here reaches a real provider.
 * Every test that turns a switch on turns it off again; the OFF tests prove the old paths are unchanged.
 */
const fx = (n: string) => readFileSync(resolve(__dirname, "fixtures/analyzer", n), "latin1");
const EICAR = providers.malware.EICAR;
const SW = ["LAB_PROVIDER_BANK_FEED", "LAB_PROVIDER_ANALYSER", "LAB_PROVIDER_MALWARE_SCAN", "LAB_PROVIDER_PUSH"];

describe("provider ports in Lab (E32, E45, E47, E38)", () => {
  let t: TestApp; let lab: Lab; let other: Lab;
  const T = () => lab.tokens;
  const svc = () => t.app.get(ProviderPortsService);
  before(async () => { t = await bootApp(); lab = await makeLab(t); other = await makeLab(t); });
  after(async () => { await t.close(); });
  afterEach(async () => { for (const s of SW) delete process.env[s]; svc().reset(); await t.prisma.providerSetting.deleteMany({ where: { orgId: { in: [lab.orgId, other.orgId] } } }); });

  const licence = (name: string, content: string, token = T().OWNER) => call(t, "POST", "/kiorex-connect/licence", { token, body: { name, contentBase64: Buffer.from(content).toString("base64") } });
  const pull = (body: object, token = T().FINANCE) => call(t, "POST", "/reconciliation/feed/pull", { token, body });

  it("all switches OFF by default: status says so, the new routes answer FEATURE_DISABLED, and the old upload path is untouched (even an EICAR file is stored)", async () => {
    const st = (await call(t, "GET", "/ops/providers", { token: T().OWNER })).body;
    assert.equal(st.length, 4); assert.ok(st.every((s: any) => s.mode === "off" && s.fidelity === "FIXTURE_TESTED" && s.realProviderVerified === false));
    assert.equal((await call(t, "GET", "/ops/providers", { token: T().RECEPTION })).status, 403);
    assert.equal((await pull({ accountRef: "ACC-1", from: "2026-12-01", to: "2026-12-02" })).body.code, "FEATURE_DISABLED");
    assert.equal((await call(t, "POST", "/analyzers/port/parse", { token: T().TECHNOLOGIST, body: { raw: fx("hl7-oru.txt"), protocol: "hl7" } })).body.code, "FEATURE_DISABLED");
    const up = await licence("licence.pdf", EICAR);
    assert.equal(up.status, 200, JSON.stringify(up.body));
    assert.equal(await t.prisma.auditLog.count({ where: { orgId: lab.orgId, entityType: "ProviderCall" } }), 0, "no provider call was made or audited");
  });

  it("an unsupported switch value (a typo) fails closed with NOT_CONFIGURED, never silently simulates", async () => {
    process.env.LAB_PROVIDER_MALWARE_SCAN = "yes";
    const r = await licence("licence.pdf", "hello");
    assert.equal(r.status, 503); assert.equal(r.body.code, "NOT_CONFIGURED");
  });

  it("E47 malware scan (simulated): clean file stored with a SIMULATED audit row; EICAR refused 422 and not stored; the verdict is fail-closed", async () => {
    process.env.LAB_PROVIDER_MALWARE_SCAN = "simulated";
    assert.equal((await licence("licence.pdf", "just a pdf")).status, 200);
    const bad = await licence("licence.pdf", EICAR);
    assert.equal(bad.status, 422); assert.equal(bad.body.code, "UPLOAD_REJECTED"); assert.equal(bad.body.verdict, "INFECTED");
    const unk = await licence("scan#unknown.pdf", "x");
    assert.equal(unk.status, 422); assert.equal(unk.body.verdict, "UNKNOWN", "UNKNOWN is quarantined too");
    const rows = await t.prisma.auditLog.findMany({ where: { orgId: lab.orgId, entityType: "ProviderCall", action: "provider.outbound" } });
    assert.ok(rows.length >= 3 && rows.every((r) => (r.meta as any).provenance === "SIMULATED"));
    assert.ok(!JSON.stringify(rows.map((r) => r.meta)).includes("licence"), "no filename in the audit row");
  });

  it("E47: the catalogue bulk upload is scanned too", async () => {
    process.env.LAB_PROVIDER_MALWARE_SCAN = "simulated";
    const r = await call(t, "POST", "/catalogue/bulk-import/runs", { token: T().OWNER, body: { filename: "tests.csv", contentBase64: Buffer.from(`code,name\n${EICAR}\n`).toString("base64") } });
    assert.equal(r.status, 422); assert.equal(r.body.code, "UPLOAD_REJECTED");
  });

  it("E32 bank feed (simulated): a preview stamped SIMULATED, never imported; import is refused (never simulate success) and no statement appears", async () => {
    process.env.LAB_PROVIDER_BANK_FEED = "simulated";
    const before = await t.prisma.bankStatement.count({ where: { orgId: lab.orgId } });
    const p = await pull({ accountRef: "ACC-1", from: "2026-12-01", to: "2026-12-02" });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    assert.deepEqual([p.body.provenance, p.body.imported, p.body.realProviderVerified, p.body.transactions], ["SIMULATED", false, false, 3]);
    assert.ok(p.body.preview.some((x: any) => x.direction === "CREDIT" && x.amount === "1500.00"));
    const imp = await pull({ accountRef: "ACC-1", from: "2026-12-01", to: "2026-12-02", import: true });
    assert.equal(imp.status, 409); assert.equal(imp.body.code, "PROVIDER_NOT_LIVE");
    assert.equal(await t.prisma.bankStatement.count({ where: { orgId: lab.orgId } }), before);
    assert.equal((await pull({ accountRef: "ACC-1", from: "2026-12-01", to: "2026-12-02" }, T().RECEPTION)).status, 403, "needs finance.reconcile");
    assert.equal((await pull({ accountRef: "bad ref!", from: "2026-12-01", to: "2026-12-02" })).status, 400);
  });

  it("E32 with a vendor adapter built on recorded exchanges (LIVE stamp): the feed imports through the existing CSV import, de-duplicated by content, and stays inside this organisation", async () => {
    process.env.LAB_PROVIDER_BANK_FEED = "live"; // the env ceiling must allow what the organisation saved
    await t.prisma.providerSetting.create({ data: { orgId: lab.orgId, family: "bank_feed", mode: "live", adapter: "berlin_group", settings: { baseUrl: "env:TEST_BANK_BASE", accessToken: "env:TEST_BANK_TOKEN", consentId: "env:TEST_BANK_CONSENT" }, updatedBy: "test" } });
    const ex: providers.Exchange[] = [{ url: "/v1/accounts/ACC-9/transactions", times: 3, reply: { json: { transactions: { booked: [
      { transactionId: "b1", bookingDate: "2026-12-01", transactionAmount: { amount: "250.00", currency: "EGP" }, remittanceInformationUnstructured: "INV-77" },
      { transactionId: "b2", bookingDate: "2026-12-01", transactionAmount: { amount: "-40.50", currency: "EGP" }, remittanceInformationUnstructured: "FEE" },
    ] } } } }];
    // the engine host with a LIVE Berlin Group configuration (secrets as env: references) over recorded exchanges, in a prod-environment runtime (the engine only lets LIVE run there)
    process.env.TEST_BANK_BASE = "https://bank.example"; process.env.TEST_BANK_TOKEN = "tok"; process.env.TEST_BANK_CONSENT = "c1";
    svc().useTestHost({ environment: "prod", http: new providers.FixtureTransport(ex).transport });
    const a = await pull({ accountRef: "ACC-9", from: "2026-12-01", to: "2026-12-02", import: true });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.deepEqual([a.body.provenance, a.body.imported, a.body.statement.replayed, a.body.statement.lines], ["LIVE", true, false, 2]);
    const again = await pull({ accountRef: "ACC-9", from: "2026-12-01", to: "2026-12-02", import: true });
    assert.equal(again.body.statement.replayed, true, "the same statement is not imported twice");
    assert.equal(await t.prisma.bankStatement.count({ where: { orgId: lab.orgId } }), 1);
    assert.equal(await t.prisma.bankStatement.count({ where: { orgId: other.orgId } }), 0);
    const lines = await t.prisma.bankStatementLine.findMany({ where: { orgId: lab.orgId }, orderBy: { lineNo: "asc" } });
    assert.deepEqual(lines.map((l) => [String(l.amount), l.reference]), [["250", "INV-77"], ["-40.5", "FEE"]]);
  });

  it("E45 analyser port (simulated): parses HL7 ORU and ASTM fixtures with the engine, builds the ack, reads no patient name, and agrees with Lab's own parser on sample id, code and value", async () => {
    process.env.LAB_PROVIDER_ANALYSER = "simulated";
    const hl7 = fx("hl7-oru.txt"); // includes a comment OBX (NOTE^Comment) with no result status: engine 0.7.0 skips it, like Lab's own parser
    const r = await call(t, "POST", "/analyzers/port/parse", { token: T().TECHNOLOGIST, body: { raw: hl7, protocol: "hl7" } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.ok(!r.body.message.results.some((x: any) => x.code === "NOTE"), "the comment line is skipped, not returned as a result");
    const own = labParseHl7(hl7).groups[0]!;
    assert.equal(r.body.message.sampleId, own.specimenId);
    const numeric = (xs: { testCode?: string; code?: string; value: unknown }[]) => xs.map((o) => [o.testCode ?? o.code, o.value]).filter(([, v]) => typeof v === "number" || /^-?\d+(\.\d+)?$/.test(String(v))).map(([c, v]) => [c, Number(v)]);
    assert.deepEqual(numeric(r.body.message.results), numeric(own.observations as never), "numeric results agree with Lab's parser");
    assert.ok(!JSON.stringify(r.body).match(/PID\|/), "no patient segment is returned");
    const astm = fx("astm-cbc.txt");
    const a = await call(t, "POST", "/analyzers/port/parse", { token: T().TECHNOLOGIST, body: { raw: astm, protocol: "astm" } });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    const ownA = labParseAstm(astm).groups[0]!;
    assert.equal(a.body.message.sampleId, ownA.specimenId);
    assert.deepEqual(a.body.message.results.map((x: any) => [x.code, Number(x.value)]), ownA.observations.map((o) => [o.testCode, o.value]));
    assert.equal((await call(t, "POST", "/analyzers/port/parse", { token: T().TECHNOLOGIST, body: { raw: fx("astm-malformed.txt"), protocol: "astm" } })).status, 400);
    assert.equal((await call(t, "POST", "/analyzers/port/parse", { token: T().RECEPTION, body: { raw: hl7, protocol: "hl7" } })).status, 403);
    assert.equal(await t.prisma.result.count({ where: { orgId: lab.orgId } }), 0, "parse only: no result row was written");
  });

  it("E38 push (simulated): delivery goes through the push port once per device and message (audited as SIMULATED, idempotent); OFF never touches the port", async () => {
    const staff = lab.staff.TECHNOLOGIST.id;
    await t.prisma.mobileDevice.create({ data: { orgId: lab.orgId, staffId: staff, deviceId: `dev-${Date.now()}`, platform: "android", name: "Test phone", tokenHash: `th-${Date.now()}`, status: "ACTIVE", pushToken: "fcm-device-token-1", pushProvider: "FCM" } });
    const { MobilePushService } = await import("../src/adapters/mobile-push.adapter");
    const send = () => t.app.get(MobilePushService).send({ orgId: lab.orgId, staffId: staff, templateId: "SLA_ALERT", params: { orderNumber: "ORD-1", test: "Glucose" } });
    const pushRows = () => t.prisma.auditLog.findMany({ where: { orgId: lab.orgId, entityType: "ProviderCall", entityId: { startsWith: "push/" } } });
    const row0 = await send();
    assert.equal((await pushRows()).length, 0, "OFF: the port is not used");
    process.env.LAB_PROVIDER_PUSH = "simulated";
    const row1 = await send();
    const rows = await pushRows();
    assert.equal(rows.length, 1, "one device, one message, one audited port call");
    assert.equal((rows[0]!.meta as any).provenance, "SIMULATED");
    assert.notEqual(row0.id, row1.id);
    assert.equal((await t.prisma.mobilePush.findUniqueOrThrow({ where: { id: row1.id } })).status === "FAILED", false, "the inbox row is not marked failed");
    // the same idempotency key replayed through the runtime is refused as a duplicate, never sent twice
    const key = `${row1.id}:${(await import("node:crypto")).createHash("sha256").update("fcm-device-token-1").digest("hex").slice(0, 16)}`;
    await assert.rejects(svc().run("push", providers.push.pushFamily, { tenantId: lab.orgId }, "send", { idempotencyKey: key }, (p) => p.send({ idempotencyKey: key, token: "fcm-device-token-1", title: "T", body: "B" })), (e: any) => e.getResponse().code === "DUPLICATE_REQUEST");
  });

  it("status shows the switches while they are on, and the idempotency ledger is tenant-scoped", async () => {
    process.env.LAB_PROVIDER_BANK_FEED = "simulated";
    assert.equal((await call(t, "GET", "/ops/providers", { token: T().OWNER })).body.find((s: any) => s.family === "bank_feed").mode, "simulated");
    assert.equal((await call(t, "GET", "/ops/providers", { token: other.tokens.OWNER })).body.length, 4);
    assert.equal(await t.prisma.providerIdempotency.count({ where: { orgId: other.orgId } }), 0);
  });
});
