import { CONTROL_PLANE_PRODUCT_KEY_HEADER } from "@kiorly/contracts";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ClientFetch } from "@kiorly/pay-contract/client";
import { KiorlyPayPaymentProvider, apiKey, fromMinor, kiorlyPayClient, kiorlyPayConfig, kiorlyPayProblems, toMinor } from "./kiorly-pay";
import { paymentProvider } from "./payment-provider";
import { KiorlyPayBillingCharge } from "@kiorly/commerce-kernel";
import { labBillingCharge, labChargeSavedMethod } from "../subscription/billing";
import { ProviderError } from "./http";

/** Kiorly Pay WS5: the Lab as a thin client of the product payment API, against a recorded fake of the API (no network, no provider). */
const ENV = { PAYMENT_MODE: "real", KIORLY_PAY_API_URL: "https://api.kiorly.example", KIORLY_PAY_PRODUCT_KEY: "kiorly-lab", KIORLY_PAY_PRODUCT_SECRET: "kp_product_secret_test", KIORLY_PAY_CALLBACK_SECRET: "kp_cb", KIORLY_PAY_SAAS_ORG_ID: "kiorly-saas", PUBLIC_BASE_URL: "https://lab.example" };
interface Call { url: string; method: string; headers: Record<string, string>; body: any }
function api(...replies: Array<{ status?: number; json?: unknown } | Error>) {
  const calls: Call[] = [];
  const f: ClientFetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const r = replies.shift() ?? { json: {} };
    if (r instanceof Error) throw r;
    return { status: r.status ?? 200, text: async () => JSON.stringify(r.json ?? {}) };
  };
  return { f, calls };
}
const intent = (o: Record<string, unknown> = {}) => ({ id: "pay_1", status: "REQUIRES_ACTION", amount: { amountMinor: 15000, currency: "EGP" }, refundedMinor: 0, captureMode: "AUTO", subject: { type: "lab_paylink", id: "pl_1" }, nextAction: { type: "redirect", url: "https://checkout.kiorly.example/p/1", method: "GET" }, createdAt: "2026-12-03T00:00:00Z", ...o });
const provider = (f: ClientFetch) => { const cfg = kiorlyPayConfig(ENV); return new KiorlyPayPaymentProvider(kiorlyPayClient(cfg, f), cfg); };

