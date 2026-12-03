import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder, qcPass, toProcessing } from "./helpers/app";
import { deviceGatewayOn, gwCall, signedHeaders } from "./helpers/gateway";

/**
 * Lab Device Gateway (real analyzer integration, flag lab.device_gateway, launch-locked, OFF by default), API side:
 * signed requests, per-device mapping with unit and measuring-range holds, preliminary results only, file drop (CSV/XML) and POCT1-A, device registration with
 * secret references only, and the worklist in the device's own codes. Synthetic data, private database, no device and no credential.
 */
describe("Lab Device Gateway (API)", () => {
  let t: TestApp, lab: Lab, other: Lab;
  let gw: { id: string; key: string };
  const T = () => lab.tokens;
  let seq = 0;
  const hl7 = (barcode: string, code: string, value: number | string, unit = "mg/dL", id = `DG${++seq}`) => `MSH|^~\\&|SimAnalyzer|LAB|KIORLY|LAB|20261203101500||ORU^R01|${id}|P|2.5.1\rOBR|1||${barcode}|PANEL\rOBX|1|NM|${code}^Glucose||${value}|${unit}|70-100|N|||F\r`;
  const ingest = (instrumentId: string, payload: string, protocol?: string) => gwCall(t, "POST", "/analyzers/gateway/ingest", { id: gw.id, key: gw.key, body: { instrumentId, payload, ...(protocol ? { protocol } : {}) } });
  const processing = async (codes = ["GLU"]) => { const f = await makeOrder(t, lab, codes); await toProcessing(t, lab, f); return f; };
  const resultsOf = (orderId: string) => t.prisma.result.findMany({ where: { orgId: lab.orgId, orderItem: { orderId } } });

  before(async () => {
    t = await bootApp(); lab = await makeLab(t); other = await makeLab(t);
    const c = await call(t, "POST", "/analyzers/gateways", { token: lab.tokens.LAB_DIRECTOR, body: { labId: lab.labId, name: "Device gateway" } });
    gw = { id: c.body.id, key: c.body.key };
  });
  after(async () => { t.flags.setSnapshot(null); await t.close(); });
  beforeEach(() => deviceGatewayOn(t));

  it("OFF by default (launch-locked): every gateway runtime route answers 403 FEATURE_DISABLED with a valid credential and signature; admin configuration still works", async () => {
    t.flags.setSnapshot(null);
    for (const r of [
      await gwCall(t, "POST", "/analyzers/gateway/heartbeat", { id: gw.id, key: gw.key }),
      await ingest(lab.instruments.hl7, "MSH|x"),
      await gwCall(t, "GET", `/analyzers/gateway/worklist?instrumentId=${lab.instruments.hl7}`, { id: gw.id, key: gw.key }),
      await gwCall(t, "GET", "/analyzers/gateway/devices", { id: gw.id, key: gw.key }),
    ]) { assert.equal(r.status, 403, JSON.stringify(r.body)); assert.equal(r.body.code, "FEATURE_DISABLED"); }
    const m = await call(t, "PUT", `/analyzers/instruments/${lab.instruments.hl7}/mappings`, { token: T().LAB_DIRECTOR, body: { deviceCode: "PREP", analyteId: lab.analytes.GLU } });
    assert.equal(m.status, 200, JSON.stringify(m.body));
    await call(t, "PUT", `/analyzers/instruments/${lab.instruments.hl7}/mappings`, { token: T().LAB_DIRECTOR, body: { deviceCode: "PREP", analyteId: lab.analytes.GLU, active: false } });
  });

  it("signed channel: unsigned, stale, tampered and replayed requests are refused with stable codes; the agent-compatible signature passes", async () => {
    const path = "/analyzers/gateway/heartbeat";
    const unsigned = await gwCall(t, "POST", path, { id: gw.id, key: gw.key, sign: false });
    assert.deepEqual([unsigned.status, unsigned.body.code], [401, "GATEWAY_SIGNATURE_REQUIRED"]);
    const stale = await gwCall(t, "POST", path, { id: gw.id, key: gw.key, sign: { now: Date.now() - 6 * 60_000 } });
    assert.equal(stale.body.code, "GATEWAY_SIGNATURE_STALE");
    // signed for one body, sent with another
    const h = signedHeaders(gw.key, "POST", "/api/v1/analyzers/gateway/ingest", JSON.stringify({ instrumentId: lab.instruments.hl7, payload: "A" }));
    const tampered = await call(t, "POST", "/analyzers/gateway/ingest", { headers: { "x-gateway-id": gw.id, "x-gateway-key": gw.key, ...h }, rawBody: JSON.stringify({ instrumentId: lab.instruments.hl7, payload: "B" }) });
    assert.equal(tampered.body.code, "GATEWAY_SIGNATURE_INVALID");
    // the signature is keyed by the credential: a valid signature with another key fails before it (generic 401)
    assert.equal((await gwCall(t, "POST", path, { id: gw.id, key: "kxg_not_this_one_000000000000000000000000" })).body.code, "GATEWAY_AUTH_FAILED");
    const nonce = "replay-nonce-0000000001";
    assert.equal((await gwCall(t, "POST", path, { id: gw.id, key: gw.key, sign: { nonce } })).status, 201);
    const again = await gwCall(t, "POST", path, { id: gw.id, key: gw.key, sign: { nonce } });
    assert.deepEqual([again.status, again.body.code], [401, "GATEWAY_NONCE_REPLAY"]);
  });

  it("per-device mapping is exclusive: an unknown device code, a unit mismatch and a value outside the measuring range are held for a person (never posted); a person assigns with the analyte, audited", async () => {
    const inst = lab.instruments.hl7;
    const put = (b: Record<string, unknown>) => call(t, "PUT", `/analyzers/instruments/${inst}/mappings`, { token: T().LAB_DIRECTOR, body: b });
    assert.equal((await call(t, "PUT", `/analyzers/instruments/${inst}/mappings`, { token: T().RECEPTION, body: { deviceCode: "X", analyteId: lab.analytes.GLU } })).status, 403);
    assert.equal((await put({ deviceCode: "GLU-D", analyteId: lab.analytes.GLU, expectedUnit: "mg/dL", measuringLow: 600, measuringHigh: 10 })).body.code, "MEASURING_RANGE_INVALID");
    assert.equal((await call(t, "PUT", `/analyzers/instruments/${inst}/mappings`, { token: other.tokens.LAB_DIRECTOR, body: { deviceCode: "GLU-D", analyteId: lab.analytes.GLU } })).status, 404, "another organisation's instrument");
    const m = await put({ deviceCode: "GLU-D", analyteId: lab.analytes.GLU, expectedUnit: "mg/dL", measuringLow: 10, measuringHigh: 600 });
    assert.equal(m.status, 200, JSON.stringify(m.body));
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "device.mapping_created", entityId: m.body.id } }));
    await put({ deviceCode: "GLU-D", analyteId: lab.analytes.GLU, expectedUnit: "mg/dL", measuringLow: 10, measuringHigh: 600 });
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "device.mapping_updated", entityId: m.body.id } }), "an update is audited with before and after");

    const cases: [string, string, number, string, string][] = [["GLU", "UNKNOWN_TEST_CODE", 90, "mg/dL", "the analyte-wide code no longer resolves on a mapped instrument"], ["GLU-D", "UNIT_MISMATCH", 5, "mmol/L", "wrong unit"], ["GLU-D", "OUTSIDE_MEASURING_RANGE", 900, "mg/dL", "above the measuring range"]];
    for (const [code, reason, value, unit, why] of cases) {
      const f = await processing();
      const r = await ingest(inst, hl7(f.specimens[0].barcode, code, value, unit));
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.accepted, 0, why);
      assert.ok(r.body.errors.some((e: any) => e.code === reason), `${why}: ${JSON.stringify(r.body.errors)}`);
      assert.equal((await resultsOf(f.orderId)).length, 0, `${why}: nothing posted`);
      const q = await t.prisma.unmatchedResult.findFirstOrThrow({ where: { orgId: lab.orgId, specimenBarcode: f.specimens[0].barcode } });
      assert.equal(q.reason, reason);
    }
    // a person decides: the unknown code is assigned to GLU explicitly; audited with the hold reason
    const held = await t.prisma.unmatchedResult.findFirstOrThrow({ where: { orgId: lab.orgId, reason: "UNKNOWN_TEST_CODE" } });
    const sp = await t.prisma.specimen.findFirstOrThrow({ where: { orgId: lab.orgId, barcode: held.specimenBarcode } });
    const a = await call(t, "POST", `/analyzers/unmatched/${held.id}/assign`, { token: T().TECHNOLOGIST, body: { specimenId: sp.id, analyteId: lab.analytes.GLU } });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "analyzer.unmatched_assigned", entityId: held.id } }));
    const posted = await t.prisma.result.findFirstOrThrow({ where: { orgId: lab.orgId, orderItem: { specimenId: sp.id } } });
    assert.equal(posted.status, "ENTERED", "still preliminary after the assignment");
    // the mapped code with the right unit inside the range is posted
    const ok = await processing();
    const r = await ingest(inst, hl7(ok.specimens[0].barcode, "GLU-D", 95));
    assert.equal(r.body.accepted, 1, JSON.stringify(r.body));
    await put({ deviceCode: "GLU-D", analyteId: lab.analytes.GLU, active: false }); // leave the instrument unmapped for the other tests
  });

  it("results from a gateway are always PRELIMINARY: an auto-verification rule does not validate them; a technologist must (and a duplicate result is counted, never posted twice)", async () => {
    await call(t, "PUT", `/analytes/${lab.analytes.GLU}/auto-verification`, { token: T().LAB_DIRECTOR, body: { enabled: true, maxDeltaPercent: 50 } });
    try {
      await qcPass(t, lab, lab.instruments.hl7, ["GLU"]);
      const f = await processing();
      const msg = hl7(f.specimens[0].barcode, "GLU", 92);
      assert.equal((await ingest(lab.instruments.hl7, msg)).body.accepted, 1);
      const [r] = await resultsOf(f.orderId);
      assert.deepEqual([r!.status, r!.autoVerified, r!.source], ["ENTERED", false, "ANALYZER_HL7"]);
      const dup = await ingest(lab.instruments.hl7, msg);
      assert.equal(dup.body.duplicateMessage, true, "the same bytes are acknowledged, not processed");
      const second = await ingest(lab.instruments.hl7, hl7(f.specimens[0].barcode, "GLU", 93));
      assert.equal(second.body.duplicates, 1, "a second result for the same test is refused (RESULT_EXISTS), counted");
      assert.equal((await resultsOf(f.orderId)).length, 1);
      const tv = await call(t, "POST", `/results/${r!.id}/tech-validate`, { token: T().TECHNOLOGIST, body: {} });
      assert.equal(tv.status, 201, JSON.stringify(tv.body));
    } finally {
      await call(t, "PUT", `/analytes/${lab.analytes.GLU}/auto-verification`, { token: T().LAB_DIRECTOR, body: { enabled: false } });
    }
  });

  it("file drop (CSV and XML) and POCT1-A: parsed into the same preliminary results; a garbled file is stored FAILED and posts nothing; POCT1-A is answered with ACK.R01", async () => {
    const mk = async (name: string, protocol: string) => {
      const i = await t.prisma.instrument.create({ data: { orgId: lab.orgId, labId: lab.labId, name, kind: "ANALYZER" } });
      const r = await call(t, "PUT", `/analyzers/instruments/${i.id}/connection`, { token: T().LAB_DIRECTOR, body: { connection: protocol === "POCT1A" ? { transport: "TCP_LISTEN", host: "10.20.0.5", port: 5100 } : { transport: "FOLDER", folder: "/srv/kiorly/exports" }, protocol } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return i.id;
    };
    const csvI = await mk("Synthetic CSV analyzer", "FILE_CSV"), xmlI = await mk("Synthetic XML analyzer", "FILE_XML"), poctI = await mk("Synthetic POCT device", "POCT1A");
    const a = await processing(), b = await processing(), c = await processing();
    const csv = `Sample ID;Test;Result;Units;Flag\r\n${a.specimens[0].barcode};GLU;101,5;mg/dL;H\r\n`;
    const xml = `<?xml version="1.0"?><results><result specimen="${b.specimens[0].barcode}" test="GLU" value="88" unit="mg/dL"/></results>`;
    const poct = `<OBS.R01><HDR><HDR.message_type V="OBS.R01"/><HDR.control_id V="P-77"/></HDR><SVC><SVC.role V="OBS"/><SVC.observation_dttm V="2026-12-03T10:00:00Z"/><SPC.specimen_id V="${c.specimens[0].barcode}"/><OBS><OBS.observation_id V="GLU"/><OBS.value V="77" U="mg/dL"/></OBS></SVC></OBS.R01>`;
    const rc = await ingest(csvI, csv);
    assert.equal(rc.body.accepted, 1, JSON.stringify(rc.body));
    assert.equal((await ingest(xmlI, xml)).body.accepted, 1);
    const p = await ingest(poctI, poct);
    assert.equal(p.body.accepted, 1, JSON.stringify(p.body));
    assert.match(p.body.ack, /<ACK\.type_cd V="AA"\/>.*<ACK\.ack_control_id V="P-77"\/>/);
    const rs = (await Promise.all([a, b, c].map((f) => resultsOf(f.orderId)))).flat();
    assert.deepEqual(rs.map((r) => [Number(String(r.valueNumeric)), r.status, r.source]), [[101.5, "ENTERED", "ANALYZER_FILE"], [88, "ENTERED", "ANALYZER_FILE"], [77, "ENTERED", "ANALYZER_POCT"]]);
    const bad = await ingest(xmlI, `<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><results><result specimen="${b.specimens[0].barcode}" test="GLU" value="&e;"/></results>`);
    assert.deepEqual([bad.body.status, bad.body.accepted], ["FAILED", 0], "XXE refused, nothing posted");
    // NUL bytes never reach the Lab (global 400 INVALID_CHARACTER: the gateway dead-letters it, encrypted, requeueable); garbled text is stored FAILED
    const nul = await ingest(csvI, "\x00\x13garbage");
    assert.deepEqual([nul.status, nul.body.code], [400, "INVALID_CHARACTER"]);
    const garbled = await ingest(csvI, "\x13\x7f garbage without a header");
    assert.equal(garbled.body.status, "FAILED", JSON.stringify(garbled.body).slice(0, 600));
    assert.ok(await t.prisma.analyzerMessage.findFirst({ where: { id: garbled.body.messageId, status: "FAILED" } }), "kept for diagnosis");
  });

  it("device registration keeps secret references only; the gateway downloads its own site's devices; the worklist speaks the device's own codes", async () => {
    const inst = lab.instruments.astm;
    const put = (b: Record<string, unknown>) => call(t, "PUT", `/analyzers/instruments/${inst}/connection`, { token: T().LAB_DIRECTOR, body: b });
    assert.equal((await put({ connection: { transport: "TCP_LISTEN", host: "10.20.0.4", port: 5000, framing: "lowlevel", hostQuery: "QUERY" }, credentialRef: "S3cr3t-password" })).body.code, "CREDENTIAL_MUST_BE_REFERENCE");
    assert.equal((await put({ connection: { transport: "TCP_LISTEN", host: "0.0.0.0", port: 5000 } })).body.code, "CONNECTION_WILDCARD_BIND");
    assert.equal((await put({ connection: { transport: "TCP_CONNECT", port: 5000 } })).body.code, "CONNECTION_HOST_REQUIRED");
    const ok = await put({ connection: { transport: "TCP_LISTEN", host: "10.20.0.4", port: 5000, framing: "lowlevel", hostQuery: "QUERY" }, credentialRef: "env://LAB_ASTM_1_PASSWORD" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "device.connection_set", entityId: inst } }));
    await assert.rejects(t.prisma.instrument.update({ where: { id: inst }, data: { credentialRef: "plain-secret" } }), "the database refuses a value too");
    const d = await gwCall(t, "GET", "/analyzers/gateway/devices", { id: gw.id, key: gw.key });
    assert.equal(d.status, 200, JSON.stringify(d.body));
    const dev = d.body.devices.find((x: any) => x.id === inst);
    assert.deepEqual([dev.credentialRef, dev.connection.port], ["env://LAB_ASTM_1_PASSWORD", 5000]);
    assert.ok(!d.body.devices.some((x: any) => x.id === other.instruments.astm), "another organisation's devices never appear");
    // the worklist sends the device's own code when the instrument is mapped
    await call(t, "PUT", `/analyzers/instruments/${inst}/mappings`, { token: T().LAB_DIRECTOR, body: { deviceCode: "GLUC", analyteId: lab.analytes.GLU } });
    const f = await processing();
    const wl = await gwCall(t, "GET", `/analyzers/gateway/worklist?instrumentId=${inst}`, { id: gw.id, key: gw.key });
    const item = wl.body.items.find((i: any) => i.specimenBarcode === f.specimens[0].barcode);
    assert.ok(item, JSON.stringify(wl.body).slice(0, 400));
    assert.deepEqual(item.tests, ["GLUC"]);
    await call(t, "PUT", `/analyzers/instruments/${inst}/mappings`, { token: T().LAB_DIRECTOR, body: { deviceCode: "GLUC", analyteId: lab.analytes.GLU, active: false } });
  });
});
