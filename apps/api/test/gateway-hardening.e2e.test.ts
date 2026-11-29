import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder, toProcessing } from "./helpers/app";

/** ADR-081 / L-P0-4: gateway credential, message dedupe, unmatched queue, key rotation and expiry, device registry honesty. */
describe("gateway hardening", () => {
  let t: TestApp;
  let lab: Lab;
  const T = () => lab.tokens;
  const hl7 = (barcode: string, id: string, value = 91) => `MSH|^~\\&|SimAnalyzer|LAB|KIORLY|LAB|20261120101500||ORU^R01|${id}|P|2.5\rOBR|1||${barcode}|GLU\rOBX|1|NM|GLU^Glucose||${value}|mg/dL|70-100|N|||F\r`;
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });

  let gw: { id: string; key: string };
  const post = (payload: string, extra: Record<string, unknown> = {}, key = gw.key, id = gw.id) => call(t, "POST", "/analyzers/gateway/ingest", { headers: { "x-gateway-id": id, "x-gateway-key": key }, body: { instrumentId: lab.instruments.hl7, payload, ...extra } });

  it("a gateway credential is created (key shown once, only a hash stored), authenticates ingest, and heartbeats", async () => {
    const c = await call(t, "POST", "/analyzers/gateways", { token: T().LAB_DIRECTOR, body: { labId: lab.labId, name: "Bench gateway" } });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.match(c.body.key, /^kxg_/); assert.equal(c.body.keyShownOnce, true);
    gw = { id: c.body.id, key: c.body.key };
    const row = await t.prisma.labGateway.findUniqueOrThrow({ where: { id: gw.id } });
    assert.ok(!JSON.stringify(row).includes(gw.key), "the key is not stored");
    assert.ok(!JSON.stringify((await call(t, "GET", "/analyzers/gateways", { token: T().LAB_DIRECTOR })).body).includes(gw.key), "never listed again");
    assert.equal((await call(t, "POST", "/analyzers/gateways", { token: T().RECEPTION, body: { labId: lab.labId, name: "nope" } })).status, 403);
    const hb = await call(t, "POST", "/analyzers/gateway/heartbeat", { headers: { "x-gateway-id": gw.id, "x-gateway-key": gw.key } });
    assert.equal(hb.status, 201); assert.equal(hb.body.ok, true);
    assert.ok((await t.prisma.labGateway.findUniqueOrThrow({ where: { id: gw.id } })).lastSeenAt);
    const f = await makeOrder(t, lab, ["GLU"]); await toProcessing(t, lab, f);
    const ok = await post(hl7(f.specimens[0].barcode, "G1"), { idempotencyKey: "gw-msg-000001" });
    assert.equal(ok.status, 201, JSON.stringify(ok.body)); assert.equal(ok.body.accepted, 1); assert.ok(!ok.body.duplicateMessage);
    // wrong key, unknown gateway, missing headers: the same generic refusal
    for (const r of [await post("x", {}, "kxg_wrong"), await post("x", {}, gw.key, "nope"), await call(t, "POST", "/analyzers/gateway/ingest", { body: { instrumentId: lab.instruments.hl7, payload: "x" } })]) { assert.equal(r.status, 401); assert.equal(r.body.code, "GATEWAY_AUTH_FAILED"); }
    // an instrument of another organisation is invisible (404), never processed
    const other = await makeLab(t);
    const cross = await call(t, "POST", "/analyzers/gateway/ingest", { headers: { "x-gateway-id": gw.id, "x-gateway-key": gw.key }, body: { instrumentId: other.instruments.hl7, payload: "x" } });
    assert.equal(cross.status, 404);
  });

  it("message-level dedupe: the same bytes (or the same idempotency key) are acknowledged and never processed twice, counted on the first message", async () => {
    const f = await makeOrder(t, lab, ["GLU"]); await toProcessing(t, lab, f);
    const raw = hl7(f.specimens[0].barcode, "G2", 92);
    const a = await post(raw);
    assert.equal(a.body.accepted, 1);
    const b = await post(raw);
    assert.deepEqual([b.body.duplicateMessage, b.body.accepted, b.body.messageId], [true, 0, a.body.messageId]);
    assert.match(b.body.ack, /MSA\|AA/);
    const row = await t.prisma.analyzerMessage.findUniqueOrThrow({ where: { id: a.body.messageId } });
    assert.equal(row.duplicateCount, 1);
    assert.equal(await t.prisma.analyzerMessage.count({ where: { instrumentId: lab.instruments.hl7, rawHash: row.rawHash! } }), 1);
    // a different message body with the same gateway idempotency key is also a duplicate
    const c = await post(hl7(f.specimens[0].barcode, "G3", 93), { idempotencyKey: "gw-msg-000001" });
    assert.equal(c.body.duplicateMessage, true);
    // two identical messages racing: exactly one is processed
    const g = await makeOrder(t, lab, ["GLU"]); await toProcessing(t, lab, g);
    const raw2 = hl7(g.specimens[0].barcode, "G4", 94);
    const rs = await Promise.all([post(raw2), post(raw2), post(raw2)]);
    assert.equal(rs.filter((r) => !r.body.duplicateMessage).length, 1, JSON.stringify(rs.map((r) => r.body)));
    assert.equal(await t.prisma.result.count({ where: { orgId: lab.orgId, specimenId: g.specimens[0].id } }), 1);
  });

  it("unmatched specimen queue: nothing is dropped; a person assigns it (audited, normal result rules) or dismisses it with a reason", async () => {
    const f = await makeOrder(t, lab, ["GLU"]); await toProcessing(t, lab, f);
    const r = await post(hl7("MISREAD-0001", "U1", 88));
    assert.equal(r.body.status, "FAILED"); assert.equal(r.body.unmatched, 1); assert.equal(r.body.errors[0].code, "UNKNOWN_SPECIMEN");
    const q = await call(t, "GET", "/analyzers/unmatched", { token: T().TECHNOLOGIST });
    const item = q.body.find((x: any) => x.specimenBarcode === "MISREAD-0001");
    assert.ok(item); assert.equal(item.status, "OPEN");
    assert.equal((await call(t, "POST", `/analyzers/unmatched/${item.id}/assign`, { token: T().RECEPTION, body: { specimenId: f.specimens[0].id } })).status, 403);
    const other = await makeLab(t); const of = await makeOrder(t, other, ["GLU"]);
    assert.equal((await call(t, "POST", `/analyzers/unmatched/${item.id}/assign`, { token: T().TECHNOLOGIST, body: { specimenId: of.specimens[0].id } })).status, 404, "another organisation's specimen");
    const ok = await call(t, "POST", `/analyzers/unmatched/${item.id}/assign`, { token: T().TECHNOLOGIST, body: { specimenId: f.specimens[0].id } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const res = await t.prisma.result.findFirstOrThrow({ where: { orgId: lab.orgId, specimenId: f.specimens[0].id } });
    assert.equal(res.status, "ENTERED"); assert.equal(Number(res.valueNumeric), 88);
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "analyzer.unmatched_assigned", entityId: item.id } }));
    assert.equal((await call(t, "POST", `/analyzers/unmatched/${item.id}/assign`, { token: T().TECHNOLOGIST, body: { specimenId: f.specimens[0].id } })).body.code, "UNMATCHED_NOT_OPEN");
    // dismiss with a reason
    await post(hl7("MISREAD-0002", "U2", 77));
    const i2 = (await call(t, "GET", "/analyzers/unmatched", { token: T().TECHNOLOGIST })).body.find((x: any) => x.specimenBarcode === "MISREAD-0002");
    assert.equal((await call(t, "POST", `/analyzers/unmatched/${i2.id}/dismiss`, { token: T().TECHNOLOGIST, body: { reason: "x" } })).status, 400);
    assert.equal((await call(t, "POST", `/analyzers/unmatched/${i2.id}/dismiss`, { token: T().TECHNOLOGIST, body: { reason: "test tube from another lab, not ours" } })).body.status, "DISMISSED");
    assert.ok(!(await call(t, "GET", "/analyzers/unmatched", { token: T().TECHNOLOGIST })).body.some((x: any) => x.id === i2.id));
  });

  it("rotation: the new key works at once, the old one only inside the grace window; expiry and revocation are refused; the old key cannot rotate anything", async () => {
    const old = gw.key;
    const rot = await call(t, "POST", `/analyzers/gateways/${gw.id}/rotate`, { token: T().LAB_DIRECTOR, body: { graceMinutes: 30 } });
    assert.equal(rot.status, 201); assert.notEqual(rot.body.key, old);
    const f = await makeOrder(t, lab, ["GLU"]); await toProcessing(t, lab, f);
    const withOld = await post(hl7(f.specimens[0].barcode, "R1", 90), {}, old);
    assert.equal(withOld.status, 201); assert.equal(withOld.body.usedPreviousKey, true, "the agent can see it still uses the old key");
    assert.equal((await post("y", {}, rot.body.key)).body.usedPreviousKey, false);
    await t.prisma.labGateway.update({ where: { id: gw.id }, data: { previousKeyExpiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await post("y", {}, old)).status, 401, "grace window over");
    // expiry
    await t.prisma.labGateway.update({ where: { id: gw.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const exp = await post("y", {}, rot.body.key);
    assert.equal(exp.status, 401); assert.equal(exp.body.code, "GATEWAY_KEY_EXPIRED");
    assert.ok((await call(t, "GET", "/analyzers/gateways", { token: T().LAB_DIRECTOR })).body.find((g: any) => g.id === gw.id).expired);
    // rotating renews the expiry
    const again = await call(t, "POST", `/analyzers/gateways/${gw.id}/rotate`, { token: T().LAB_DIRECTOR, body: { graceMinutes: 0 } });
    assert.equal((await post("y", {}, again.body.key)).status, 201);
    // revoke
    assert.equal((await call(t, "POST", `/analyzers/gateways/${gw.id}/revoke`, { token: T().LAB_DIRECTOR })).body.status, "REVOKED");
    assert.equal((await post("y", {}, again.body.key)).status, 401);
    assert.equal((await call(t, "POST", `/analyzers/gateways/${gw.id}/rotate`, { token: T().LAB_DIRECTOR })).status, 409);
    for (const action of ["gateway.create", "gateway.rotate", "gateway.revoke"]) assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action } }), action);
  });

  it("a gateway cannot post for an instrument at another site of the same organisation", async () => {
    const lab2 = await t.prisma.lab.create({ data: { orgId: lab.orgId, name: "Second site", code: "S2" } });
    const inst2 = await t.prisma.instrument.create({ data: { orgId: lab.orgId, labId: lab2.id, name: "S2 analyzer", kind: "ANALYZER", protocol: "HL7_V2", simulated: true } });
    const g = (await call(t, "POST", "/analyzers/gateways", { token: T().LAB_DIRECTOR, body: { labId: lab.labId, name: "Site 1 gateway" } })).body;
    const r = await call(t, "POST", "/analyzers/gateway/ingest", { headers: { "x-gateway-id": g.id, "x-gateway-key": g.key }, body: { instrumentId: inst2.id, payload: "x" } });
    assert.equal(r.status, 400); assert.equal(r.body.code, "INSTRUMENT_NOT_AT_GATEWAY_SITE");
  });

  it("device registry: starts SIMULATED; raising needs evidence and a named person, HARDWARE_VALIDATED needs the director and is refused by the database without evidence; an unregistered instrument claims nothing", async () => {
    const m = (await call(t, "POST", "/analyzers/device-models", { token: T().LAB_DIRECTOR, body: { manufacturer: "Acme Diagnostics", model: "ChemX 100", protocol: "HL7_V2" } })).body;
    assert.equal(m.validationStatus, "SIMULATED"); assert.match(m.statusLabel, /not tested with this instrument/);
    assert.equal((await call(t, "POST", "/analyzers/device-models", { token: T().LAB_DIRECTOR, body: { manufacturer: "Acme Diagnostics", model: "ChemX 100", protocol: "HL7_V2" } })).status, 409);
    const st = (b: object, who: keyof Lab["tokens"] = "LAB_DIRECTOR") => call(t, "PUT", `/analyzers/device-models/${m.id}/status`, { token: T()[who], body: b });
    assert.equal((await st({ status: "PROTOCOL_TESTED" })).body.code, "EVIDENCE_REQUIRED");
    assert.equal((await st({ status: "PROTOCOL_TESTED", evidenceRef: "fixture run 2026-11-30 sample messages" }, "TECHNOLOGIST")).status, 403);
    const pt = await st({ status: "PROTOCOL_TESTED", evidenceRef: "fixture run 2026-11-30 sample messages" });
    assert.equal(pt.body.validationStatus, "PROTOCOL_TESTED"); assert.match(pt.body.statusLabel, /no instrument was connected/);
    assert.equal((await st({ status: "HARDWARE_VALIDATED" })).body.code, "EVIDENCE_REQUIRED");
    const hw = await st({ status: "HARDWARE_VALIDATED", evidenceRef: "validation report VR-001" });
    assert.equal(hw.body.validationStatus, "HARDWARE_VALIDATED"); assert.equal(hw.body.validatedBy, lab.staff.LAB_DIRECTOR.id);
    await assert.rejects(t.prisma.deviceModel.update({ where: { id: m.id }, data: { evidenceRef: null } }), /hw_evidence_chk/);
    assert.equal((await st({ status: "SIMULATED" })).body.code, "NOTE_REQUIRED");
    // instrument link and honest status
    const unreg = await call(t, "GET", `/analyzers/instruments/${lab.instruments.bench}/validation`, { token: T().TECHNOLOGIST });
    assert.equal(unreg.body.validationStatus, "UNREGISTERED"); assert.match(unreg.body.statusLabel, /no validation claimed/);
    assert.equal((await call(t, "GET", `/analyzers/instruments/${lab.instruments.hl7}/validation`, { token: T().TECHNOLOGIST })).body.validationStatus, "SIMULATED");
    const asg = await call(t, "PUT", `/analyzers/instruments/${lab.instruments.hl7}/device-model`, { token: T().LAB_DIRECTOR, body: { deviceModelId: m.id } });
    assert.equal(asg.body.validationStatus, "HARDWARE_VALIDATED");
    assert.equal((await st({ status: "SIMULATED", note: "firmware changed, revalidation needed" })).body.validationStatus, "SIMULATED");
    assert.equal((await call(t, "GET", `/analyzers/instruments/${lab.instruments.hl7}/validation`, { token: T().TECHNOLOGIST })).body.validationStatus, "SIMULATED", "lowering takes effect everywhere");
    assert.equal((await call(t, "PUT", `/analyzers/instruments/${lab.instruments.hl7}/device-model`, { token: T().LAB_DIRECTOR, body: { deviceModelId: "nope" } })).status, 404);
  });
});
