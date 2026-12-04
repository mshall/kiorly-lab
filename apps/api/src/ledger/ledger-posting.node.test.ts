import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LedgerPostingError, assertPosting, netByAccount, postingKeyOf } from "./ledger-posting";

const base = { orgId: "org_1", refType: "Payment", refId: "pay_1", debit: "CASH_DRAWER" as const, credit: "RECEIVABLES" as const, amount: 10.5, currency: "EGP" };
describe("E31 posting rules", () => {
  it("a posting's key is its reference and legs unless the caller names it", () => {
    assert.equal(postingKeyOf(base), "Payment:pay_1:CASH_DRAWER>RECEIVABLES");
    assert.notEqual(postingKeyOf(base), postingKeyOf({ ...base, credit: "VAT_PAYABLE" }));
    assert.equal(postingKeyOf({ ...base, postingKey: "x" }), "x");
    assert.equal(postingKeyOf({ ...base, refId: "r".repeat(400) }).length, 200);
  });
  it("refuses postings that could not balance or be traced", () => {
    assert.equal(assertPosting(base), 10.5);
    for (const bad of [{ amount: 0 }, { amount: -1 }, { amount: 1.005 }, { amount: Number.NaN }, { credit: "CASH_DRAWER" as const }, { currency: "egp" }, { refId: "" }])
      assert.throws(() => assertPosting({ ...base, ...bad }), LedgerPostingError, JSON.stringify(bad));
  });
  it("net per account sums to zero", () => {
    const n = netByAccount([{ debit: "RECEIVABLES", credit: "REVENUE", amount: "100.10" }, { debit: "RECEIVABLES", credit: "VAT_PAYABLE", amount: "14.01" }, { debit: "CASH_DRAWER", credit: "RECEIVABLES", amount: "50.05" }]);
    assert.deepEqual(n, { RECEIVABLES: 64.06, REVENUE: -100.1, VAT_PAYABLE: -14.01, CASH_DRAWER: 50.05 });
    assert.equal(Math.round(Object.values(n).reduce((a, b) => a + b, 0) * 100), 0);
  });
});