describe("Kiorly Pay product client (model A pay links and refunds)", () => {
  it("a pay link is a signed payment intent for the lab's organisation with an opaque subject and nothing else about the patient", async () => {
    const t = api({ status: 201, json: intent() });
    const r = await provider(t.f).createPayLink({ orgId: "org_lab_1", amount: "150.00", currency: "EGP", reference: "pl_1", description: "Invoice INV-7 CBC glucose", idempotencyKey: "paylink:inv_1:3f0e", customer: { name: "Synthetic Patient", phone: "+201000000001", email: "p@example.test" } });
    assert.deepEqual(r, { providerRef: "pay_1", payUrl: "https://checkout.kiorly.example/p/1", status: "PENDING" });
    const c = t.calls[0]!;
    assert.equal(c.url, "https://api.kiorly.example/api/v1/kiorly-pay/v1/payment-intents");
    assert.equal(c.headers["Idempotency-Key"], "paylink:inv_1:3f0e");
    assert.equal(c.headers[CONTROL_PLANE_PRODUCT_KEY_HEADER], "kiorly-lab");
    assert.ok(Object.keys(c.headers).some((h) => /signature/i.test(h)), "product-key HMAC signature");
    assert.deepEqual(c.body, { merchantRef: { orgId: "org_lab_1" }, subject: { type: "lab_paylink", id: "pl_1" }, amount: { amountMinor: 15000, currency: "EGP" }, captureMode: "AUTO", method: "card", channel: "web", returnUrl: "https://lab.example" });
    const wire = JSON.stringify(c);
    for (const phi of ["Synthetic Patient", "+201000000001", "p@example.test", "CBC", "glucose", "INV-7", "kp_product_secret_test"]) assert.ok(!wire.includes(phi), `nothing clinical or personal leaves the Lab: ${phi}`);
  });
  it("a refund is asked of Kiorly Pay and stays PENDING until the signed callback", async () => {
    const t = api({ status: 201, json: { id: "rfd_1", paymentId: "pay_1", amountMinor: 5000, status: "SUCCEEDED" } });
    assert.deepEqual(await provider(t.f).refund({ orgId: "org_lab_1", providerRef: "pay_1", amount: "50.00", currency: "EGP", reason: "duplicate", idempotencyKey: "refund:pl_1:50" }), { providerRef: "rfd_1", status: "PENDING" });
    assert.equal(t.calls[0]!.url, "https://api.kiorly.example/api/v1/kiorly-pay/v1/payment-intents/pay_1/refunds");
    assert.deepEqual(t.calls[0]!.body, { orgId: "org_lab_1", amountMinor: 5000, reason: "duplicate" });
  });
  it("API errors keep their code; no hosted checkout is an error; a card token is never charged; mock mode is untouched", async () => {
    await assert.rejects(() => provider(api({ status: 422, json: { code: "NO_ELIGIBLE_PROVIDER", message: "none" } }).f).createPayLink({ orgId: "o", amount: "1.00", currency: "EGP", reference: "pl", description: "d", idempotencyKey: "k-12345678" }), (e: ProviderError) => e.code === "NO_ELIGIBLE_PROVIDER" && e.httpStatus === 422 && !e.retryable);
    await assert.rejects(() => provider(api({ status: 201, json: intent({ nextAction: { type: "pending", pollAfterMs: 1000 } }) }).f).createPayLink({ orgId: "o", amount: "1.00", currency: "EGP", reference: "pl", description: "d", idempotencyKey: "k-12345678" }), (e: ProviderError) => e.code === "BAD_RESPONSE");
    const t = api(); await assert.rejects(() => provider(t.f).charge({ amount: "1.00", currency: "EGP", method: "CARD", reference: "r", idempotencyKey: "k", cardToken: "tok_ok" }), (e: ProviderError) => e.code === "UNSUPPORTED"); assert.equal(t.calls.length, 0);
    assert.equal(paymentProvider({}).name, "mock");
    assert.equal(paymentProvider(ENV, api().f).name, "kiorly-pay");
  });
  it("money: integer minor units with the ISO 4217 exponent; idempotency keys fit the API pattern", () => {
    assert.equal(toMinor("150.00", "EGP"), 15000); assert.equal(toMinor("150", "EGP"), 15000); assert.equal(toMinor("1.5", "EGP"), 150);
    assert.equal(toMinor("1.234", "KWD"), 1234); assert.equal(toMinor("500", "JPY"), 500);
    assert.throws(() => toMinor("1.005", "EGP"), (e: ProviderError) => e.code === "INVALID_AMOUNT"); assert.throws(() => toMinor("-1", "EGP"));
    assert.equal(fromMinor(15000, "EGP"), "150.00"); assert.equal(fromMinor(1234, "KWD"), "1.234"); assert.equal(fromMinor(500, "JPY"), "500");
    assert.equal(apiKey("paylink:inv_1:3f0e"), "paylink:inv_1:3f0e");
    assert.match(apiKey("my key / with spaces"), /^lab:[0-9a-f]{48}$/); assert.equal(apiKey("x y"), apiKey("x y"));
  });
  it("configuration problems name variables, never values, and refuse leftover direct-provider settings", () => {
    assert.deepEqual(kiorlyPayProblems(ENV), []);
    const p = kiorlyPayProblems({ PAYMENT_MODE: "real", KIORLY_PAY_PRODUCT_SECRET: "kp_product_secret_test", PAYMENT_API_KEY: "egy_sk_live_x" });
    for (const n of ["KIORLY_PAY_API_URL", "KIORLY_PAY_PRODUCT_KEY", "KIORLY_PAY_CALLBACK_SECRET", "PAYMENT_API_KEY"]) assert.ok(p.some((x) => x.includes(n)), n);
    assert.ok(!p.join("|").includes("kp_product_secret_test") && !p.join("|").includes("egy_sk_live_x"));
    assert.ok(kiorlyPayProblems({ ...ENV, NODE_ENV: "production", KIORLY_PAY_API_URL: "http://api.kiorly.example" }).some((x) => x.includes("https")));
  });
});

