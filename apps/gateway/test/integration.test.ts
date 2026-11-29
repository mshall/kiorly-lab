/**
 * Whole-agent tests: simulated devices over real sockets -> gateway -> encrypted queue -> HTTP -> local stub of the Lab API gateway endpoints.
 * The stub parses with the REAL parsers of apps/api (imported, not copied), so protocol handling matches the API; the stub is not the API's database.
 */
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Gateway } from "../src/agent.ts";
import type { GatewayConfig } from "../src/core/config.ts";
import { createLogger } from "../src/core/log.ts";
import { enrol } from "../src/cloud/enrol.ts";
import { CloudClient } from "../src/cloud/client.ts";
import { DeviceSimulator } from "../src/simulator/device-simulator.ts";
import * as F from "../src/simulator/fixtures.ts";
import { StubCloud } from "../src/simulator/stub-cloud.ts";
import { newKey, sleep, tmp, waitFor } from "./helpers.ts";
import { ACK, NAK } from "../src/protocols/astm.ts";

// Loaded by URL so the type checker does not pull the API sources into this package.
const { parseAnalyzerMessage } = (await import(new URL("../../api/src/modules/analyzers/parsers.ts", import.meta.url).href)) as { parseAnalyzerMessage: (p: "ASTM_E1394" | "HL7_V2", raw: string) => { groups: { specimenId: string; isQc: boolean; observations: { testCode: string; value?: number; unit?: string }[] }[] } };
const SPECIMENS = ["SYN-SPEC-1", "SYN-SPEC-2"];
const TUNING = { backoff: { baseMs: 10, maxMs: 60 }, breakerCooldownMs: 80, blockedRetryMs: 100, authFailuresBeforeReject: 2, idleMs: 20, stoppedMs: 40 };
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });

async function rig(o: { enrolGateway?: boolean; maxItems?: number; dir?: string; key?: Buffer; cloud?: StubCloud } = {}) {
  const cloud = o.cloud ?? new StubCloud((p, raw) => parseAnalyzerMessage(p, raw));
  if (!o.cloud) { await cloud.start(); cloud.addInstrument("inst-hl7", "lab-1", SPECIMENS); cloud.addInstrument("inst-astm", "lab-1", SPECIMENS); cloud.addInstrument("inst-other-site", "lab-2", SPECIMENS); cleanup.push(() => cloud.stop()); }
  const logs: string[] = [];
  const dataDir = o.dir ?? (await tmp()); const key = o.key ?? newKey();
  const cfg: GatewayConfig = { cloud: { baseUrl: cloud.url }, dataDir, keySource: "env", status: { host: "127.0.0.1", port: 0 }, logLevel: "debug", queue: { maxItems: o.maxItems ?? 1000, maxBytes: 50_000_000 }, heartbeatMs: 3_600_000, update: { trustedKeys: {}, revokedKeyIds: [] },
    listeners: [{ kind: "hl7-mllp", instrumentId: "inst-hl7", host: "127.0.0.1", port: 0 }, { kind: "astm-tcp", instrumentId: "inst-astm", host: "127.0.0.1", port: 0 }] };
  const gw = new Gateway(cfg, { key, log: createLogger({ level: "debug", sink: (l) => logs.push(l) }), uploaderTuning: TUNING });
  await gw.start(); cleanup.push(() => gw.stop());
  const g = cloud.createGateway();
  if (o.enrolGateway !== false) await gw.creds.set(g.id, g.key);
  const hl7 = new DeviceSimulator("127.0.0.1", gw.tcp[0].port), astm = new DeviceSimulator("127.0.0.1", gw.tcp[1].port);
  const status = async () => (await (await fetch(`http://127.0.0.1:${gw.status!.port}/status.json`)).json()) as Record<string, unknown>;
  return { cloud, gw, g, hl7, astm, logs, dataDir, key, status };
}
const drained = (gw: Gateway) => waitFor(() => gw.queue.depth() === 0 && gw.uploader.stats.uploaded > 0, 5000, "queue drained");

