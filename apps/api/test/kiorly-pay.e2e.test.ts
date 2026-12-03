import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { signWebhook } from "@kiorex/contracts";
import type { ClientFetch } from "@kiorex/pay-contract/client";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab, makeOrder } from "./helpers/app";
import { PspAdapter } from "../src/adapters/psp.adapter";
import { KiorlyPayBillingCharge } from "../src/subscription/billing.port";
import { SubscriptionService } from "../src/subscription/subscription.service";

/**
 * Kiorly Pay WS5: the Lab as a thin client of the Kiorex product payment API, end to end on a private synthetic database, against an in-process fake of
 * the API (the real one is kiorex-platform WS2; no provider, no network). Status comes only from signed product callbacks.
 */
const RUN = Date.now().toString(36);
const SECRET = "kp_callback_secret_test";
const SAAS = "kiorly-saas-tenant";
const ENV: Record<string, string> = { PAYMENT_MODE: "real", BILLING_MODE: "real", KIORLY_PAY_API_URL: "https://api.kiorex.example", KIORLY_PAY_PRODUCT_KEY: "kiorly-lab", KIORLY_PAY_PRODUCT_SECRET: "kp_product_secret_test", KIORLY_PAY_CALLBACK_SECRET: SECRET, KIORLY_PAY_SAAS_ORG_ID: SAAS, PUBLIC_BASE_URL: "https://lab.example" };
const DAY = 86_400_000;
let apiSeq = 0;

/** In-process fake of the product API: records every call; ids are deterministic per run. */
function fakeApi() {
  const calls: { path: string; key?: string; body: any }[] = [];
  let down = false;
  const f: ClientFetch = async (url, init) => {
    const path = new URL(url).pathname.replace("/api/v1/kiorly-pay/v1", "");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, key: init.headers["Idempotency-Key"], body });
    if (down) return { status: 503, text: async () => JSON.stringify({ code: "UNAVAILABLE" }) };
    const id = `${RUN}_${++apiSeq}`; // unique across tests, like the platform's ids
    let out: unknown = { code: "NOT_FOUND" }; let status = 404;
    if (path === "/payment-intents") { status = 201; out = { id: `pay_${id}`, status: "REQUIRES_ACTION", amount: body.amount, refundedMinor: 0, captureMode: "AUTO", subject: body.subject, nextAction: { type: "redirect", url: `https://checkout.kiorex.example/p/${id}`, method: "GET" }, createdAt: new Date().toISOString() }; }
    else if (/^\/payment-intents\/[^/]+\/refunds$/.test(path)) { status = 201; out = { id: `rfd_${id}`, paymentId: path.split("/")[2], amountMinor: body.amountMinor, status: "REQUESTED" }; }
    else if (/^\/saved-methods\/[^/]+\/charges$/.test(path)) { status = 201; out = { id: `pay_${id}`, status: "PROCESSING", amount: body.amount, refundedMinor: 0, captureMode: "AUTO", subject: body.subject, nextAction: null, createdAt: new Date().toISOString() }; }
    return { status, text: async () => JSON.stringify(out) };
  };
  return { f, calls, setDown: (v: boolean) => { down = v; } };
}

