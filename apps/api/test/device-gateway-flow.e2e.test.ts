import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { validateEvent } from "@kiorly/contracts";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder, qcPass, toProcessing } from "./helpers/app";
import { post } from "./helpers/hmac";
import { consumer } from "./helpers/event-sinks";
import { deviceGatewayOn } from "./helpers/gateway";

const run = promisify(execFile);

/**
 * Real analyzer integration, end to end on a private synthetic stack: order -> analyzer (simulated device) -> REAL Lab Device Gateway agent -> Lab API -> preliminary
 * result -> technologist and medical validation -> signed report -> release -> the ordering Clinic and Kiorex receive it, signed, with the structured value.
 * Failure paths in the same run: a garbled frame (NAK, resent), a duplicate result, an unknown test code, the gateway offline then catching up, a host query
 * answered from the cached worklist while offline. No device, no credential, no deploy.
 */
describe("Lab Device Gateway: order -> analyzer -> result -> validation -> release -> Clinic and Kiorly", () => {
  let t: TestApp, lab: Lab;
  const saved: Record<string, string | undefined> = {};
  const SECRET = "synthetic-clinic-secret-dgw-0001";
  const clinicSink = consumer("clinic", () => SECRET);
  let kx: { webhookSecret: string };
  const kiorexSink = consumer("kiorex", () => kx.webhookSecret);
  let clinic: { id: string; key: string; secret: string };
  const T = () => lab.tokens;

  before(async () => {
    for (const k of ["KIOREX_MODE", "LAB_CLINIC_EVENTS"]) saved[k] = process.env[k];
    process.env.KIOREX_MODE = "real"; process.env.LAB_CLINIC_EVENTS = "on";
    t = await bootApp(); lab = await makeLab(t);
    deviceGatewayOn(t);
    kx = (await call(t, "POST", "/integration-clients", { token: T().OWNER, body: { source: "KIOREX_BOOKING", kiorexBaseUrl: await kiorexSink.listen() } })).body;
    clinic = (await call(t, "POST", "/integration-clients", { token: T().OWNER, body: { source: "KIORLY_CLINIC" } })).body;
    assert.equal((await call(t, "PUT", `/integration-clients/${clinic.id}/callback`, { token: T().OWNER, body: { callbackUrl: `${await clinicSink.listen()}/marketplace/v1/lab-order-documents/events`, callbackKey: "kc_synthetic_dgw", callbackSecret: SECRET } })).status, 200);
  });
  after(async () => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    clinicSink.server.close(); kiorexSink.server.close();
    t.flags.setSnapshot(null); await t.close();
  });

  it("the full flow through the real agent, with every failure path", async () => {
    // devices registered in the Lab admin: the HL7 analyzer is mapped (exclusive), a CSV-exporting analyzer, the ASTM analyzer asks for its orders
    const csvI = (await t.prisma.instrument.create({ data: { orgId: lab.orgId, labId: lab.labId, name: "Synthetic CSV export analyzer", kind: "ANALYZER" } })).id;
    for (const [id, body] of [
      [lab.instruments.astm, { connection: { transport: "TCP_LISTEN", host: "10.20.0.4", port: 5000, framing: "lowlevel", hostQuery: "QUERY" }, credentialRef: "env://LAB_ASTM_1_PASSWORD" }],
      [lab.instruments.hl7, { connection: { transport: "TCP_LISTEN", host: "10.20.0.5", port: 2575 } }],
      [csvI, { connection: { transport: "FOLDER", folder: "/srv/kiorly/exports" }, protocol: "FILE_CSV" }],
    ] as const) assert.equal((await call(t, "PUT", `/analyzers/instruments/${id}/connection`, { token: T().LAB_DIRECTOR, body })).status, 200);
    assert.equal((await call(t, "PUT", `/analyzers/instruments/${lab.instruments.hl7}/mappings`, { token: T().LAB_DIRECTOR, body: { deviceCode: "GLU", analyteId: lab.analytes.GLU, expectedUnit: "mg/dL", measuringLow: 10, measuringHigh: 600 } })).status, 200);
    for (const i of [lab.instruments.astm, lab.instruments.hl7, csvI]) await qcPass(t, lab, i, ["GLU"]);

    // order A comes from the Clinic (signed integration call, clinic-import consent); B..E are walk-in orders
    const placed = await post(t, clinic, "/integration/v1/orders", { sourceRef: "dgw_A", patient: { fullName: "Device Flow Synthetic", phone: "+201000007701", sex: "F", dateOfBirth: "1981-01-01", externalId: "pat_dgw_A" }, testCodes: ["GLU"], identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["KIORLY_CLINIC_IMPORT", "PRINTED"], referringDoctor: { name: "Dr Synthetic", ref: "doc_dgw", phone: "+201000007702" } });
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    const oA = (await call(t, "GET", `/orders/${placed.body.orderId}`, { token: T().RECEPTION })).body;
    const A = { orderId: oA.id as string, order: oA, specimens: oA.specimens.map((s: any) => ({ id: s.id, barcode: s.barcode })) };
    await toProcessing(t, lab, A);
    const [B, C, D, E] = await Promise.all([0, 1, 2, 3].map(async () => { const f = await makeOrder(t, lab, ["GLU"]); await toProcessing(t, lab, f); return f; }));
    const bc = (f: { specimens: { barcode: string }[] }) => f.specimens[0]!.barcode;

    const g = (await call(t, "POST", "/analyzers/gateways", { token: T().LAB_DIRECTOR, body: { labId: lab.labId, name: "Bench gateway (simulated)" } })).body;
    const code = (await call(t, "POST", `/analyzers/gateways/${g.id}/enrolment-codes`, { token: T().LAB_DIRECTOR, body: {} })).body.code;
    const arg = { apiOrigin: t.base, code, astmId: lab.instruments.astm, hl7Id: lab.instruments.hl7, csvId: csvI, a: bc(A), b: bc(B), c: bc(C), d: bc(D), e: bc(E) };
    const { stdout } = await run(process.execPath, [resolve(__dirname, "fixtures/device-gateway-runner.mjs"), JSON.stringify(arg)], { cwd: resolve(__dirname, "../../gateway"), timeout: 90_000, maxBuffer: 4_000_000, env: { ...process.env, NODE_NO_WARNINGS: "1" } });
    const line = stdout.split("\n").find((l) => l.startsWith("RESULT "));
    assert.ok(line, stdout.slice(0, 500));
    const o = JSON.parse(line.slice(7));
    assert.equal(o.error, undefined, o.error);

    // agent side
    assert.equal(o.enrolled, g.id);
    assert.ok(o.devices.includes(lab.instruments.astm) && o.devices.includes(csvI), "the agent downloads its site's registered devices");
    assert.ok(o.hostQuery.some((r: string) => r.startsWith(`O|1|${bc(A)}||^^^GLU`)), `host query answer: ${o.hostQuery.join(" / ")}`);
    assert.equal(o.hostQueryUnknown.at(-1), "L|1|I", "a barcode with no order: no information");
    assert.deepEqual([o.garbled.enq, o.garbled.frames], [6, [21]], "garbled frame: NAK");
    assert.deepEqual(o.resent.frames, [6], "the device resends and it is accepted");
    assert.match(o.dupFirst, /MSA\|AA\|DGB1\|stored/); assert.match(o.dupSecond, /MSA\|AA\|DGB1\|duplicate stored/);
    assert.match(o.unknownCode, /MSA\|AA\|/, "an unknown code is still stored and uploaded; the Lab holds it for a person");
    assert.equal(o.drainedOnline, true);
    assert.match(o.offlineAck, /MSA\|AA\|DGE1\|stored/, "offline: the device is acknowledged from the encrypted local queue");
    assert.equal(o.queuedOffline, true); assert.equal(o.depthWhileOffline, 2); assert.ok(o.retriesWhileOffline > 0);
    assert.equal(o.hostQueryOffline, true, "offline: a host query is answered from the cached worklist");
    assert.equal(o.caughtUp, true, "back online: the queue drains in order");
    assert.equal(o.deadLetters, 0);
    assert.ok(o.refusedWhileDown > 0);

    // Lab side: preliminary results only, one per test, holds for a person
    const res = async (f: { orderId: string }) => t.prisma.result.findMany({ where: { orgId: lab.orgId, orderItem: { orderId: f.orderId } } });
    const [rA] = await res(A);
    assert.deepEqual([Number(String(rA!.valueNumeric)), rA!.status, rA!.source, rA!.autoVerified], [92, "ENTERED", "ANALYZER_ASTM", false]);
    assert.equal((await res(B)).length, 1, "the duplicate message posted nothing more");
    assert.equal((await res(C)).length, 0);
    assert.equal((await t.prisma.unmatchedResult.findFirstOrThrow({ where: { orgId: lab.orgId, specimenBarcode: bc(C) } })).reason, "UNKNOWN_TEST_CODE");
    const [rD] = await res(D);
    assert.deepEqual([Number(String(rD!.valueNumeric)), rD!.source, rD!.status], [101.5, "ANALYZER_FILE", "ENTERED"]);
    assert.equal((await res(E))[0]?.status, "ENTERED", "the result sent while offline arrived after catch-up");
    assert.equal(await t.prisma.analyzerMessage.count({ where: { orgId: lab.orgId, gatewayId: g.id } }), 5, "A, B, C, D, E and nothing twice (the resent ASTM message was stored once; the duplicate was deduplicated at the gateway)");

    // a person validates, signs and releases; the release reaches the ordering Clinic and Kiorex, signed; the Clinic also receives the value
    assert.equal((await call(t, "POST", `/results/${rA!.id}/tech-validate`, { token: T().TECHNOLOGIST, body: {} })).status, 201);
    assert.equal((await call(t, "POST", `/orders/${A.orderId}/medical-validate`, { token: T().AUTHORIZED_SIGNATORY })).status, 201);
    const rep = await call(t, "POST", `/orders/${A.orderId}/reports`, { token: T().AUTHORIZED_SIGNATORY });
    assert.equal(rep.status, 201, JSON.stringify(rep.body));
    assert.equal((await call(t, "POST", `/reports/${rep.body.id}/release`, { token: T().RECEPTION, body: { channels: ["KIORLY_CLINIC_IMPORT"] } })).status, 201);
    const ofA = (s: typeof clinicSink, type: string) => s.applied.filter((e) => e.type === type && e.data.orderId === A.orderId);
    // the app's own dispatcher may be delivering the same rows in parallel: drive the outbox until both consumers have them (bounded)
    for (let i = 0, end = Date.now() + 10_000; Date.now() < end && !(ofA(clinicSink, "LabStructuredResultsShared").length && ofA(kiorexSink, "LabResultReleased").length); i++) {
      await t.outbox.dispatchDue(new Date(Date.now() + 3_600_000 * (i + 1)));
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(ofA(clinicSink, "LabResultReleased").length, 1);
    assert.equal(ofA(kiorexSink, "LabResultReleased").length, 1);
    const st = ofA(clinicSink, "LabStructuredResultsShared")[0]!;
    assert.equal(validateEvent(st.type, st.envelope).valid, true);
    assert.deepEqual(st.data.items.map((x: any) => [x.testCode, x.value]), [["GLU", 92]], "the analyzer's value, unrounded, reaches the ordering doctor");
    assert.equal(st.data.labOrderId, "dgw_A");
  });
});