describe("Kiorly Pay renewal charge (model C, SaaS)", () => {
  const req = { orgId: "org_lab_1", tokenRef: "pmt_1", amountMinor: 99000, currency: "EGP", invoiceId: "subinv_1", idempotencyKey: "renew:org_lab_1:2026-12-01" };
  const charge = (t: ReturnType<typeof api>, on = true) => new KiorlyPayBillingCharge(labChargeSavedMethod(ENV, t.f), async () => on);
  it("charges the saved method for the Kiorly SaaS merchant (MIT), never the lab's merchant, and is only ever pending", async () => {
    const t = api({ status: 201, json: intent({ id: "pay_saas_1", status: "PROCESSING", nextAction: null, subject: { type: "lab_subscription_invoice", id: "subinv_1" } }) });
    assert.deepEqual(await charge(t).charge(req), { providerRef: "pay_saas_1", status: "pending" });
    const c = t.calls[0]!;
    assert.equal(c.url, "https://api.kiorly.example/api/v1/kiorly-pay/v1/saved-methods/pmt_1/charges");
    assert.deepEqual(c.body, { orgId: "kiorly-saas", customer: { orgRef: "org_lab_1" }, amount: { amountMinor: 99000, currency: "EGP" }, initiator: "MIT", subject: { type: "lab_subscription_invoice", id: "subinv_1" } });
    assert.equal(c.headers["Idempotency-Key"], "renew:org_lab_1:2026-12-01");
    assert.ok(Object.keys(c.headers).some((h) => /signature/i.test(h)));
  });
  it("a definite refusal fails the renewal; an unknown outcome stays pending; our own mistakes and a closed flag throw", async () => {
    assert.deepEqual(await charge(api({ status: 409, json: { code: "MIT_CONSENT_MISSING" } })).charge(req), { providerRef: "", status: "failed" });
    assert.deepEqual(await charge(api({ status: 201, json: intent({ status: "FAILED" }) })).charge(req), { providerRef: "pay_1", status: "failed" });
    assert.deepEqual(await charge(api({ status: 503, json: { code: "UNAVAILABLE" } })).charge(req), { providerRef: "", status: "pending" });
    assert.deepEqual(await charge(api(new Error("socket hang up"))).charge(req), { providerRef: "", status: "pending" });
    await assert.rejects(() => charge(api({ status: 401, json: { code: "UNKNOWN_PRODUCT_KEY" } })).charge(req), /UNKNOWN_PRODUCT_KEY/);
    const off = api(); await assert.rejects(() => charge(off, false).charge(req), (e: { code?: string }) => e.code === "KIORLY_PAY_DISABLED"); assert.equal(off.calls.length, 0);
    // a missing setting is an operator problem (rethrown), never an unknown "pending" outcome: the Lab maps its ProviderError to the kernel's PROVIDER_NOT_CONFIGURED
    const noSaas = api();
    await assert.rejects(() => new KiorlyPayBillingCharge(labChargeSavedMethod({ ...ENV, KIORLY_PAY_SAAS_ORG_ID: "" }, noSaas.f), async () => true).charge(req), (e: { code?: string; providerCode?: string }) => e.code === "PROVIDER_NOT_CONFIGURED" && e.providerCode === "NOT_CONFIGURED");
    assert.equal(noSaas.calls.length, 0);
  });
  it("BILLING_MODE is read at each charge: anything but real is the kernel mock (no network, flag never asked)", async () => {
    const env: NodeJS.ProcessEnv = { ...ENV, BILLING_MODE: "mock" }; let asked = 0;
    const port = labBillingCharge(async () => { asked++; return true; }, env);
    assert.deepEqual(await port.charge(req), { providerRef: `mock_${req.idempotencyKey}`, status: "succeeded" });
    env.BILLING_MODE = "real"; env.KIORLY_PAY_API_URL = "";
    await assert.rejects(() => port.charge({ ...req, idempotencyKey: "renew:org_lab_1:2026-12-02" }), (e: { code?: string }) => e.code === "PROVIDER_NOT_CONFIGURED");
    assert.equal(asked, 1, "the flag is asked only in real mode");
  });
});

describe("no payment provider code or credential is left in the Lab (mandate section 7)", () => {
  it("no vendor wire format, provider URL or psp-vendors import under src", () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) { if (n !== "generated") walk(p); } else if (/\.ts$/.test(n) && !/\.test\.ts$/.test(n)) files.push(p); } };
    walk(join(__dirname, ".."));
    const bad = files.filter((f) => /@kiorly\/pay-contract\/psp-vendors|accept\.paymob\.com|atfawry\.com|api\.stripe\.com|paymobIntentionBody|fawryCheckoutUrl/.test(readFileSync(f, "utf8")));
    assert.deepEqual(bad, []);
  });
});