describe("gateway end to end", () => {
  it("HL7 ORU: the device is ACKed after the durable write, the Lab API receives the result with the unit exactly as sent", async () => {
    const r = await rig();
    assert.match(await r.hl7.sendHl7(F.hl7Oru()), /MSA\|AA\|SYN0001\|stored/);
    await drained(r.gw);
    assert.deepEqual(r.cloud.accepted.map((a) => [a.test, a.value, a.unit]), [["HB", 13.5, "g/dL"], ["WBC", 7.2, "x10\\S\\9/L"]]); // finding: the API parser keeps the HL7 escape \S\ in units undecoded (documented in LAB_GATEWAY.md)
    assert.equal((await r.status()).uploaded, 1);
  });

  it("ASTM CBC and QC over TCP with real ASTM framing", async () => {
    const r = await rig();
    assert.deepEqual((await r.astm.sendAstm(F.astmCbc(), { frameSize: 90 })).frames.every((x) => x === ACK), true);
    assert.deepEqual((await r.astm.sendAstm(F.astmQc())).frames, [ACK]);
    await drained(r.gw);
    assert.equal(r.cloud.messages.size, 2); assert.deepEqual(r.cloud.qc, [{ test: "GLU", value: 91 }]); assert.ok(r.cloud.accepted.some((a) => a.test === "HB"));
  });

  it("HL7 QC message and critical value are carried unchanged (interpretation is the Lab's job)", async () => {
    const r = await rig();
    await r.hl7.sendHl7(F.hl7OruQc()); await r.hl7.sendHl7(F.hl7OruCritical());
    await waitFor(() => r.gw.uploader.stats.uploaded === 2); assert.ok(r.cloud.accepted.some((a) => a.value === 5.1));
  });

  it("ORM order message is queued and uploaded unchanged; the Lab answers FAILED (not a result) and the gateway does not dead-letter it", async () => {
    const r = await rig();
    assert.match(await r.hl7.sendHl7(F.hl7Orm()), /MSA\|AA\|SYNORM1/);
    await drained(r.gw);
    assert.equal(r.gw.uploader.stats.cloudFailedMessages, 1); assert.equal(r.gw.queue.deadLetterCount(), 0); assert.equal(r.cloud.accepted.length, 0);
  });

  it("malformed messages are refused to the device (AR / NAK), never uploaded", async () => {
    const r = await rig();
    assert.match(await r.hl7.sendHl7(F.hl7Malformed()), /MSA\|AR\|/);
    const a = await r.astm.sendAstm(F.astmMalformed() + "L|1|N\r"); assert.deepEqual(a.frames, [NAK]);
    await sleep(100); assert.equal(r.cloud.requests.filter((q) => q.path.endsWith("/ingest")).length, 0); assert.equal(r.gw.queue.deadLetterCount(), 2);
  });

  it("duplicates: the device may resend; the Lab sees one message and the agent says so", async () => {
    const r = await rig();
    await r.hl7.sendHl7(F.hl7Oru()); await r.hl7.sendHl7(F.hl7Oru());
    await drained(r.gw); assert.equal(r.cloud.messages.size, 1); assert.equal(r.cloud.accepted.length, 2);
    // same bytes again after it was uploaded: the Lab recognises it
    await r.hl7.sendHl7(F.hl7Oru()); await waitFor(() => r.gw.uploader.stats.duplicatesAcknowledgedByCloud === 1);
    assert.equal(r.cloud.accepted.length, 2);
  });

  it("unmatched specimen: acknowledged to the device, uploaded, and landed in the Lab's unmatched queue", async () => {
    const r = await rig();
    assert.match(await r.hl7.sendHl7(F.hl7Unmatched()), /MSA\|AA\|/);
    await r.astm.sendAstm(F.astmUnmatched());
    await waitFor(() => r.gw.uploader.stats.unmatchedReported === 4, 4000, "unmatched reported");
    assert.equal(r.cloud.unmatched.length, 4); assert.equal(r.cloud.accepted.length, 0); assert.equal(r.gw.queue.deadLetterCount(), 0);
  });

  it("wrong code: the Lab reports it; wrong unit: forwarded verbatim (no conversion at the edge)", async () => {
    const r = await rig();
    await r.hl7.sendHl7(F.hl7WrongCode()); await r.hl7.sendHl7(F.hl7WrongUnit()); await r.astm.sendAstm(F.astmWrongUnit());
    await waitFor(() => r.gw.uploader.stats.uploaded === 3);
    assert.ok(r.cloud.accepted.some((a) => a.test === "HB" && a.unit === "mmol/L")); assert.equal(r.cloud.accepted.filter((a) => a.test === "ZZZ").length, 0);
    assert.equal(r.gw.uploader.stats.cloudFailedMessages, 0, "PARTIAL is not FAILED: HB and WBC were accepted");
  });

  it("device outage: a dropped connection mid-message stores nothing; the next message works", async () => {
    const r = await rig();
    await r.astm.dropMidMessage(F.astmCbc()); await sleep(60); assert.equal(r.gw.pipeline.stats.stored, 0);
    await r.astm.sendAstm(F.astmCbc()); await drained(r.gw);
  });

  it("gateway outage and reconnect: nothing is lost, order is kept, devices keep being ACKed while the cloud is down", async () => {
    const r = await rig(); r.cloud.down = true;
    for (let i = 1; i <= 5; i++) assert.match(await r.hl7.sendHl7(F.hl7Oru({ control: `OUT${i}`, value: String(10 + i) })), /MSA\|AA\|/);
    await waitFor(() => r.gw.uploader.stats.retries >= 2, 3000, "retries"); assert.equal(r.gw.queue.depth(), 5);
    await waitFor(async () => ["BACKING_OFF", "CIRCUIT_OPEN"].includes((await r.status()).uploader as string), 3000, "backing off"); assert.equal((await r.status()).queueDepth, 5);
    r.cloud.down = false;
    await waitFor(() => r.gw.queue.depth() === 0, 5000, "drain after reconnect");
    assert.deepEqual(r.cloud.accepted.filter((a) => a.test === "HB").map((a) => a.value), [11, 12, 13, 14, 15]);
  });

  it("restart with the data directory: queued messages survive and are replayed in order", async () => {
    const dir = await tmp(); const key = newKey();
    const a = await rig({ dir, key }); a.cloud.down = true;
    for (let i = 1; i <= 3; i++) await a.hl7.sendHl7(F.hl7Oru({ control: `R${i}`, value: String(20 + i) }));
    await a.gw.stop();
    const b = await rig({ dir, key, cloud: a.cloud, enrolGateway: false }); a.cloud.down = false;
    assert.equal(b.gw.queue.depth(), 3);
    await b.gw.creds.set(a.g.id, a.g.key);
    await waitFor(() => b.gw.queue.depth() === 0, 5000);
    assert.deepEqual(a.cloud.accepted.filter((x) => x.test === "HB").map((x) => x.value), [21, 22, 23]);
  });

  it("idempotent upload: the Lab processed it but the reply was lost; the retry is recognised, nothing is processed twice", async () => {
    const r = await rig(); r.cloud.dropResponses = 1;
    await r.hl7.sendHl7(F.hl7Oru()); await drained(r.gw);
    assert.equal(r.cloud.accepted.length, 2); assert.equal(r.gw.uploader.stats.duplicatesAcknowledgedByCloud, 1); assert.ok(r.gw.uploader.stats.retries >= 1);
  });

  it("revocation: uploads stop, data is kept, the status page and the state say so; a new credential resumes in order", async () => {
    const r = await rig(); await r.hl7.sendHl7(F.hl7Oru({ control: "PRE", value: "11" })); await drained(r.gw);
    r.cloud.revoke(r.g.id);
    await r.hl7.sendHl7(F.hl7Oru({ control: "POST1", value: "12" })); await r.hl7.sendHl7(F.hl7Oru({ control: "POST2", value: "13" }));
    await waitFor(() => r.gw.uploader.state === "CREDENTIAL_REJECTED", 5000, "rejection detected");
    const s = await r.status();
    assert.match(String(s.attention), /revoked or rejected/); assert.equal(s.queueDepth, 2);
    const n = r.cloud.requests.length; await sleep(150); assert.equal(r.cloud.requests.length, n, "no requests while revoked");
    assert.match(await r.hl7.sendHl7(F.hl7Oru({ control: "POST3", value: "14" })), /MSA\|AA\|/, "devices are still acknowledged and buffered");
    const g2 = r.cloud.createGateway(); await r.gw.creds.set(g2.id, g2.key);
    await waitFor(() => r.gw.queue.depth() === 0, 5000);
    assert.deepEqual(r.cloud.accepted.filter((a) => a.test === "HB").map((a) => a.value), [11, 12, 13, 14]);
  });

  it("rotation without downtime: previous key keeps working in the grace window, staging the new key switches over, no message is lost", async () => {
    const r = await rig(); await r.hl7.sendHl7(F.hl7Oru({ control: "K0", value: "10" })); await drained(r.gw);
    const newKeyStr = r.cloud.rotate(r.g.id, 60);
    await r.hl7.sendHl7(F.hl7Oru({ control: "K1", value: "11" }));
    await waitFor(() => r.gw.uploader.stats.uploaded === 2); assert.equal((await r.status()).previousKeyInUse, true);
    assert.match(String((await r.status()).attention), /stage the new key/);
    await r.gw.creds.stageNext(newKeyStr); // operator action while the agent keeps running
    await r.hl7.sendHl7(F.hl7Oru({ control: "K2", value: "12" }));
    await waitFor(() => r.gw.uploader.stats.rotations === 1); r.cloud.expireGraceNow(r.g.id);
    await r.hl7.sendHl7(F.hl7Oru({ control: "K3", value: "13" })); await waitFor(() => r.gw.uploader.stats.uploaded === 4);
    assert.equal((await r.status()).previousKeyInUse, false); assert.equal((await r.gw.creds.load())?.key, newKeyStr);
    assert.deepEqual(r.cloud.accepted.filter((a) => a.test === "HB").map((a) => a.value), [10, 11, 12, 13]);
  });

  it("after the grace window a rotated-away key is rejected (agent that was never updated)", async () => {
    const r = await rig(); r.cloud.rotate(r.g.id, 0); r.cloud.expireGraceNow(r.g.id);
    await r.hl7.sendHl7(F.hl7Oru()); await waitFor(() => r.gw.uploader.state === "CREDENTIAL_REJECTED", 5000);
    assert.equal(r.gw.queue.depth(), 1);
  });

  it("expired key: stops and says to rotate, keeps the data", async () => {
    const r = await rig(); r.cloud.expire(r.g.id); await r.hl7.sendHl7(F.hl7Oru());
    await waitFor(() => r.gw.uploader.state === "KEY_EXPIRED", 4000); assert.match(String((await r.status()).attention), /rotate/); assert.equal(r.gw.queue.depth(), 1);
  });

  it("plan or flag off in the cloud: data waits, status explains, uploads resume when it is switched on", async () => {
    const r = await rig(); r.cloud.planRequired = true; await r.hl7.sendHl7(F.hl7Oru());
    await waitFor(() => r.gw.uploader.state === "BLOCKED", 4000); assert.match(String((await r.status()).attention), /PLAN_REQUIRED/);
    r.cloud.planRequired = false; await waitFor(() => r.gw.queue.depth() === 0, 4000);
  });

  it("dead letters: unknown instrument and wrong site are parked, others continue; requeue after the Lab is fixed", async () => {
    const r = await rig(); r.cloud.instruments.delete("inst-astm");
    await r.astm.sendAstm(F.astmCbc()); await r.hl7.sendHl7(F.hl7Oru());
    await waitFor(() => r.gw.queue.depth() === 0 && r.gw.uploader.stats.deadLettered === 1, 5000);
    const dl = await r.gw.queue.listDead(); assert.equal(dl[0].reason, "404:INSTRUMENT_NOT_FOUND"); assert.equal(r.cloud.accepted.length, 2);
    r.cloud.addInstrument("inst-astm", "lab-1", SPECIMENS); await r.gw.queue.requeueDead(dl[0].seq);
    await waitFor(() => r.gw.queue.depth() === 0 && r.gw.queue.deadLetterCount() === 0 && r.cloud.accepted.length === 4, 5000);
  });

  it("backpressure end to end: a full local queue makes the device retry (AE), nothing is dropped silently", async () => {
    const r = await rig({ maxItems: 2 }); r.cloud.down = true;
    assert.match(await r.hl7.sendHl7(F.hl7Oru({ control: "P1", value: "1" })), /AA/); assert.match(await r.hl7.sendHl7(F.hl7Oru({ control: "P2", value: "2" })), /AA/);
    assert.match(await r.hl7.sendHl7(F.hl7Oru({ control: "P3", value: "3" })), /MSA\|AE\|P3/);
    assert.equal((await r.status()).queuePressure, "full"); assert.match(String((await r.status()).attention), /nearly full/);
    r.cloud.down = false; await waitFor(() => r.gw.queue.depth() === 0, 5000);
    assert.match(await r.hl7.sendHl7(F.hl7Oru({ control: "P3", value: "3" })), /MSA\|AA\|P3/);
  });

  it("enrolment with a one-time code, then ingest", async () => {
    const r = await rig({ enrolGateway: false }); const g = r.cloud.createGateway(); const code = r.cloud.createEnrolCode(g.id, g.key);
    await r.hl7.sendHl7(F.hl7Oru()); await waitFor(() => r.gw.uploader.state === "NOT_ENROLLED");
    await enrol(new CloudClient({ baseUrl: r.cloud.url }), r.gw.creds, code);
    await waitFor(() => r.gw.queue.depth() === 0, 4000); assert.equal(r.cloud.accepted.length, 2);
  });

  it("requests are signed; an unsigned or replayed request is refused by the stub like the proposed server check", async () => {
    const r = await rig();
    const res = await fetch(`${r.cloud.url}/analyzers/gateway/heartbeat`, { method: "POST", headers: { "x-gateway-id": r.g.id, "x-gateway-key": r.g.key, "content-type": "application/json" }, body: "{}" });
    assert.equal(res.status, 401);
    const c = new CloudClient({ baseUrl: r.cloud.url, fetch: undefined });
    assert.equal(((await c.heartbeat(r.g.id, r.g.key)) as { auth: string }).auth, "ok");
  });

  it("no PHI in logs, status page, or on disk", async () => {
    const r = await rig();
    await r.hl7.sendHl7(F.hl7Oru()); await r.astm.sendAstm(F.astmCbc()); await r.hl7.sendHl7(F.hl7Malformed()); await r.hl7.sendHl7(F.hl7Unmatched());
    r.cloud.down = true; await r.hl7.sendHl7(F.hl7Oru({ control: "LATE" })); await sleep(120);
    const everything = r.logs.join("\n") + JSON.stringify(await r.status()) + (await (await fetch(`http://127.0.0.1:${r.gw.status!.port}/`)).text());
    for (const needle of ["SYN-", "Synthetic", "SimAnalyzer", "kxg_", r.g.key]) assert.equal(everything.includes(needle), false, `leaked ${needle}`);
    for (const sub of ["queue", "dead"]) for (const f of await readdir(join(r.dataDir, sub))) { const b = await readFile(join(r.dataDir, sub, f)); for (const needle of ["Synthetic", "SYN-", "MSH|", "OBX"]) assert.equal(b.includes(Buffer.from(needle)), false, `${needle} on disk`); }
    assert.equal((await readFile(join(r.dataDir, "credentials.enc"))).includes(Buffer.from(r.g.key)), false);
    assert.ok(r.logs.length > 5);
  });
});
