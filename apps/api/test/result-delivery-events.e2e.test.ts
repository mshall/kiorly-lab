import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder, releaseOrder } from "./helpers/app";
import { post } from "./helpers/hmac";

/**
 * Contracts 1.42.0 (G-P1-07, Lab merges): Kiorex reports a released lab result it HELD instead of placing in a Kiorex account (ACCOUNT_MISMATCH, after a patient
 * merge) and the resolution. The Lab accepts them only from its Kiorex client, contract-checked, for its own report, deduplicated by event id, audited; nothing
 * clinical changes. Synthetic data, private database.
 */
describe("Kiorly result-delivery hold events (LabResultDeliveryHeld / Resolved)", () => {
  let t: TestApp, lab: Lab, other: Lab;
  let kx: { id: string; key: string; secret: string };
  let clinic: { id: string; key: string; secret: string };
  let report: { id: string; orderId: string; version: number };
  const env = (type: string, data: Record<string, unknown>, id = `evt_${type}_${Math.random().toString(36).slice(2)}`) => ({ eventId: id, type, aggregateType: "LabResultDelivery", aggregateId: String(data.holdId), occurredAt: new Date().toISOString(), data });
  const held = () => ({ holdId: "hold_syn_0001", labId: lab.labId, orderId: report.orderId, reportId: report.id, reportVersion: report.version, reasonCode: "ACCOUNT_MISMATCH", mergeId: "mrg_syn_patient", heldAt: new Date().toISOString() });

  before(async () => {
    t = await bootApp(); lab = await makeLab(t); other = await makeLab(t);
    kx = (await call(t, "POST", "/integration-clients", { token: lab.tokens.OWNER, body: { source: "KIOREX_BOOKING", kiorexBaseUrl: "http://127.0.0.1:9" } })).body;
    clinic = (await call(t, "POST", "/integration-clients", { token: lab.tokens.OWNER, body: { source: "KIORLY_CLINIC" } })).body;
    const f = await makeOrder(t, lab, ["GLU"]);
    await releaseOrder(t, lab, f);
    const rv = await t.prisma.reportVersion.findFirstOrThrow({ where: { orgId: lab.orgId, orderId: f.orderId } });
    report = { id: rv.id, orderId: f.orderId, version: rv.version };
  });
  after(async () => t.close());

  it("a hold and its resolution are recorded once each (a replay is a duplicate), audited with ids and codes only; no result, report or release changes", async () => {
    const before = await t.prisma.reportVersion.findUniqueOrThrow({ where: { id: report.id } });
    const h = env("LabResultDeliveryHeld", held());
    const r = await post(t, kx, "/integration/v1/result-delivery-events", h);
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.applied, true);
    assert.equal((await post(t, kx, "/integration/v1/result-delivery-events", h)).body.duplicate, true);
    const res = env("LabResultDeliveryResolved", { holdId: "hold_syn_0001", labId: lab.labId, orderId: report.orderId, reportId: report.id, reportVersion: report.version, resolution: "DELIVERED_TO_ORDER_ACCOUNT", resolvedAt: new Date().toISOString() });
    assert.equal((await post(t, kx, "/integration/v1/result-delivery-events", res)).body.applied, true);
    const logs = await t.prisma.auditLog.findMany({ where: { orgId: lab.orgId, entityId: report.id, action: { startsWith: "report.kiorex_delivery_" } }, orderBy: { at: "asc" } });
    assert.deepEqual(logs.map((l) => l.action), ["report.kiorex_delivery_held", "report.kiorex_delivery_resolved"]);
    assert.deepEqual([(logs[0]!.meta as any).reasonCode, (logs[0]!.meta as any).mergeId, (logs[1]!.meta as any).resolution], ["ACCOUNT_MISMATCH", "mrg_syn_patient", "DELIVERED_TO_ORDER_ACCOUNT"]);
    assert.deepEqual(await t.prisma.reportVersion.findUniqueOrThrow({ where: { id: report.id } }), before, "the report is untouched");
  });

  it("refused: another client kind, an off-contract body (a patient reference or values), another organisation's report, an unknown type", async () => {
    assert.equal((await post(t, clinic, "/integration/v1/result-delivery-events", env("LabResultDeliveryHeld", held()))).status, 404, "only the Kiorly client");
    const pii = await post(t, kx, "/integration/v1/result-delivery-events", env("LabResultDeliveryHeld", { ...held(), patientRef: "sub_123" }));
    assert.deepEqual([pii.status, pii.body.code], [400, "EVENT_CONTRACT_VIOLATION"]);
    const vals = await post(t, kx, "/integration/v1/result-delivery-events", env("LabResultDeliveryHeld", { ...held(), values: [92] }));
    assert.equal(vals.body.code, "EVENT_CONTRACT_VIOLATION");
    const foreign = await post(t, kx, "/integration/v1/result-delivery-events", env("LabResultDeliveryHeld", { ...held(), labId: other.labId }));
    assert.deepEqual([foreign.status, foreign.body.code], [404, "REPORT_NOT_FOUND"]);
    assert.equal((await post(t, kx, "/integration/v1/result-delivery-events", { ...env("LabResultDeliveryHeld", held()), type: "LabOrderIssued" })).body.code, "EVENT_TYPE_NOT_ACCEPTED");
  });
});
