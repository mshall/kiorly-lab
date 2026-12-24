import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab } from "./helpers/app";

/**
 * G01 S08 rows: exact count reconciliation (R049) and a synthetic peak (R048).
 *
 * The peak profile is a PARAMETER of this test, not a claim about any real laboratory: G01_PEAK_ORDERS orders (default 300) are registered, accessioned, collected, received
 * and put in process through the HTTP API by G01_PEAK_CONCURRENCY parallel workers (default 10), in a rotating mix of one-test, two-test and panel orders against real
 * Postgres. The test asserts EXACT counts (ground truth = what the API returned to the callers, not what the database says) and reports the measured wall time and rate on
 * one line. It deliberately asserts no throughput target: no approved target exists in the repository, and a number invented here would be an invented threshold.
 */
const N = Number(process.env.G01_PEAK_ORDERS ?? 300);
const CONC = Number(process.env.G01_PEAK_CONCURRENCY ?? 10);
const MIX: string[][] = [["GLU"], ["GLU", "KFT"], ["CBC"], ["TSH"], ["LFT", "GLU"]];

describe("G01 S08 reconciliation and synthetic peak", () => {
  let t: TestApp, lab: Lab;
  const T = () => lab.tokens;
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });

  it("starter limits are labelled synthetic in the data (no unlabelled reference interval exists in a fresh organisation)", async () => {
    const intervals = await t.prisma.referenceInterval.findMany({ where: { orgId: lab.orgId } });
    assert.ok(intervals.length > 10);
    assert.ok(intervals.every((i) => (i.source ?? "").startsWith("SYNTHETIC_DEMO")), "every starter reference interval says SYNTHETIC_DEMO");
  });

  it("an empty window reconciles to zero everywhere", async () => {
    const r = await call(t, "GET", "/traceability/reconciliation", { token: T().SUPERVISOR });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.reconciled, true);
    assert.equal(r.body.counts.orders, 0);
    assert.equal((await call(t, "GET", "/traceability/reconciliation?from=2030-01-02&to=2030-01-01", { token: T().SUPERVISOR })).body.code, "WINDOW_INVALID");
    assert.equal((await call(t, "GET", "/traceability/reconciliation", { token: T().PHLEBOTOMIST })).status, 403);
  });

  it(`peak: ${N} orders with ${CONC} parallel workers reconcile exactly, with no duplicate accession`, async () => {
    const expected = { orders: 0, items: 0, specimens: 0, collectEvents: 0 };
    const accessions: string[] = [];
    const before = new Date(Date.now() - 1000);
    let next = 0, failures = 0;
    const started = performance.now();
    const worker = async () => {
      for (;;) {
        const i = next++;
        if (i >= N) return;
        const codes = MIX[i % MIX.length]!;
        const o = await call(t, "POST", "/orders", { token: T().RECEPTION, body: { patient: { ...PATIENT, fullName: `Peak Synthetic ${i}`, phone: `+2010${String(10_000_000 + i)}` }, testCodes: codes, identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED"] } });
        if (o.status !== 201) { failures++; continue; }
        expected.orders++; expected.items += o.body.items?.length ?? codes.length; expected.specimens += o.body.specimens.length;
        for (const s of o.body.specimens as { id: string; barcode: string; accessionNumber?: string }[]) {
          accessions.push(s.accessionNumber ?? s.barcode);
          for (const [action, role] of [["collect", "RECEPTION"], ["receive", "TECHNOLOGIST"], ["process", "TECHNOLOGIST"]] as const) {
            const r = await call(t, "POST", `/specimens/${s.id}/${action}`, { token: T()[role], body: { scannedBarcode: s.barcode } });
            if (r.status !== 201) failures++; else if (action === "collect") expected.collectEvents++;
          }
        }
      }
    };
    await Promise.all(Array.from({ length: CONC }, worker));
    const seconds = (performance.now() - started) / 1000;
    assert.equal(failures, 0, "every synthetic order and transition succeeded");
    assert.equal(expected.orders, N);
    assert.equal(new Set(accessions).size, accessions.length, "no duplicate accession or barcode under concurrency");

    const rec = await call(t, "GET", `/traceability/reconciliation?from=${before.toISOString()}&to=${new Date(Date.now() + 60_000).toISOString()}`, { token: T().SUPERVISOR });
    assert.equal(rec.status, 200, JSON.stringify(rec.body));
    assert.equal(rec.body.counts.orders, expected.orders, "orders: API ground truth equals the reconciled count");
    assert.equal(rec.body.counts.items, expected.items, "order items");
    assert.equal(rec.body.counts.specimens.total, expected.specimens, "specimens");
    assert.equal(rec.body.counts.specimens.byStatus.PROCESSING, expected.specimens, "every specimen is in PROCESSING");
    assert.equal(await t.prisma.custodyEvent.count({ where: { orgId: lab.orgId, type: "COLLECTED" } }), expected.collectEvents, "one COLLECTED custody event per specimen");
    assert.deepEqual(rec.body.invariants.filter((i: { ok: boolean }) => !i.ok), [], "every invariant holds exactly");
    assert.equal(rec.body.reconciled, true);

    // the reconciliation reports a real discrepancy exactly: remove one custody trail is impossible (append-only), so break an order item link instead
    const victim = await t.prisma.orderItem.findFirstOrThrow({ where: { order: { orgId: lab.orgId }, specimenId: { not: null } } });
    await t.prisma.orderItem.update({ where: { id: victim.id }, data: { specimenId: null } });
    const bad = await call(t, "GET", `/traceability/reconciliation?from=${before.toISOString()}&to=${new Date(Date.now() + 60_000).toISOString()}`, { token: T().SUPERVISOR });
    assert.equal(bad.body.reconciled, false);
    const failed = Object.fromEntries(bad.body.invariants.filter((i: { ok: boolean }) => !i.ok).map((i: { id: string; actual: number }) => [i.id, i.actual]));
    assert.equal(failed.ITEM_HAS_SPECIMEN, 1, "the broken link is found exactly once");
    assert.ok(Object.keys(failed).every((k) => ["ITEM_HAS_SPECIMEN", "SPECIMEN_HAS_ITEM"].includes(k)), JSON.stringify(failed));
    await t.prisma.orderItem.update({ where: { id: victim.id }, data: { specimenId: victim.specimenId } });

    const rate = Math.round((N / seconds) * 60);
    // measured value, method in the header of this file: wall clock of the whole loop above, in-process API, local Postgres, this machine
    console.log(`G01_S08_PEAK ${JSON.stringify({ orders: N, concurrency: CONC, specimens: expected.specimens, http_calls: N + expected.specimens * 3, seconds: Number(seconds.toFixed(2)), orders_per_minute: rate, node: process.version })}`);
  });
});
