import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";

describe("E32 bank reconciliation: import, match, exceptions, maker-checker close", () => {
  let t: TestApp; let lab: Lab;
  before(async () => { t = await bootApp(); lab = await makeLab(t, { vat: 14 }); });
  after(async () => t.close());
  const FIN = () => lab.tokens.FINANCE, MGR = () => lab.tokens.BRANCH_MANAGER;

  async function invoice(tests: string[]) {
    const f = await makeOrder(t, lab, tests);
    const inv = await call(t, "POST", `/orders/${f.orderId}/invoice`, { token: lab.tokens.RECEPTION });
    assert.equal(inv.status, 201, JSON.stringify(inv.body)); return inv.body as { id: string; total: number };
  }
  const payment = (invoiceId: string, amount: number, reference: string, createdAt: string) =>
    t.prisma.payment.create({ data: { orgId: lab.orgId, labId: lab.labId, invoiceId, method: "TRANSFER", status: "SUCCEEDED", amount, idempotencyKey: `k-${Math.random()}`, receivedBy: lab.staff.FINANCE.id, reference, createdAt: new Date(createdAt) } });

  it("full flow with a second person closing it", async () => {
    const [a, b, c] = [await invoice(["CBC"]), await invoice(["GLU"]), await invoice(["CBC", "GLU"])];
    const pa = await payment(a.id, a.total, "TRF-A", "2026-11-10T09:00:00Z");
    await payment(b.id, b.total, "TRF-B", "2026-11-11T09:00:00Z");
    await payment(c.id, c.total, "", "2026-11-12T09:00:00Z"); // no reference: matched by amount and date
    const csv = ["date,amount,reference,description", `2026-11-10,${a.total.toFixed(2)},TRF-A,Customer A`, `2026-11-12,${b.total.toFixed(2)},TRF-B,Customer B (bank booked later)`, `2026-11-13,${c.total.toFixed(2)},,Customer C`, "2026-11-14,-12.50,FEE,Bank fee", "2026-11-14,999.99,UNKNOWN,Unknown deposit"].join("\n");

    assert.equal((await call(t, "POST", "/reconciliation/statements", { token: lab.tokens.RECEPTION, body: { csv } })).status, 403, "reception has no finance.reconcile");
    const bad = await call(t, "POST", "/reconciliation/statements", { token: FIN(), body: { csv: "2026-11-10,ten,R,x\n2026-11-10,5,R,x" } });
    assert.equal(bad.body.code, "STATEMENT_INVALID");
    const imp = await call(t, "POST", "/reconciliation/statements", { token: FIN(), body: { csv, filename: "nov.csv" } });
    assert.equal(imp.status, 201, JSON.stringify(imp.body)); assert.equal(imp.body.lines, 5); assert.equal(imp.body.replayed, false);
    const again = await call(t, "POST", "/reconciliation/statements", { token: FIN(), body: { csv } });
    assert.equal(again.body.replayed, true); assert.equal(again.body.id, imp.body.id, "same file twice = same statement");
    const id = imp.body.id as string;

    const auto = await call(t, "POST", `/reconciliation/statements/${id}/auto-match`, { token: FIN() });
    assert.equal(auto.body.matched, 3, JSON.stringify(auto.body));
    let st = (await call(t, "GET", `/reconciliation/statements/${id}`, { token: FIN() })).body;
    assert.deepEqual(st.summary, { total: 5, matched: 3, ignored: 0, unmatched: 2 });
    assert.equal(st.lines.find((l: any) => l.reference === "TRF-A").paymentId, pa.id);

    const early = await call(t, "POST", `/reconciliation/statements/${id}/prepare-close`, { token: FIN() });
    assert.equal(early.body.code, "UNRESOLVED_LINES"); assert.equal(early.body.open, 2);
    const fee = st.lines.find((l: any) => l.reference === "FEE"), unknown = st.lines.find((l: any) => l.reference === "UNKNOWN");
    assert.equal((await call(t, "POST", `/reconciliation/lines/${fee.id}/ignore`, { token: FIN(), body: { reason: "ok" } })).status, 400, "a reason of at least 3 characters");
    assert.equal((await call(t, "POST", `/reconciliation/lines/${fee.id}/ignore`, { token: FIN(), body: { reason: "bank fee, not a payment" } })).status, 201);
    const mism = await call(t, "POST", `/reconciliation/lines/${unknown.id}/match`, { token: FIN(), body: { paymentId: pa.id } });
    assert.ok(["AMOUNT_DIFFERS", "PAYMENT_ALREADY_MATCHED"].includes(mism.body.code), JSON.stringify(mism.body));
    assert.equal((await call(t, "POST", `/reconciliation/lines/${unknown.id}/ignore`, { token: FIN(), body: { reason: "investigate with the bank" } })).status, 201);

    const prep = await call(t, "POST", `/reconciliation/statements/${id}/prepare-close`, { token: FIN() });
    assert.equal(prep.status, 201, JSON.stringify(prep.body)); assert.equal(prep.body.matched, 3); assert.equal(prep.body.ignored, 2);
    assert.equal((await call(t, "POST", `/reconciliation/statements/${id}/approve-close`, { token: FIN() })).status, 403, "FINANCE cannot approve at all (no approve permission)");
    const ap = await call(t, "POST", `/reconciliation/statements/${id}/approve-close`, { token: MGR() });
    assert.equal(ap.status, 201, JSON.stringify(ap.body));
    // closed: nothing changes any more
    const closed = await call(t, "POST", `/reconciliation/lines/${fee.id}/unmatch`, { token: FIN() });
    assert.equal(closed.body.code, "STATEMENT_CLOSED");
    assert.ok(await t.prisma.auditLog.count({ where: { orgId: lab.orgId, action: "reconciliation.approve_close" } }) >= 1);
  });

  it("the person who prepared the close cannot approve it even with the permission", async () => {
    const inv = await invoice(["CBC"]); await payment(inv.id, inv.total, "TRF-Z", "2026-12-01T09:00:00Z");
    const csv = `2026-12-01,${inv.total.toFixed(2)},TRF-Z,Z`;
    const id = (await call(t, "POST", "/reconciliation/statements", { token: lab.tokens.OWNER, body: { csv } })).body.id;
    await call(t, "POST", `/reconciliation/statements/${id}/auto-match`, { token: lab.tokens.OWNER });
    assert.equal((await call(t, "POST", `/reconciliation/statements/${id}/prepare-close`, { token: lab.tokens.OWNER })).status, 201);
    assert.equal((await call(t, "POST", `/reconciliation/statements/${id}/approve-close`, { token: lab.tokens.OWNER })).body.code, "MAKER_CANNOT_APPROVE");
    assert.equal((await call(t, "POST", `/reconciliation/statements/${id}/approve-close`, { token: lab.tokens.LAB_DIRECTOR })).status, 201);
  });
});