let seq = 0;
function callback(t: TestApp, type: "PaymentIntentStatusChanged" | "PaymentRefundStatusChanged", data: Record<string, unknown>, o: { secret?: string; eventId?: string; ts?: number } = {}) {
  const eventId = o.eventId ?? `kpe_${RUN}_${++seq}`;
  const raw = JSON.stringify({ eventId, type, aggregateType: type === "PaymentIntentStatusChanged" ? "PaymentIntent" : "PaymentRefund", aggregateId: String(data.refundId ?? data.intentId), occurredAt: new Date().toISOString(), data: { sequence: ++seq, occurredAt: new Date().toISOString(), ...data } });
  const s = signWebhook({ secret: o.secret ?? SECRET, body: raw, eventType: type, ...(o.ts ? { timestamp: o.ts } : {}) });
  // like the platform's delivery: the signer's Content-Type plus a lower-case content-type (they merge into "application/json, application/json")
  return call(t, "POST", "/integration/v1/kiorly-pay/events", { rawBody: raw, headers: { ...s.headers, "content-type": "application/json" } }).then((r) => ({ ...r, eventId, raw }));
}
const intentEvt = (orgId: string, subject: { type: string; id: string }, intentId: string, status: string, amountMinor: number, extra: Record<string, unknown> = {}) =>
  ({ intentId, status, captureMode: "AUTO", capturedMinor: status === "SUCCEEDED" ? amountMinor : 0, refundedMinor: 0, merchantRef: { product: "LAB", orgId }, subject, amountMinor, currency: "EGP", ...extra });

