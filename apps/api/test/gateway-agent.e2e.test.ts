import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { DEVICE_GATEWAY_GATE, deviceGatewayOn, gwCall } from "./helpers/gateway";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder, toProcessing } from "./helpers/app";

const run = promisify(execFile);
const hl7 = (barcode: string, id: string, value: number) => `MSH|^~\\&|SimAnalyzer|LAB|KIORLY|LAB|20261120101500||ORU^R01|${id}|P|2.5\rOBR|1||${barcode}|GLU\rOBX|1|NM|GLU^Glucose||${value}|mg/dL|70-100|N|||F\r`;

/** L-P0-4 follow-up: enrolment codes and the worklist endpoint, then the REAL gateway agent (apps/gateway) against the REAL API (no stub). */
describe("gateway enrolment, worklist, and the real agent against the real API", () => {
  let t: TestApp;
  let lab: Lab;
  const T = () => lab.tokens;
  const H = (id: string, key: string) => ({ "x-gateway-id": id, "x-gateway-key": key });
  const enrolPost = (code: unknown) => call(t, "POST", "/analyzers/gateway/enrol", { body: { code } });
  before(async () => { t = await bootApp(); lab = await makeLab(t); deviceGatewayOn(t); });
  after(async () => { t.flags.setSnapshot(null); await t.close(); });

  const newGateway = async (l = lab, name = "Bench gateway") => (await call(t, "POST", "/analyzers/gateways", { token: l.tokens.LAB_DIRECTOR, body: { labId: l.labId, name } })).body as { id: string; key: string };
  const newCode = async (gid: string, l = lab, minutes?: number) => (await call(t, "POST", `/analyzers/gateways/${gid}/enrolment-codes`, { token: l.tokens.LAB_DIRECTOR, body: minutes ? { minutes } : {} })).body as { id: string; code: string; expiresAt: string };

  it("a staff member with instruments.manage issues a code (shown once, only a hash stored); the agent redeems it once for a new key, the old key stops working", async () => {
    const g = await newGateway();
    assert.equal((await call(t, "POST", `/analyzers/gateways/${g.id}/enrolment-codes`, { token: T().RECEPTION, body: {} })).status, 403);
    const c = await call(t, "POST", `/analyzers/gateways/${g.id}/enrolment-codes`, { token: T().LAB_DIRECTOR, body: {} });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.match(c.body.code, /^kxe_/); assert.equal(c.body.codeShownOnce, true);
    const row = await t.prisma.gatewayEnrolmentCode.findUniqueOrThrow({ where: { id: c.body.id } });
    assert.ok(!JSON.stringify(row).includes(c.body.code), "the code is not stored");
    const list = await call(t, "GET", `/analyzers/gateways/${g.id}/enrolment-codes`, { token: T().LAB_DIRECTOR });
    assert.ok(!JSON.stringify(list.body).includes(c.body.code), "never listed again"); assert.equal(list.body[0].status, "PENDING");
    // a wrong or malformed code: the same generic refusal
    for (const bad of ["kxe_nope-nope-nope", "short", 12345 as unknown]) { const r = await enrolPost(bad); assert.ok([401, 400].includes(r.status)); if (r.status === 401) assert.equal(r.body.code, "ENROL_CODE_INVALID"); }
    const ok = await enrolPost(c.body.code);
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.gatewayId, g.id); assert.match(ok.body.key, /^kxg_/); assert.ok(new Date(ok.body.expiresAt).getTime() > Date.now());
    assert.deepEqual(ok.body.instruments.map((i: any) => i.id).sort(), Object.values(lab.instruments).sort());
    assert.ok(ok.body.instruments.every((i: any) => i.name), "instrument names are returned");
    assert.equal((await gwCall(t, "POST", "/analyzers/gateway/heartbeat", { id: g.id, key: ok.body.key })).body.ok, true);
    assert.equal((await gwCall(t, "POST", "/analyzers/gateway/heartbeat", { id: g.id, key: g.key })).status, 401, "the key shown at creation no longer works");
    assert.equal((await enrolPost(c.body.code)).status, 401, "single use");
    assert.equal((await call(t, "GET", `/analyzers/gateways/${g.id}/enrolment-codes`, { token: T().LAB_DIRECTOR })).body[0].status, "USED");
    const audit = await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "gateway.enrol", entityId: g.id } });
    assert.ok(audit); assert.ok(!JSON.stringify(audit).includes(c.body.code) && !JSON.stringify(audit).includes(ok.body.key), "no secret in the audit trail");
  });

  it("expired, revoked and racing codes; a revoked gateway cannot enrol or get codes; another organisation sees nothing", async () => {
    const g = await newGateway();
    const expired = await newCode(g.id);
    await t.prisma.gatewayEnrolmentCode.update({ where: { id: expired.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await enrolPost(expired.code)).status, 401);
    const revoked = await newCode(g.id);
    assert.equal((await call(t, "POST", `/analyzers/gateways/${g.id}/enrolment-codes/${revoked.id}/revoke`, { token: T().LAB_DIRECTOR })).body.status, "REVOKED");
    assert.equal((await enrolPost(revoked.code)).status, 401);
    const race = await newCode(g.id);
    const rs = await Promise.all([enrolPost(race.code), enrolPost(race.code), enrolPost(race.code)]);
    assert.equal(rs.filter((r) => r.status === 201).length, 1, JSON.stringify(rs.map((r) => r.status)));
    assert.equal((await call(t, "POST", `/analyzers/gateways/${g.id}/enrolment-codes/${race.id}/revoke`, { token: T().LAB_DIRECTOR })).status, 409, "a used code cannot be revoked");
    // another organisation: 404, and cannot revoke a foreign code
    const other = await makeLab(t);
    assert.equal((await call(t, "POST", `/analyzers/gateways/${g.id}/enrolment-codes`, { token: other.tokens.LAB_DIRECTOR, body: {} })).status, 404);
    const pending = await newCode(g.id);
    assert.equal((await call(t, "POST", `/analyzers/gateways/${g.id}/enrolment-codes/${pending.id}/revoke`, { token: other.tokens.LAB_DIRECTOR })).status, 404);
    // revoking the gateway revokes its pending codes and blocks the rest
    await call(t, "POST", `/analyzers/gateways/${g.id}/revoke`, { token: T().LAB_DIRECTOR });
    assert.equal((await enrolPost(pending.code)).status, 401);
    assert.equal((await call(t, "GET", `/analyzers/gateways/${g.id}/enrolment-codes`, { token: T().LAB_DIRECTOR })).body.find((c: any) => c.id === pending.id).status, "REVOKED");
    assert.equal((await call(t, "POST", `/analyzers/gateways/${g.id}/enrolment-codes`, { token: T().LAB_DIRECTOR, body: {} })).status, 409);
  });

  it("with lab.analyzer_interfaces OFF the code is refused and stays unused", async () => {
    const g = await newGateway(); const c = await newCode(g.id);
    t.flags.setSnapshot({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: [DEVICE_GATEWAY_GATE, { key: "lab.analyzer_interfaces", values: { global: "OFF" } }] as never });
    try {
      const r = await enrolPost(c.code);
      assert.equal(r.status, 403); assert.equal(r.body.code, "FEATURE_DISABLED");
    } finally { deviceGatewayOn(t); }
    assert.equal((await t.prisma.gatewayEnrolmentCode.findUniqueOrThrow({ where: { id: c.id } })).usedAt, null);
    assert.equal((await enrolPost(c.code)).status, 201);
  });

  it("worklist: only received specimens of the gateway's site with tests still to run, opaque patient reference, no PHI; scoped by credential, site and organisation", async () => {
    const g = await newGateway(); const gw = { id: g.id, key: g.key };
    const wl = (instrumentId: string | undefined, h = H(gw.id, gw.key)) => gwCall(t, "GET", `/analyzers/gateway/worklist${instrumentId ? `?instrumentId=${instrumentId}` : ""}`, { id: h["x-gateway-id"], key: h["x-gateway-key"] });
    const received = await makeOrder(t, lab, ["GLU"]); await toProcessing(t, lab, received);
    const stat = await makeOrder(t, lab, ["GLU", "CBC"], { priority: "STAT" }); await toProcessing(t, lab, stat);
    const notCollected = await makeOrder(t, lab, ["GLU"]);
    const r = await wl(lab.instruments.hl7);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const byCode = new Map<string, any>(r.body.items.map((i: any) => [i.specimenBarcode, i]));
    assert.ok(byCode.has(received.specimens[0].barcode)); for (const sp of stat.specimens) assert.ok(byCode.has(sp.barcode));
    assert.ok(!byCode.has(notCollected.specimens[0].barcode), "a specimen not yet received is not offered");
    { const tt = stat.specimens.flatMap((sp) => byCode.get(sp.barcode).tests); for (const c of ["GLU", "HB", "WBC"]) assert.ok(tt.includes(c), `${c} in ${tt}`); }
    assert.ok(stat.specimens.every((sp) => byCode.get(sp.barcode).priority === "STAT")); assert.equal(byCode.get(received.specimens[0].barcode).priority, "ROUTINE");
    assert.match(byCode.get(received.specimens[0].barcode).patientRef, /^pt_[0-9a-f]{20}$/);
    const text = JSON.stringify(r.body);
    for (const phi of ["Amira", "+201000000111", "1990-05-10"]) assert.ok(!text.includes(phi), `no ${phi} in a worklist`);
    // the same patient has the same opaque reference; it is not the internal id
    const pid = (await t.prisma.labOrder.findUniqueOrThrow({ where: { id: received.orderId } })).patientId;
    assert.ok(!text.includes(pid));
    // a result arrives: that test leaves the worklist
    const ing = await gwCall(t, "POST", "/analyzers/gateway/ingest", { id: gw.id, key: gw.key, body: { instrumentId: lab.instruments.hl7, payload: hl7(received.specimens[0].barcode, "W1", 90) } });
    assert.equal(ing.body.accepted, 1, JSON.stringify(ing.body));
    assert.ok(!(await wl(lab.instruments.hl7)).body.items.some((i: any) => i.specimenBarcode === received.specimens[0].barcode));
    // read-only: asking changes nothing
    const before = await t.prisma.result.count({ where: { orgId: lab.orgId } }); await wl(lab.instruments.hl7);
    assert.equal(await t.prisma.result.count({ where: { orgId: lab.orgId } }), before);
    // refusals
    assert.equal((await wl(undefined)).status, 400);
    assert.equal((await wl(lab.instruments.hl7, H(gw.id, "kxg_wrong"))).status, 401);
    assert.equal((await call(t, "GET", `/analyzers/gateway/worklist?instrumentId=${lab.instruments.hl7}`)).status, 401, "no credential at all");
    const other = await makeLab(t);
    assert.equal((await wl(other.instruments.hl7)).status, 404, "an instrument of another organisation is invisible");
    const lab2 = await t.prisma.lab.create({ data: { orgId: lab.orgId, name: "Second site", code: "L2" } });
    const inst2 = await t.prisma.instrument.create({ data: { orgId: lab.orgId, labId: lab2.id, name: "Other site analyzer", kind: "ANALYZER", protocol: "HL7_V2" } });
    const wrongSite = await wl(inst2.id); assert.equal(wrongSite.status, 400); assert.equal(wrongSite.body.code, "INSTRUMENT_NOT_AT_GATEWAY_SITE");
    // revoked gateway: nothing
    await call(t, "POST", `/analyzers/gateways/${g.id}/revoke`, { token: T().LAB_DIRECTOR });
    assert.equal((await wl(lab.instruments.hl7)).status, 401);
  });

  it("the REAL gateway agent enrols with a code, downloads the worklist, receives an HL7 result from a simulated device over MLLP, uploads it to the real API, and the order leaves the worklist", async () => {
    const g = await newGateway(lab, "Real agent");
    const code = await newCode(g.id);
    const f = await makeOrder(t, lab, ["GLU"]); await toProcessing(t, lab, f);
    const barcode = f.specimens[0].barcode;
    const arg = { baseUrl: `${t.base}/api/v1`, code: code.code, instrumentId: lab.instruments.hl7, barcode, payload: hl7(barcode, "REAL1", 97) };
    const { stdout } = await run(process.execPath, [resolve(__dirname, "fixtures/gateway-agent-runner.mjs"), JSON.stringify(arg)], { cwd: resolve(__dirname, "../../gateway"), timeout: 60_000, maxBuffer: 4_000_000, env: { ...process.env, NODE_NO_WARNINGS: "1" } });
    const line = stdout.split("\n").find((l) => l.startsWith("RESULT "));
    assert.ok(line, `runner output: ${stdout.slice(0, 500)}`);
    const o = JSON.parse(line.slice(7));
    assert.equal(o.error, undefined, o.error);
    assert.equal(o.enrolled.gatewayId, g.id); assert.equal(o.enrolled.instruments, 3);
    assert.equal(o.credentialStored, true); assert.equal(o.heartbeat, "ok");
    assert.ok(o.worklistBefore >= 1); assert.deepEqual(o.lookupBefore.tests, ["GLU"]); assert.equal(o.lookupBefore.specimenBarcode, barcode);
    assert.match(o.deviceAck, /MSA\|AA\|REAL1/);
    assert.equal(o.drained, true, JSON.stringify(o)); assert.equal(o.uploaded, 1);
    assert.equal(o.lookupAfter, null, "the specimen is no longer on the worklist once its result is in");
    const res = await t.prisma.result.findFirstOrThrow({ where: { orgId: lab.orgId, specimenId: f.specimens[0].id } });
    assert.equal(res.status, "ENTERED"); assert.equal(Number(res.valueNumeric), 97);
    const msg = await t.prisma.analyzerMessage.findFirstOrThrow({ where: { orgId: lab.orgId, instrumentId: lab.instruments.hl7, id: res.analyzerMessageId! } });
    assert.ok(msg);
    assert.ok((await t.prisma.labGateway.findUniqueOrThrow({ where: { id: g.id } })).lastSeenAt);
    assert.equal((await t.prisma.gatewayEnrolmentCode.findUniqueOrThrow({ where: { id: code.id } })).usedAt != null, true);
  });
});
