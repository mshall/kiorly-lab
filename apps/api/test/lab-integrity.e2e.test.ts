import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder, qcPass, toProcessing } from "./helpers/app";
import { AnalyzerIngestService } from "../src/modules/analyzers/analyzer-ingest.service";

/** V4.2: invariants that must hold under concurrency and after a crash. Real PostgreSQL, synthetic data. */
describe("lab integrity: one current result, replayed analyzer messages, auto-verification approval", () => {
  let t: TestApp, lab: Lab;
  const T = () => lab.tokens;
  const ready = async (codes = ["GLU"]) => { const f = await makeOrder(t, lab, codes); await toProcessing(t, lab, f); return f; };
  const results = (orderId: string) => t.prisma.result.findMany({ where: { orgId: lab.orgId, orderItem: { orderId } } });
  const specimen = async (orderId: string) => t.prisma.specimen.findFirstOrThrow({ where: { orderId } });
  const ingest = (orgId: string, instrumentId: string, raw: string) => t.app.get(AnalyzerIngestService).ingest(orgId, instrumentId, raw);
  const hl7 = (barcode: string, value: number, id: string) => `MSH|^~\\&|SimAnalyzer|LAB|KIORLY|LAB|20261209101500||ORU^R01|${id}|P|2.5.1\rOBR|1||${barcode}|PANEL\rOBX|1|NM|GLU^Glucose||${value}|mg/dL|70-100|N|||F\r`;

  before(async () => { t = await bootApp(); lab = await makeLab(t); await qcPass(t, lab, lab.instruments.hl7, ["GLU"]); await qcPass(t, lab, lab.instruments.bench, ["GLU"]); });
  after(async () => { await t.close(); });

  it("parallel manual entries for one item and analyte leave exactly one current result; the rest are told it exists", async () => {
    const f = await ready();
    const item = await t.prisma.orderItem.findFirstOrThrow({ where: { orderId: f.orderId } });
    const body = { orderItemId: item.id, analyteId: lab.analytes.GLU, instrumentId: lab.instruments.bench, value: 90 };
    const rs = await Promise.all(Array.from({ length: 6 }, () => call(t, "POST", "/results", { token: T().TECHNOLOGIST, body })));
    assert.equal(rs.filter((r) => r.status === 201).length, 1, JSON.stringify(rs.map((r) => [r.status, r.body.code])));
    assert.deepEqual([...new Set(rs.filter((r) => r.status !== 201).map((r) => r.body.code))], ["RESULT_EXISTS"]);
    assert.equal((await results(f.orderId)).length, 1);
  });

  it("the database itself refuses a second current result", async () => {
    const f = await ready();
    const item = await t.prisma.orderItem.findFirstOrThrow({ where: { orderId: f.orderId } });
    const first = await call(t, "POST", "/results", { token: T().TECHNOLOGIST, body: { orderItemId: item.id, analyteId: lab.analytes.GLU, instrumentId: lab.instruments.bench, value: 90 } });
    const row = await t.prisma.result.findUniqueOrThrow({ where: { id: first.body.id } });
    const { id, ...copy } = row;
    await assert.rejects(t.prisma.result.create({ data: copy as never }), (e: { code?: string }) => e.code === "P2002");
  });

  it("an analyzer message interrupted before it finished is processed on the next retry, not swallowed as a duplicate", async () => {
    const f = await ready();
    const sp = await specimen(f.orderId);
    const payload = hl7(sp.barcode, 91, "CRASH1");
    const first = await ingest(lab.orgId, lab.instruments.hl7, payload);
    assert.equal(first.accepted, 1);
    // simulate a crash between storing the message and finishing it: no result, no processedAt, a claim that is still fresh
    await t.prisma.result.deleteMany({ where: { analyzerMessageId: first.messageId } });
    await t.prisma.analyzerMessage.update({ where: { id: first.messageId }, data: { processedAt: null, claimedAt: new Date() } });
    const busy = await ingest(lab.orgId, lab.instruments.hl7, payload);
    assert.deepEqual([busy.accepted, busy.errors[0]?.code], [0, "MESSAGE_IN_PROGRESS"]);
    assert.match(busy.ack, /MSA\|A[ER]/, "a device is told to send it again");
    await t.prisma.analyzerMessage.update({ where: { id: first.messageId }, data: { claimedAt: new Date(Date.now() - 5 * 60_000) } });
    const rs = await Promise.all([1, 2, 3].map(() => ingest(lab.orgId, lab.instruments.hl7, payload)));
    assert.equal(rs.reduce((n, r) => n + r.accepted, 0), 1, JSON.stringify(rs));
    assert.equal((await results(f.orderId)).length, 1);
    const done = await ingest(lab.orgId, lab.instruments.hl7, payload);
    assert.equal(done.duplicateMessage, true);
    assert.equal(done.accepted, 0);
  });

  it("two people assigning the same unmatched observation: one wins, one result", async () => {
    const f = await ready();
    const sp = await specimen(f.orderId);
    await ingest(lab.orgId, lab.instruments.hl7, hl7("NO-SUCH-LABEL", 93, "UNM1"));
    const q = await t.prisma.unmatchedResult.findFirstOrThrow({ where: { orgId: lab.orgId, specimenBarcode: "NO-SUCH-LABEL", status: "OPEN" } });
    const rs = await Promise.all([1, 2, 3, 4].map(() => call(t, "POST", `/analyzers/unmatched/${q.id}/assign`, { token: T().LAB_DIRECTOR, body: { specimenId: sp.id } })));
    assert.equal(rs.filter((r) => r.status === 201).length, 1, JSON.stringify(rs.map((r) => [r.status, r.body.code])));
    assert.equal((await results(f.orderId)).length, 1);
    assert.equal((await t.prisma.unmatchedResult.findUniqueOrThrow({ where: { id: q.id } })).status, "ASSIGNED");
  });

  it("auto-verification does nothing until a different signatory approves it, and a change withdraws the approval", async () => {
    const url = `/analytes/${lab.analytes.GLU}/auto-verification`;
    assert.equal((await call(t, "PUT", url, { token: T().LAB_DIRECTOR, body: { enabled: true, maxDeltaPercent: 500 } })).status, 200);
    const run = async (id: string) => { const f = await ready(); await ingest(lab.orgId, lab.instruments.hl7, hl7((await specimen(f.orderId)).barcode, 92, id)); return (await results(f.orderId))[0]!; };
    assert.equal((await run("AV1")).status, "ENTERED");
    assert.equal((await call(t, "POST", `${url}/approve`, { token: T().LAB_DIRECTOR })).body.code, "AUTHOR_CANNOT_APPROVE");
    assert.equal((await call(t, "POST", `${url}/approve`, { token: T().TECHNOLOGIST })).status, 403);
    assert.equal((await call(t, "POST", `${url}/approve`, { token: T().AUTHORIZED_SIGNATORY })).status, 201);
    const ok = await run("AV2");
    assert.deepEqual([ok.status, ok.autoVerified], ["TECH_VALIDATED", true]);
    await call(t, "PUT", url, { token: T().LAB_DIRECTOR, body: { enabled: true, maxDeltaPercent: 400 } });
    assert.equal((await run("AV3")).status, "ENTERED");
  });
});