describe("Kiorly Pay WS5: Lab payments through the product API (flag lab.kiorly_pay)", () => {
  let t: TestApp, lab: Lab, other: Lab, api: ReturnType<typeof fakeApi>;
  const saved: Record<string, string | undefined> = {};
  const flagOn = () => t.flags.setSnapshot({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: [{ key: "lab.kiorly_pay", launchLocked: true, gateSatisfied: true }] } as never);
  before(async () => {
    t = await bootApp(); lab = await makeLab(t, { vat: 14, edition: "PRO" }); other = await makeLab(t, { edition: "PRO" });
    await t.prisma.$executeRawUnsafe(`TRUNCATE TABLE "PlanPrice"`); await t.prisma.planPrice.create({ data: { edition: "PRO", marketCode: "EG", interval: "MONTHLY", currency: "EGP", amount: "100.00" } });
  });
  after(async () => { t.flags.setSnapshot(null); await t.prisma.$executeRawUnsafe(`TRUNCATE TABLE "PlanPrice"`); await t.close(); });
  beforeEach(() => { for (const k of Object.keys(ENV)) { saved[k] = process.env[k]; process.env[k] = ENV[k]; } api = fakeApi(); PspAdapter.fetchImpl = api.f; KiorlyPayBillingCharge.fetchImpl = api.f; flagOn(); });
  afterEach(() => { for (const k of Object.keys(ENV)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } PspAdapter.fetchImpl = undefined; KiorlyPayBillingCharge.fetchImpl = undefined; t.flags.setSnapshot(null); });

  async function invoice(l: Lab = lab) {
    const f = await makeOrder(t, l, ["CBC", "GLU"]);
    const inv = await call(t, "POST", `/orders/${f.orderId}/invoice`, { token: l.tokens.RECEPTION });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    return inv.body as { id: string; number: string };
  }
  const paid = async (invId: string, l: Lab = lab) => (await call(t, "GET", `/invoices/${invId}`, { token: l.tokens.RECEPTION })).body.paidTotal as number;
  const link = (id: string) => t.prisma.payLink.findUniqueOrThrow({ where: { id } });

  it("flag OFF (default): real mode refuses a new pay link before writing anything; mock mode is unchanged", async () => {
    t.flags.setSnapshot(null);
    const inv = await invoice();
    const r = await call(t, "POST", `/invoices/${inv.id}/pay-link`, { token: lab.tokens.RECEPTION, body: { amount: 10 } });
    assert.deepEqual([r.status, r.body.code], [503, "KIORLY_PAY_DISABLED"]);
    assert.equal(api.calls.length, 0); assert.equal(await t.prisma.payLink.count({ where: { invoiceId: inv.id } }), 0);
    process.env.PAYMENT_MODE = "mock";
    const m = await call(t, "POST", `/invoices/${inv.id}/pay-link`, { token: lab.tokens.RECEPTION, body: { amount: 10 } });
    assert.equal(m.status, 201, JSON.stringify(m.body)); assert.match(m.body.link.payUrl, /\/mock-pay\/mocklink_/); assert.equal(m.body.link.route, "MOCK");
    assert.equal(api.calls.length, 0);
  });

  it("pay link: one signed intent with no patient data; paid ONLY by the signed callback; refund pending until its callback; replays are no-ops", async () => {
    const inv = await invoice();
    const a = await call(t, "POST", `/invoices/${inv.id}/pay-link`, { token: lab.tokens.RECEPTION, body: { amount: 70, sendVia: { channel: "SMS" } } });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.equal(a.body.link.route, "KIORLY_PAY"); assert.match(a.body.link.payUrl, /^https:\/\/checkout\.kiorex\.example\//); assert.match(a.body.link.providerRef, /^pay_/);
    const req = api.calls[0]!;
    assert.deepEqual(req.body, { merchantRef: { orgId: lab.orgId }, subject: { type: "lab_paylink", id: a.body.link.id }, amount: { amountMinor: 7000, currency: "EGP" }, captureMode: "AUTO", method: "card", channel: "web", returnUrl: "https://lab.example" });
    for (const phi of [PATIENT.fullName, PATIENT.phone, "CBC", "GLU", inv.number]) assert.ok(!JSON.stringify(req).includes(phi), `nothing clinical or personal goes to the gateway: ${phi}`);
    assert.equal(await paid(inv.id), 0, "creating the link pays nothing");
    const subject = { type: "lab_paylink", id: a.body.link.id }; const intentId = a.body.link.providerRef as string;

    // signature, product and tenant checks
    assert.equal((await callback(t, "PaymentIntentStatusChanged", intentEvt(lab.orgId, subject, intentId, "SUCCEEDED", 7000), { secret: "wrong" })).status, 401);
    assert.equal((await callback(t, "PaymentIntentStatusChanged", intentEvt(lab.orgId, subject, intentId, "SUCCEEDED", 7000), { ts: Math.floor(Date.now() / 1000) - 3600 })).status, 401, "stale");
    assert.equal(await paid(inv.id), 0, "refused callbacks book nothing");
    const first = await callback(t, "PaymentIntentStatusChanged", intentEvt(lab.orgId, subject, intentId, "SUCCEEDED", 7000));
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(await paid(inv.id), 70);
    const dup = await callback(t, "PaymentIntentStatusChanged", intentEvt(lab.orgId, subject, intentId, "SUCCEEDED", 7000), { eventId: first.eventId });
    assert.equal(dup.body.duplicate, true);
    assert.equal((await callback(t, "PaymentIntentStatusChanged", intentEvt(lab.orgId, subject, intentId, "SUCCEEDED", 7000))).status, 200, "same state, new event id");
    assert.equal(await paid(inv.id), 70, "booked once");
    assert.equal(await t.prisma.payment.count({ where: { invoiceId: inv.id, pspRef: intentId } }), 1);

    // refund: asked of Kiorly Pay, booked only by its callback
    const rf = await call(t, "POST", `/pay-links/${a.body.link.id}/refund`, { token: lab.tokens.RECEPTION, body: { amount: 20, reason: "partial" } });
    assert.equal(rf.status, 201, JSON.stringify(rf.body)); assert.equal(rf.body.pending, true); assert.equal(rf.body.link.status, "REFUND_PENDING");
    assert.deepEqual(api.calls.at(-1)!.body, { orgId: lab.orgId, amountMinor: 2000, reason: "partial" });
    assert.equal(await paid(inv.id), 70);
    const refundId = rf.body.link.refundRef as string;
    const r1 = await callback(t, "PaymentRefundStatusChanged", { refundId, intentId, status: "SUCCEEDED", merchantRef: { product: "LAB", orgId: lab.orgId }, subject, amountMinor: 2000, currency: "EGP" });
    assert.equal(r1.status, 200, JSON.stringify(r1.body)); assert.equal(await paid(inv.id), 50);
    assert.equal((await callback(t, "PaymentRefundStatusChanged", { refundId, intentId, status: "SUCCEEDED", merchantRef: { product: "LAB", orgId: lab.orgId }, subject, amountMinor: 2000, currency: "EGP" })).body.outcome, "IGNORED", "finished once");
    assert.equal(await paid(inv.id), 50);
    // a refund callback the Lab has not recorded yet is refused 503 so Kiorly Pay retries it (and it is not marked as seen)
    const early = await callback(t, "PaymentRefundStatusChanged", { refundId: `rfd_unknown_${RUN}`, intentId, status: "SUCCEEDED", merchantRef: { product: "LAB", orgId: lab.orgId }, subject, amountMinor: 100, currency: "EGP" });
    assert.deepEqual([early.status, early.body.code], [503, "REFUND_NOT_YET_RECORDED"]);
    assert.equal(await t.prisma.providerWebhookEvent.count({ where: { kind: "KIORLY_PAY", eventId: early.eventId } }), 0);
    // a refund Kiorly Pay reports FAILED books nothing and returns the link to PAID
    const rf2 = await call(t, "POST", `/pay-links/${a.body.link.id}/refund`, { token: lab.tokens.RECEPTION, body: { amount: 10 } });
    await callback(t, "PaymentRefundStatusChanged", { refundId: rf2.body.link.refundRef, intentId, status: "FAILED", merchantRef: { product: "LAB", orgId: lab.orgId }, subject, amountMinor: 1000, currency: "EGP" });
    const l2 = await link(a.body.link.id); assert.equal(l2.status, "PAID"); assert.match(l2.failureReason ?? "", /REFUND_FAILED/);
    assert.equal(await paid(inv.id), 50);
  });

  it("refused callbacks: another organisation's merchant, another product, a reference mismatch, a broken contract; nothing is booked", async () => {
    const inv = await invoice();
    const a = (await call(t, "POST", `/invoices/${inv.id}/pay-link`, { token: lab.tokens.RECEPTION, body: { amount: 30 } })).body;
    const subject = { type: "lab_paylink", id: a.link.id };
    const cross = await callback(t, "PaymentIntentStatusChanged", intentEvt(other.orgId, subject, a.link.providerRef, "SUCCEEDED", 3000));
    assert.deepEqual([cross.status, cross.body.code], [422, "MERCHANT_MISMATCH"]);
    const clinic = await callback(t, "PaymentIntentStatusChanged", { ...intentEvt(lab.orgId, subject, a.link.providerRef, "SUCCEEDED", 3000), merchantRef: { product: "CLINIC", orgId: lab.orgId } });
    assert.deepEqual([clinic.status, clinic.body.code], [422, "NOT_A_LAB_PAYMENT"]);
    const ref = await callback(t, "PaymentIntentStatusChanged", intentEvt(lab.orgId, subject, "pay_someone_else", "SUCCEEDED", 3000));
    assert.deepEqual([ref.status, ref.body.code], [422, "REFERENCE_MISMATCH"]);
    const bad = await callback(t, "PaymentIntentStatusChanged", { ...intentEvt(lab.orgId, subject, a.link.providerRef, "SUCCEEDED", 3000), amountMinor: "30.00" });
    assert.deepEqual([bad.status, bad.body.code], [400, "EVENT_CONTRACT_VIOLATION"]);
    assert.equal(await paid(inv.id), 0);
    // UNKNOWN / PROCESSING never fulfil and never fail; FAILED closes the link
    assert.equal((await callback(t, "PaymentIntentStatusChanged", intentEvt(lab.orgId, subject, a.link.providerRef, "UNKNOWN", 3000))).body.outcome, "IGNORED");
    assert.equal((await link(a.link.id)).status, "PENDING");
    await callback(t, "PaymentIntentStatusChanged", intentEvt(lab.orgId, subject, a.link.providerRef, "FAILED", 3000, { failureClass: "DEFINITIVE" }));
    assert.equal((await link(a.link.id)).status, "FAILED"); assert.equal(await paid(inv.id), 0);
    // an amount that differs from the link is not booked silently
    const inv2 = await invoice(); const b = (await call(t, "POST", `/invoices/${inv2.id}/pay-link`, { token: lab.tokens.RECEPTION, body: { amount: 40 } })).body;
    await callback(t, "PaymentIntentStatusChanged", intentEvt(lab.orgId, { type: "lab_paylink", id: b.link.id }, b.link.providerRef, "SUCCEEDED", 3999));
    assert.equal((await link(b.link.id)).failureReason, "AMOUNT_MISMATCH_RECONCILE_MANUALLY"); assert.equal(await paid(inv2.id), 0);
  });

  it("a callback that beats the create answer is applied (the link takes the intent id); the old provider webhook is gone in real mode; card at the counter uses a link", async () => {
    const inv = await invoice();
    const a = (await call(t, "POST", `/invoices/${inv.id}/pay-link`, { token: lab.tokens.RECEPTION, body: { amount: 25 } })).body;
    await t.prisma.payLink.update({ where: { id: a.link.id }, data: { providerRef: null } });
    assert.equal((await callback(t, "PaymentIntentStatusChanged", intentEvt(lab.orgId, { type: "lab_paylink", id: a.link.id }, a.link.providerRef, "SUCCEEDED", 2500))).status, 200);
    assert.equal(await paid(inv.id), 25); assert.equal((await link(a.link.id)).providerRef, a.link.providerRef);
    const old = await call(t, "POST", "/webhooks/providers/payment", { rawBody: "{}", headers: { "content-type": "application/json" } });
    assert.deepEqual([old.status, old.body.code], [410, "PAYMENT_CALLBACKS_VIA_KIORLY_PAY"]);
    const inv2 = await invoice();
    const card = await call(t, "POST", `/invoices/${inv2.id}/payments`, { token: lab.tokens.RECEPTION, headers: { "idempotency-key": `card-${RUN}` }, body: { method: "CARD", amount: 5, cardToken: "tok_ok" } });
    assert.deepEqual([card.status, card.body.code], [409, "CARD_USE_PAY_LINK"]);
    assert.equal(await t.prisma.payment.count({ where: { invoiceId: inv2.id } }), 0);
  });

  it("history stays serviceable with the flag OFF: callbacks still apply and a Kiorly Pay payment is refunded through Kiorly Pay; a pre-WS5 provider payment is refused", async () => {
    const inv = await invoice();
    const a = (await call(t, "POST", `/invoices/${inv.id}/pay-link`, { token: lab.tokens.RECEPTION, body: { amount: 60 } })).body;
    t.flags.setSnapshot(null);
    const subject = { type: "lab_paylink", id: a.link.id };
    assert.equal((await callback(t, "PaymentIntentStatusChanged", intentEvt(lab.orgId, subject, a.link.providerRef, "SUCCEEDED", 6000))).status, 200);
    assert.equal(await paid(inv.id), 60);
    const rf = await call(t, "POST", `/pay-links/${a.link.id}/refund`, { token: lab.tokens.RECEPTION, body: { amount: 60 } });
    assert.equal(rf.status, 201, JSON.stringify(rf.body)); assert.match(api.calls.at(-1)!.path, /\/refunds$/);
    await callback(t, "PaymentRefundStatusChanged", { refundId: rf.body.link.refundRef, intentId: a.link.providerRef, status: "SUCCEEDED", merchantRef: { product: "LAB", orgId: lab.orgId }, subject, amountMinor: 6000, currency: "EGP" });
    assert.equal(await paid(inv.id), 0); assert.equal((await link(a.link.id)).status, "REFUNDED");
    assert.equal((await call(t, "POST", `/invoices/${inv.id}/pay-link`, { token: lab.tokens.RECEPTION, body: { amount: 5 } })).body.code, "KIORLY_PAY_DISABLED", "no NEW payment");
    // a link paid at a provider before WS5 (no route, provider reference) cannot be refunded from the Lab any more
    const legacy = await t.prisma.payLink.create({ data: { orgId: lab.orgId, invoiceId: inv.id, amount: 10, currency: "EGP", status: "PAID", providerRef: "55", paymentId: "legacy_payment", idempotencyKey: `legacy-${RUN}`, createdBy: "test" } });
    const lr = await call(t, "POST", `/pay-links/${legacy.id}/refund`, { token: lab.tokens.RECEPTION, body: { amount: 10 } });
    assert.deepEqual([lr.status, lr.body.code], [409, "LEGACY_PAYMENT_REFUND_AT_PROVIDER"]);
  });

  it("SaaS renewal (model C): charged to the Kiorly SaaS merchant, pending until the signed callback, never in the lab's own books, never charged twice", async () => {
    const svc = t.app.get(SubscriptionService);
    const l = await makeLab(t, { edition: "PRO" });
    await call(t, "PUT", "/subscription/payment-method", { token: l.tokens.OWNER, body: { tokenRef: "pmt_synthetic_1", brand: "Visa", last4: "4242", expMonth: 12, expYear: 2030 } });
    await svc.ensure(l.orgId);
    const end = new Date(Date.now() - DAY);
    await t.prisma.orgSubscription.update({ where: { orgId: l.orgId }, data: { currentPeriodEnd: end, currentPeriodStart: new Date(Date.now() - 31 * DAY) } });
    const books = async () => [await t.prisma.payment.count({ where: { orgId: l.orgId } }), await t.prisma.ledgerEntry.count({ where: { orgId: l.orgId } })];
    const before = await books();
    await Promise.all([svc.runDaily(undefined, { orgIds: [l.orgId] }), svc.runDaily(undefined, { orgIds: [l.orgId] }), svc.runDaily(undefined, { orgIds: [l.orgId] })]);
    const mine = () => api.calls.filter((c) => c.path.startsWith("/saved-methods/") && c.body?.customer?.orgRef === l.orgId); // the test DB holds other organisations' subscriptions too
    const charges = mine();
    assert.equal(charges.length, 1, "one charge under concurrent runs");
    assert.deepEqual(charges[0]!.body, { orgId: SAAS, customer: { orgRef: l.orgId }, amount: { amountMinor: 10000, currency: "EGP" }, initiator: "MIT", subject: { type: "lab_subscription_invoice", id: charges[0]!.body.subject.id } });
    assert.equal(charges[0]!.path, "/saved-methods/pmt_synthetic_1/charges");
    const inv = await t.prisma.subscriptionInvoice.findFirstOrThrow({ where: { orgId: l.orgId } });
    assert.equal(inv.status, "ISSUED", "pending: not paid on the create answer"); assert.match(inv.providerRef ?? "", /^pay_/);
    assert.equal((await t.prisma.orgSubscription.findUniqueOrThrow({ where: { orgId: l.orgId } })).currentPeriodEnd.getTime(), end.getTime(), "period not rolled yet");
    await svc.runDaily(undefined, { orgIds: [l.orgId] }); assert.equal(mine().length, 1, "a pending renewal is never charged again");
    const subject = { type: "lab_subscription_invoice", id: inv.id };
    const wrong = await callback(t, "PaymentIntentStatusChanged", intentEvt(l.orgId, subject, inv.providerRef!, "SUCCEEDED", 10000));
    assert.deepEqual([wrong.status, wrong.body.code], [422, "MERCHANT_MISMATCH"], "a renewal paid to the lab's own merchant is refused");
    const ok = await callback(t, "PaymentIntentStatusChanged", intentEvt(SAAS, subject, inv.providerRef!, "SUCCEEDED", 10000));
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const after = await t.prisma.subscriptionInvoice.findUniqueOrThrow({ where: { id: inv.id } });
    assert.equal(after.status, "PAID");
    const s = await t.prisma.orgSubscription.findUniqueOrThrow({ where: { orgId: l.orgId } });
    assert.deepEqual([s.status, s.currentPeriodEnd.getTime()], ["ACTIVE", inv.periodEnd.getTime()]);
    assert.deepEqual(await books(), before, "SaaS money never enters the lab's payments or ledger (model A and C kept apart)");
    await callback(t, "PaymentIntentStatusChanged", intentEvt(SAAS, subject, inv.providerRef!, "FAILED", 10000));
    assert.equal((await t.prisma.subscriptionInvoice.findUniqueOrThrow({ where: { id: inv.id } })).status, "PAID", "a late FAILED changes nothing");
  });

  it("SaaS renewal FAILED callback starts dunning; an unknown outcome stays pending; flag OFF charges nothing", async () => {
    const svc = t.app.get(SubscriptionService);
    const mk = async () => {
      const l = await makeLab(t, { edition: "PRO" });
      await call(t, "PUT", "/subscription/payment-method", { token: l.tokens.OWNER, body: { tokenRef: "pmt_synthetic_2", brand: "Visa", last4: "4242", expMonth: 12, expYear: 2030 } });
      await svc.ensure(l.orgId);
      await t.prisma.orgSubscription.update({ where: { orgId: l.orgId }, data: { currentPeriodEnd: new Date(Date.now() - DAY), currentPeriodStart: new Date(Date.now() - 31 * DAY) } });
      return l;
    };
    const l = await mk(); await svc.runDaily(undefined, { orgIds: [l.orgId] });
    const inv = await t.prisma.subscriptionInvoice.findFirstOrThrow({ where: { orgId: l.orgId } });
    await callback(t, "PaymentIntentStatusChanged", intentEvt(SAAS, { type: "lab_subscription_invoice", id: inv.id }, inv.providerRef!, "FAILED", 10000, { failureClass: "DEFINITIVE" }));
    const s = await t.prisma.orgSubscription.findUniqueOrThrow({ where: { orgId: l.orgId } });
    assert.equal(s.status, "PAST_DUE"); assert.ok(s.nextRetryAt); assert.equal(await t.prisma.subscriptionNotice.count({ where: { orgId: l.orgId, kind: "payment_failed" } }), 1);

    const u = await mk(); api.setDown(true); await svc.runDaily(undefined, { orgIds: [u.orgId] }); api.setDown(false);
    const uinv = await t.prisma.subscriptionInvoice.findFirstOrThrow({ where: { orgId: u.orgId } });
    assert.equal(uinv.status, "ISSUED"); assert.equal(await t.prisma.subscriptionEvent.count({ where: { orgId: u.orgId, type: "renewal_pending" } }), 1);
    assert.equal((await t.prisma.orgSubscription.findUniqueOrThrow({ where: { orgId: u.orgId } })).status, "ACTIVE", "an unknown outcome is not a failure");

    t.flags.setSnapshot(null);
    const off = await mk(); const n = api.calls.length; await svc.runDaily(undefined, { orgIds: [off.orgId] });
    assert.equal(api.calls.length, n, "flag OFF: no charge is sent");
    assert.equal(await t.prisma.subscriptionInvoice.count({ where: { orgId: off.orgId } }), 0, "nothing charged: the period's invoice is withdrawn, not left stuck");
    assert.equal(await t.prisma.subscriptionEvent.count({ where: { orgId: off.orgId, type: "renewal_charge_error" } }), 1);
    flagOn(); await svc.runDaily(undefined, { orgIds: [off.orgId] }); // the next pass retries once the flag is on
    assert.equal(api.calls.length, n + 1); assert.equal((await t.prisma.subscriptionInvoice.findFirstOrThrow({ where: { orgId: off.orgId } })).status, "ISSUED");
  });
});
