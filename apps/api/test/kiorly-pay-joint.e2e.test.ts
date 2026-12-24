import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { type Lab, type TestApp, bootApp, call, makeLab, makeOrder } from "./helpers/app";
import { SubscriptionService } from "../src/subscription/subscription.service";

/**
 * Kiorly Pay WS5 JOINT RUN (opt-in): this Lab API against a running kiorly-marketplace product API (KX_PAY_ORCHESTRATION=true, SIMULATED synthetic provider,
 * WS2 fixtures). Skipped unless JOINT_DIR is set. The platform side writes platform-url and token-id into JOINT_DIR, plays the patient (captures each pay
 * link; amounts ending in .13 fail) and delivers its signed product callbacks to this Lab. Synthetic data only; no real provider, account or credential.
 */
const DIR = process.env.JOINT_DIR;
const DAY = 86_400_000;
const wait = async (f: string, ms = 180_000) => { const end = Date.now() + ms; while (!existsSync(`${DIR}/${f}`)) { if (Date.now() > end) throw new Error(`timeout waiting for ${f}`); await new Promise((r) => setTimeout(r, 200)); } return readFileSync(`${DIR}/${f}`, "utf8").trim(); };
const until = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, what: string, ms = 30_000): Promise<T> => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (ok(v)) return v; if (Date.now() > end) throw new Error(`timeout: ${what} (last ${JSON.stringify(v)})`); await new Promise((r) => setTimeout(r, 250)); } };

describe("Kiorly Pay WS5 joint run: Lab against the real product API", { skip: !DIR }, () => {
  let t: TestApp, lab: Lab;
  before(async () => {
    t = await bootApp(); lab = await makeLab(t, { vat: 14, edition: "PRO" });
    t.flags.setSnapshot({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: [{ key: "lab.kiorly_pay", launchLocked: true, gateSatisfied: true }] } as never);
    writeFileSync(`${DIR}/lab-url`, t.base); writeFileSync(`${DIR}/lab-org`, lab.orgId);
    Object.assign(process.env, { PAYMENT_MODE: "real", BILLING_MODE: "real", KIORLY_PAY_API_URL: await wait("platform-url"), KIORLY_PAY_PRODUCT_KEY: "ff_kiorly-lab_dev", KIORLY_PAY_PRODUCT_SECRET: "ff_dev_secret_change_me", KIORLY_PAY_CALLBACK_SECRET: "kp_joint_cb_secret_0123456789", KIORLY_PAY_SAAS_ORG_ID: "kiorly-saas-joint", KIORLY_PAY_RETURN_URL: "https://lab.example" });
  });
  after(async () => { if (DIR) writeFileSync(`${DIR}/done`, "1"); t?.flags.setSnapshot(null); await t?.close(); });

  const invoice = async () => { const f = await makeOrder(t, lab, ["CBC", "GLU"]); const inv = await call(t, "POST", `/orders/${f.orderId}/invoice`, { token: lab.tokens.RECEPTION }); assert.equal(inv.status, 201, JSON.stringify(inv.body)); return inv.body as { id: string }; };
  const paid = async (id: string) => (await call(t, "GET", `/invoices/${id}`, { token: lab.tokens.RECEPTION })).body.paidTotal as number;
  const report: Record<string, unknown> = {};

  it("pay link: hosted checkout from Kiorly Pay, paid by the signed callback, partial refund booked by its callback", async () => {
    const inv = await invoice();
    const a = await call(t, "POST", `/invoices/${inv.id}/pay-link`, { token: lab.tokens.RECEPTION, body: { amount: 70 } });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.equal(a.body.link.route, "KIORLY_PAY"); assert.match(a.body.link.providerRef, /^pay_/); assert.match(a.body.link.payUrl, /^https?:\/\//);
    await until(() => paid(inv.id), (v) => v === 70, "paid by callback");
    const rf = await call(t, "POST", `/pay-links/${a.body.link.id}/refund`, { token: lab.tokens.RECEPTION, body: { amount: 20, reason: "partial" } });
    assert.equal(rf.status, 201, JSON.stringify(rf.body)); assert.equal(rf.body.pending, true);
    await until(() => paid(inv.id), (v) => v === 50, "refund booked by callback");
    report.payLink = { intent: a.body.link.providerRef, paid: 70, refunded: 20 };
  });

  it("a payment the provider fails closes the link and books nothing", async () => {
    const inv = await invoice();
    const a = await call(t, "POST", `/invoices/${inv.id}/pay-link`, { token: lab.tokens.RECEPTION, body: { amount: 10.13 } });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    await until(async () => (await t.prisma.payLink.findUniqueOrThrow({ where: { id: a.body.link.id } })).status, (s) => s === "FAILED", "link failed by callback");
    assert.equal(await paid(inv.id), 0);
    report.failed = { intent: a.body.link.providerRef };
  });

  it("SaaS renewal: saved method charged for the Kiorly SaaS merchant, invoice paid by the callback, the lab's own books untouched", async () => {
    const svc = t.app.get(SubscriptionService);
    if (!(await t.prisma.planPrice.count({ where: { edition: "PRO", marketCode: "EG", interval: "MONTHLY" } }))) await t.prisma.planPrice.create({ data: { edition: "PRO", marketCode: "EG", interval: "MONTHLY", currency: "EGP", amount: "100.00" } });
    const tokenId = await wait("token-id");
    assert.equal((await call(t, "PUT", "/subscription/payment-method", { token: lab.tokens.OWNER, body: { tokenRef: tokenId, brand: "Visa", last4: "4242", expMonth: 12, expYear: 2030 } })).status, 200);
    await svc.ensure(lab.orgId);
    await t.prisma.orgSubscription.update({ where: { orgId: lab.orgId }, data: { currentPeriodEnd: new Date(Date.now() - DAY), currentPeriodStart: new Date(Date.now() - 31 * DAY) } });
    const books = async () => [await t.prisma.payment.count({ where: { orgId: lab.orgId } }), await t.prisma.ledgerEntry.count({ where: { orgId: lab.orgId } })];
    const before = await books();
    await svc.runDaily(undefined, { orgIds: [lab.orgId] });
    const inv = await until(() => t.prisma.subscriptionInvoice.findFirst({ where: { orgId: lab.orgId } }), (i) => i?.status === "PAID", "renewal paid by callback");
    assert.match(inv!.providerRef ?? "", /^pay_/);
    assert.equal((await t.prisma.orgSubscription.findUniqueOrThrow({ where: { orgId: lab.orgId } })).status, "ACTIVE");
    assert.deepEqual(await books(), before, "model C never touches the lab's payments or ledger");
    report.renewal = { intent: inv!.providerRef, total: inv!.total.toFixed(2) };
    writeFileSync(`${DIR}/lab-report.json`, JSON.stringify(report, null, 1));
  });
});
