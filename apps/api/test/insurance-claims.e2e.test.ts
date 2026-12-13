import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab, makeOrder } from "./helpers/app";

/**
 * E34 Insurance and Claims on @kiorly/engines insuranceCore (engine adoption gap E34:L). Flag lab.insurance_claims is launch-locked and OFF by default.
 * Payers are MANUAL or MOCK only; claims are idempotent and serialised per claim; a remittance never moves money (the ledger is untouched); another
 * organisation sees nothing; member numbers never appear in staff views. Synthetic data, private database.
 */
describe("E34 Lab insurance and claims (insuranceCore, flag lab.insurance_claims)", () => {
  let t: TestApp, lab: Lab, other: Lab;
  let seq = 0;
  const on = () => t.flags.setSnapshot({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: [{ key: "lab.insurance_claims", launchLocked: true, gateSatisfied: true }] } as never);
  before(async () => { t = await bootApp(); lab = await makeLab(t, { vat: 14 }); other = await makeLab(t, { vat: 14 }); });
  after(async () => { t.flags.setSnapshot(null); await t.close(); });
  beforeEach(on);
  afterEach(() => t.flags.setSnapshot(null));
  const as = (l: Lab, role: "FINANCE" | "RECEPTION" = "FINANCE") => l.tokens[role];
  const plan = { planRef: "gold", name: "Gold", coverageBps: 8000, copayMinor: 1000, excludedServices: [] as string[] };
  async function invoice(l: Lab = lab) {
    const f = await makeOrder(t, l, ["CBC", "GLU"], { patient: { ...PATIENT, fullName: `Insured ${++seq}`, phone: `+2010000${String(83000 + seq)}` } });
    const inv = await call(t, "POST", `/orders/${f.orderId}/invoice`, { token: l.tokens.RECEPTION });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    return inv.body as { id: string; total: number; currency: string; lines: { testId: string; lineTotal: number }[] };
  }
  const payer = (ref: string, mode: string, l: Lab = lab) => call(t, "PUT", `/insurance/payers/${ref}`, { token: as(l), body: { name: `Payer ${ref}`, mode, currency: "EGP", plans: [plan] } });

  it("flag OFF by default: every route answers 403 FEATURE_DISABLED and writes nothing", async () => {
    t.flags.setSnapshot(null);
    const r = await payer("off-payer", "MOCK");
    assert.deepEqual([r.status, r.body.code, r.body.key], [403, "FEATURE_DISABLED", "lab.insurance_claims"]);
    assert.equal((await call(t, "GET", "/insurance/claims", { token: as(lab) })).status, 403);
    assert.equal(await t.prisma.insurancePayer.count({ where: { orgId: lab.orgId } }), 0);
  });

  it("payers: REAL refused, MOCK saved; contracted price and an exact patient / payer split; no price is never zero", async () => {
    const real = await payer("real-payer", "REAL");
    assert.equal(real.status, 422, JSON.stringify(real.body));
    assert.equal((await payer("mockins", "MOCK")).status, 200);
    const inv = await invoice();
    const testId = inv.lines[0]!.testId;
    const pl = await call(t, "PUT", "/insurance/payers/mockins/price-list", { token: as(lab), body: { currency: "EGP", entries: [{ serviceRef: testId, priceMinor: 12345, validFrom: "2026-01-01" }] } });
    assert.equal(pl.status, 200, JSON.stringify(pl.body));
    const q = await call(t, "POST", "/insurance/quote", { token: as(lab, "RECEPTION"), body: { payerRef: "mockins", planRef: "gold", testId } });
    assert.equal(q.status, 201, JSON.stringify(q.body));
    assert.equal(q.body.priceMinor, 12345);
    assert.equal(q.body.payerMinor + q.body.patientMinor, 12345, "the parts sum exactly");
    const none = await call(t, "POST", "/insurance/quote", { token: as(lab, "RECEPTION"), body: { payerRef: "mockins", testId: "no-such-test" } });
    assert.deepEqual([none.status, none.body.code], [422, "NO_CONTRACTED_PRICE"]);
    // another organisation sees none of it
    assert.deepEqual((await call(t, "GET", "/insurance/payers", { token: as(other) })).body, []);
  });

  it("eligibility: MOCK is deterministic on the member number; MANUAL needs the payer's answer", async () => {
    const inv = await invoice();
    const order = await t.prisma.invoice.findUniqueOrThrow({ where: { id: inv.id }, include: { order: true } });
    const patientId = order.order!.patientId;
    const no = await call(t, "POST", "/insurance/eligibility", { token: as(lab, "RECEPTION"), body: { patientId, payerRef: "mockins", planRef: "gold", memberRef: "M-1000" } });
    assert.deepEqual([no.status, no.body.status], [201, "NOT_ELIGIBLE"]);
    const yes = await call(t, "POST", "/insurance/eligibility", { token: as(lab, "RECEPTION"), body: { patientId, payerRef: "mockins", planRef: "gold", memberRef: "M-1001" } });
    assert.deepEqual([yes.status, yes.body.status], [201, "ELIGIBLE"]);
    assert.equal((await payer("manualins", "MANUAL")).status, 200);
    const m = await call(t, "POST", "/insurance/eligibility", { token: as(lab, "RECEPTION"), body: { patientId, payerRef: "manualins", memberRef: "X-1" } });
    assert.deepEqual([m.status, m.body.code], [422, "MANUAL_ANSWER_REQUIRED"]);
    const m2 = await call(t, "POST", "/insurance/eligibility", { token: as(lab, "RECEPTION"), body: { patientId, payerRef: "manualins", memberRef: "X-1", manual: { status: "PARTIAL", coveragePercent: 50 } } });
    assert.deepEqual([m2.status, m2.body.status], [201, "PARTIAL"]);
    assert.equal((await call(t, "POST", "/insurance/eligibility", { token: as(other, "RECEPTION"), body: { patientId, payerRef: "mockins", memberRef: "M-1001" } })).status, 404, "another organisation's patient");
  });

  it("claims: idempotent create (replay and 6 parallel), submit once under parallel submits, MOCK decision, remittance capped, no ledger effect", async () => {
    const inv = await invoice();
    const key = `clm-${Date.now()}-${++seq}`;
    const body = { invoiceId: inv.id, payerRef: "mockins", planRef: "gold", memberRef: "M-2001" };
    const rs = await Promise.all(Array.from({ length: 6 }, () => call(t, "POST", "/insurance/claims", { token: as(lab, "RECEPTION"), headers: { "idempotency-key": key }, body })));
    assert.ok(rs.every((r) => r.status === 201), JSON.stringify(rs.map((r) => r.body)));
    assert.equal(new Set(rs.map((r) => r.body.claimId)).size, 1, "one claim");
    assert.equal(await t.prisma.insuranceClaim.count({ where: { orgId: lab.orgId, idempotencyKey: key } }), 1);
    const c = rs[0]!.body;
    assert.equal(c.status, "DRAFT");
    assert.equal(c.totalMinor, Math.round(inv.total * 100), "claimed total = invoice total in minor units");
    assert.ok(!JSON.stringify(c).includes("M-2001"), "no member number in staff views");
    assert.equal((await call(t, "POST", "/insurance/claims", { token: as(lab, "RECEPTION"), headers: { "idempotency-key": key }, body: { ...body, payerRef: "manualins" } })).status, 409, "key reused for another claim");

    const ledgerBefore = await t.prisma.ledgerEntry.count({ where: { orgId: lab.orgId } });
    const subs = await Promise.all(Array.from({ length: 6 }, () => call(t, "POST", `/insurance/claims/${c.claimId}/submit`, { token: as(lab, "RECEPTION") })));
    assert.ok(subs.every((r) => r.status === 201), JSON.stringify(subs.map((r) => r.body)));
    const stored = await t.prisma.insuranceClaim.findFirstOrThrow({ where: { orgId: lab.orgId, claimId: c.claimId } });
    assert.equal(stored.status, "SUBMITTED");
    assert.equal((stored.data as { history: { status: string }[] }).history.filter((h) => h.status === "SUBMITTED").length, 1, "submitted once");

    assert.equal((await call(t, "POST", `/insurance/claims/${c.claimId}/adjudicate`, { token: as(lab, "RECEPTION"), body: { mock: true } })).status, 403, "reception cannot record a payer decision");
    const adj = await call(t, "POST", `/insurance/claims/${c.claimId}/adjudicate`, { token: as(lab), body: { mock: true } });
    assert.deepEqual([adj.status, adj.body.status, adj.body.approvedMinor], [201, "APPROVED", c.totalMinor]);
    const over = await call(t, "POST", `/insurance/claims/${c.claimId}/remit`, { token: as(lab), body: { paidMinor: c.totalMinor + 1, remittanceRef: "RA-1" } });
    assert.equal(over.status, 422, "paying more than approved is refused");
    // V4.3 section 35: an audit failure or a killed connection part way through a settlement leaves nothing behind
    const drop = async () => { await t.prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS s35_break ON "AuditLog"`); await t.prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS s35_break()"); };
    try {
      for (const statement of ["RAISE EXCEPTION 'audit store down'", "PERFORM pg_terminate_backend(pg_backend_pid())"]) {
        await drop();
        await t.prisma.$executeRawUnsafe(`CREATE FUNCTION s35_break() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = 'insurance.claim_remitted' AND NEW."orgId" = '${lab.orgId}' THEN ${statement}; END IF; RETURN NEW; END $$`);
        await t.prisma.$executeRawUnsafe(`CREATE TRIGGER s35_break BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION s35_break()`);
        const broken = await call(t, "POST", `/insurance/claims/${c.claimId}/remit`, { token: as(lab), body: { paidMinor: c.totalMinor - 500, remittanceRef: "RA-1" } });
        assert.ok(broken.status >= 500, `${broken.status} ${JSON.stringify(broken.body)}`);
        assert.equal((await t.prisma.insuranceClaim.findFirstOrThrow({ where: { orgId: lab.orgId, claimId: c.claimId } })).status, "APPROVED");
      }
    } finally { await drop(); }
    const rem = await call(t, "POST", `/insurance/claims/${c.claimId}/remit`, { token: as(lab), body: { paidMinor: c.totalMinor - 500, remittanceRef: "RA-1" } });
    const queues = (await call(t, "GET", "/insurance/queues", { token: as(lab) })).body;
    assert.equal(queues.queues.settlementExceptions[0].openMinor, 500);
    assert.deepEqual([rem.status, rem.body.status, rem.body.paidMinor], [201, "APPROVED", c.totalMinor - 500], "a short payment is never PAID");
    const rest = await call(t, "POST", `/insurance/claims/${c.claimId}/remit`, { token: as(lab), body: { paidMinor: 500, remittanceRef: "RA-2" } });
    assert.deepEqual([rest.status, rest.body.status, rest.body.paidMinor], [201, "PAID", c.totalMinor]);
    assert.equal(await t.prisma.ledgerEntry.count({ where: { orgId: lab.orgId } }), ledgerBefore, "claims move no money; payer settlements do");
    // other organisation: cannot read or move it
    assert.equal((await call(t, "GET", `/insurance/claims/${c.claimId}`, { token: as(other) })).status, 404);
    assert.equal((await call(t, "POST", `/insurance/claims/${c.claimId}/cancel`, { token: as(other, "RECEPTION") })).status, 404);
  });

  it("rejection and corrected resubmission; denial tracking by reason; a draft can be cancelled, a cancelled claim cannot be submitted", async () => {
    const inv = await invoice();
    const c = (await call(t, "POST", "/insurance/claims", { token: as(lab, "RECEPTION"), headers: { "idempotency-key": `rej-${Date.now()}-${++seq}` }, body: { invoiceId: inv.id, payerRef: "mockins", memberRef: "M-3000" } })).body;
    await call(t, "POST", `/insurance/claims/${c.claimId}/submit`, { token: as(lab, "RECEPTION") });
    const rej = await call(t, "POST", `/insurance/claims/${c.claimId}/adjudicate`, { token: as(lab), body: { mock: true } });
    assert.deepEqual([rej.body.status, rej.body.rejectionCode], ["REJECTED", "MOCK-NE"]);
    const denied = async () => { const d = await call(t, "GET", "/insurance/denials?currency=EGP", { token: as(lab) }); assert.equal(d.status, 200, JSON.stringify(d.body)); return d.body; };
    // appeal: one open at a time, tracked in the queues, never changes the claim
    const appeal = (reason: string) => call(t, "POST", `/insurance/claims/${c.claimId}/appeals`, { token: as(lab, "RECEPTION"), body: { reason } });
    const filed = await appeal("member was covered on the visit date");
    assert.equal(filed.status, 201, JSON.stringify(filed.body));
    assert.equal((await appeal("filed twice by mistake")).body.code, "APPEAL_ALREADY_OPEN");
    const openAppeals = async () => (await call(t, "GET", "/insurance/queues", { token: as(lab) })).body.summary.find((s: { name: string }) => s.name === "appealsOpen").count;
    assert.equal(await openAppeals(), 1);
    const decide = () => call(t, "POST", `/insurance/appeals/${filed.body.id}/decide`, { token: as(lab), body: { outcome: "UPHELD" } });
    assert.equal((await decide()).status, 201);
    assert.equal((await decide()).body.code, "APPEAL_NOT_OPEN");
    assert.equal(await openAppeals(), 0);
    assert.equal((await call(t, "GET", `/insurance/claims/${c.claimId}`, { token: as(lab) })).body.status, "REJECTED");
    const before = await denied();
    assert.equal(before.rejected.byCode["MOCK-NE"].count, 1, "an open rejection is a denial");
    assert.equal(before.shortPaid.count, 0, "the earlier short payment was completed by the second remittance");
    const rk = `resub-${Date.now()}-${++seq}`;
    const fresh = await call(t, "POST", `/insurance/claims/${c.claimId}/resubmit`, { token: as(lab, "RECEPTION"), headers: { "idempotency-key": rk } });
    assert.equal(fresh.status, 201, JSON.stringify(fresh.body));
    assert.deepEqual([fresh.body.status, fresh.body.resubmissionOf], ["DRAFT", c.claimId]);
    assert.equal((await call(t, "POST", `/insurance/claims/${c.claimId}/resubmit`, { token: as(lab, "RECEPTION"), headers: { "idempotency-key": rk } })).body.claimId, fresh.body.claimId, "replayed");
    assert.equal((await call(t, "GET", `/insurance/claims/${c.claimId}`, { token: as(lab) })).body.status, "REJECTED", "the original stays rejected");
    assert.equal((await denied()).rejected.count, 0, "a rejection replaced by a corrected claim is no longer an open denial");
    assert.equal((await call(t, "GET", "/insurance/denials?currency=eur", { token: as(lab) })).status, 400);
    assert.equal((await call(t, "POST", `/insurance/claims/${fresh.body.claimId}/cancel`, { token: as(lab, "RECEPTION") })).body.status, "CANCELLED");
    const again = await call(t, "POST", `/insurance/claims/${fresh.body.claimId}/submit`, { token: as(lab, "RECEPTION") });
    assert.deepEqual([again.status, again.body.code], [409, "CLAIM_NOT_SUBMITTABLE"]);
    assert.equal((await call(t, "POST", `/insurance/claims/${c.claimId}/submit`, { token: as(lab, "RECEPTION") })).status, 409, "a rejected claim is corrected, not re-sent");
  });
});
