// Money and calendar integrity of Lab's Financial Intelligence source: record currency, local business days (including daylight saving) and no row limit. Synthetic data.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { labFiAdapter } from "../src/modules/business/fi.adapter";
import { dayStart, localDay } from "../src/common/business-time";
import { FinanceService } from "../src/modules/business/finance.service";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";

describe("financial intelligence: currency, business days and completeness", () => {
  let t: TestApp;
  before(async () => { t = await bootApp(); t.flags.setSnapshot({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: [{ key: "lab.financial_intelligence", launchLocked: true, gateSatisfied: true }, { key: "lab.module" }] as never }); });
  after(async () => { t.flags.setSnapshot(null); await t.close(); });

  let n = 0;
  /** Issued invoices of 100.00, each fully paid at the same instant. */
  async function sell(lab: Lab, count: number, at: Date, currency = "EGP") {
    const ids = Array.from({ length: count }, () => `fi_${lab.orgId}_${++n}`);
    await t.prisma.invoice.createMany({ data: ids.map((id) => ({ id, orgId: lab.orgId, labId: lab.labId, number: id, status: "PAID", currency, subtotal: 100, vatRatePercent: 0, vatTotal: 0, total: 100, paidTotal: 100, issuedAt: at, createdAt: at, createdBy: "test" })) });
    await t.prisma.payment.createMany({ data: ids.map((id) => ({ id: `p${id}`, orgId: lab.orgId, labId: lab.labId, invoiceId: id, method: "CASH", status: "SUCCEEDED", amount: 100, idempotencyKey: id, receivedBy: "test", createdAt: at })) });
    return ids;
  }
  const center = (lab: Lab, from: string, to: string, extra = "") => call(t, "GET", `/fi/command-center?from=${from}&to=${to}${extra}`, { token: lab.tokens.OWNER });
  const metric = (r: { body: any }, id: string) => r.body.sections.howIsBusiness.find((m: any) => m.id === id);
  const adapter = (lab: Lab, timeZone = "Africa/Cairo") => labFiAdapter(t.prisma, t.app.get(FinanceService), { orgId: lab.orgId, labIds: [], role: "OWNER" } as never, async () => [], { currency: "EGP", timeZone });

  it("keeps each record's own currency: another currency is never relabelled, and the total says it is incomplete", async () => {
    const lab = await makeLab(t);
    const at = new Date("2026-03-10T09:00:00Z");
    await sell(lab, 1, at);
    const [usd] = await sell(lab, 1, at, "USD");
    await t.prisma.refund.create({ data: { orgId: lab.orgId, labId: lab.labId, paymentId: `p${usd}`, invoiceId: usd!, amount: 40, createdBy: "test", createdAt: at } });
    const scope = { orgRef: lab.orgId, currency: "EGP", from: "2026-03-10", to: "2026-03-10" };
    const { facts, coverage } = await adapter(lab).facts(scope);
    const of = (kind: string) => facts.filter((f) => f.kind === kind).map((f) => `${f.amountMinor} ${f.currency}`).sort();
    assert.deepEqual(of("PAYMENT_COLLECTED"), ["10000 EGP", "10000 USD"]);
    assert.deepEqual(of("REFUND"), ["4000 USD"]);
    assert.deepEqual([coverage.PAYMENT_COLLECTED!.status, coverage.PAYMENT_COLLECTED!.knownBps, coverage.REVENUE_BOOKED!.status], ["partial", 5000, "partial"]);
    // asking for another reporting currency changes no record's currency
    const asUsd = await adapter(lab).facts({ ...scope, currency: "USD" });
    assert.deepEqual(asUsd.facts.filter((f) => f.kind === "PAYMENT_COLLECTED").map((f) => f.currency).sort(), ["EGP", "USD"]);
    const r = await center(lab, "2026-03-10", "2026-03-10");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const cash = metric(r, "FI.CASH.COLLECTED");
    assert.deepEqual([cash.valueMinor, cash.completenessBps, cash.nature], [10000, 5000, "ESTIMATED"]);
    const refused = await center(lab, "2026-03-10", "2026-03-10", "&currency=USD");
    assert.deepEqual([refused.status, refused.body.code], [400, "CURRENCY_UNSUPPORTED"]);
  });

  it("an invoice open on both the patient and the payer side is counted once for each", async () => {
    const lab = await makeLab(t);
    const account = await t.prisma.b2bAccount.create({ data: { orgId: lab.orgId, name: "Synthetic payer", kind: "COMPANY" } as never });
    await t.prisma.invoice.create({ data: { orgId: lab.orgId, labId: lab.labId, number: "BOTH-1", status: "ISSUED", b2bAccountId: account.id, subtotal: 100, vatRatePercent: 0, vatTotal: 0, total: 100, payerAmount: 60, issuedAt: new Date(), createdBy: "test" } });
    const today = localDay(new Date(), "Africa/Cairo");
    const r = await center(lab, today, today);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(metric(r, "FI.AR.OUTSTANDING").valueMinor, 10000);
  });

  it("books money on the laboratory's local day, in winter, summer and across both daylight-saving changes", async () => {
    const lab = await makeLab(t);
    // 00:30 on 1 February (UTC+2), 00:30 on 1 July (UTC+3)
    await sell(lab, 1, new Date("2026-01-31T22:30:00Z"));
    await sell(lab, 2, new Date("2026-06-30T21:30:00Z"));
    // 29 October 2026 is 25 hours long: 23:30 local the second time is still the 29th
    await sell(lab, 3, new Date("2026-10-29T21:30:00Z"));
    // 24 April 2026 starts at 01:00: the last instant of the 23rd is 21:59Z
    await sell(lab, 4, new Date("2026-04-23T22:00:00Z"));
    const booked = async (from: string, to: string) => metric(await center(lab, from, to), "FI.REV.BOOKED").valueMinor;
    assert.deepEqual([await booked("2026-01-31", "2026-01-31"), await booked("2026-02-01", "2026-02-01")], [0, 10000]);
    assert.deepEqual([await booked("2026-06-01", "2026-06-30"), await booked("2026-07-01", "2026-07-31")], [0, 20000]);
    assert.deepEqual([await booked("2026-10-29", "2026-10-29"), await booked("2026-10-30", "2026-10-30")], [30000, 0]);
    assert.deepEqual([await booked("2026-04-23", "2026-04-23"), await booked("2026-04-24", "2026-04-24")], [0, 40000]);
    assert.equal(dayStart("2026-04-24", "Africa/Cairo").toISOString(), "2026-04-23T22:00:00.000Z");
    assert.equal(dayStart("2026-10-30", "Africa/Cairo").getTime() - dayStart("2026-10-29", "Africa/Cairo").getTime(), 25 * 3_600_000);
    assert.equal(dayStart("2026-07-01", "Asia/Riyadh").toISOString(), "2026-06-30T21:00:00.000Z");
  });

  it("totals more than 5000 records in full, and hands every one of them to the rules", async () => {
    const lab = await makeLab(t);
    const at = new Date("2026-05-12T09:00:00Z");
    const ids = await sell(lab, 5201, at);
    await t.prisma.refund.createMany({ data: ids.map((id) => ({ orgId: lab.orgId, labId: lab.labId, paymentId: `p${id}`, invoiceId: id, amount: 1, createdBy: "test", createdAt: at })) });
    const r = await center(lab, "2026-05-12", "2026-05-12");
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 500));
    for (const [id, value] of [["FI.REV.BOOKED", 52_010_000], ["FI.CASH.COLLECTED", 52_010_000], ["FI.REFUND", 520_100]] as const) {
      const m = metric(r, id);
      assert.deepEqual([m.valueMinor, m.completenessBps], [value, 10_000], id);
    }
    const input = await adapter(lab).detectorInput({ orgRef: lab.orgId, currency: "EGP", from: "2026-05-12", to: "2026-05-12" });
    assert.equal(input.refunds!.length, 5201);
  });

  it("a test sent to another laboratory with no recorded charge leaves direct cost partial, not zero", async () => {
    const lab = await makeLab(t);
    await t.prisma.testDefinition.updateMany({ where: { orgId: lab.orgId, code: "GLU" }, data: { sendOut: true } });
    const f = await makeOrder(t, lab, ["GLU"]);
    const today = localDay(new Date(), "Africa/Cairo");
    const cost = async () => (await adapter(lab).facts({ orgRef: lab.orgId, currency: "EGP", from: today, to: today })).coverage.DIRECT_COST!;
    assert.deepEqual([(await cost()).status, (await cost()).knownBps], ["partial", 0]);
    await t.prisma.sendOutCost.create({ data: { orgId: lab.orgId, orderItemId: f.order.items[0].id, referralLabName: "Synthetic referral lab", cost: 40, recordedBy: "test" } });
    assert.equal((await cost()).status, "complete");
  });

  it("simulates from the records, leaves unrecorded drivers to the person, and previews a briefing without sending it", async () => {
    const lab = await makeLab(t);
    await sell(lab, 4, new Date("2026-03-10T09:00:00Z"));
    const run = (assumptions: object) => call(t, "POST", "/fi/simulate?from=2026-03-10&to=2026-03-10", { token: lab.tokens.OWNER, body: { change: { type: "PRICE", priceMinor: 12000 }, assumptions } });
    const bare = await run({});
    assert.deepEqual([bare.body.status, bare.body.missing], ["UNSUPPORTED", ["capacityUnits", "noShowBps", "fixedCostMinor"]], JSON.stringify(bare.body));
    const r = await run({ capacityUnits: 10, noShowBps: 0, fixedCostMinor: 5000 });
    const ahead = await call(t, "POST", "/fi/simulate?from=2026-03-10&to=2026-03-10", { token: lab.tokens.OWNER, body: { change: { type: "PRICE", priceMinor: 12000 }, periods: 2 } });
    assert.deepEqual(ahead.body.projection.periods.map((p: { month: string }) => p.month), ["2026-03", "2026-04"], JSON.stringify(ahead.body));
    // by hand: 4 x 100.00 - 50.00 = 350.00 now; 4 x 120.00 - 50.00 = 430.00 at the new price
    assert.deepEqual([r.body.status, r.body.baseline.marginMinor, r.body.scenario.marginMinor, r.body.deltaMarginMinor, r.body.executes], ["OK", 35000, 43000, 8000, false]);
    assert.deepEqual([r.body.baselineSources.priceMinor, r.body.baselineSources.fixedCostMinor], ["RECORDS", "ASSUMPTION"]);
    const b = await call(t, "GET", "/fi/briefing?cadence=weekly&locale=ar", { token: lab.tokens.OWNER });
    assert.deepEqual([b.status, b.body.delivery, b.body.cadence, b.body.dir], [200, "NOT_SENT", "weekly", "rtl"], JSON.stringify(b.body));
    assert.equal((await call(t, "GET", "/fi/briefing", { token: lab.tokens.RECEPTION })).status, 403);
  });
});
