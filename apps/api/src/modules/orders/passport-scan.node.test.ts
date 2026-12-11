import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { MockMarketplacePassportClient, PassportClientError, parseMockToken, passportMode, RealMarketplacePassportClient } from "./kiorex-passport.client";
import { draftFromFields, mapPassportError } from "./passport-scan.service";

const conn = { baseUrl: "http://kiorex.test", clientKey: "k1", clientSecret: "s".repeat(24) };
const code = async (p: Promise<unknown>) => { try { await p; return "OK"; } catch (e) { return e instanceof PassportClientError ? `${e.status}:${e.code}` : "OTHER"; } };

describe("Kiorly passport client (mock mode)", () => {
  let c: MockMarketplacePassportClient;
  beforeEach(() => { c = new MockMarketplacePassportClient(); });
  it("mode defaults to mock", () => { assert.equal(passportMode({}), "mock"); assert.equal(passportMode({ KIOREX_PASSPORT_MODE: "real" }), "real"); assert.equal(passportMode({ KIOREX_PASSPORT_MODE: "x" }), "mock"); });
  it("parses only the documented token shape", () => { assert.deepEqual(parseMockToken("kxhp1.mock.approve.p2"), { scenario: "approve", nonce: "p2" }); assert.equal(parseMockToken("kxhp1.real.abc"), null); });
  it("pending -> approved after polling, with every requested field", async () => {
    const r = await c.redeem("org1", null, { token: "kxhp1.mock.approve.p1", requestedFields: ["name", "dob", "phone"] });
    assert.equal(r.kind, "PENDING"); const id = (r as { approvalId: string }).approvalId;
    assert.equal((await c.approval("org1", null, id)).kind, "PENDING");
    const g = await c.approval("org1", null, id);
    assert.equal(g.kind, "GRANTED");
    if (g.kind === "GRANTED") { assert.deepEqual(g.grantedFields, ["name", "dob", "phone"]); assert.equal(g.fields.sex, undefined); assert.match(g.kiorexPatientRef, /^kxpr_/); }
    assert.equal((await c.approval("org1", null, id)).kind, "ALREADY_DELIVERED");
  });
  it("partial grants release ONLY the granted fields and list the rest as not granted", async () => {
    const id = ((await c.redeem("org1", null, { token: "kxhp1.mock.partial.p1", requestedFields: ["name", "dob", "sex", "phone"] })) as { approvalId: string }).approvalId;
    await c.approval("org1", null, id);
    const g = await c.approval("org1", null, id);
    assert.ok(g.kind === "GRANTED"); assert.deepEqual(g.grantedFields, ["name", "dob"]); assert.deepEqual(g.notGrantedFields, ["sex", "phone"]); assert.deepEqual(Object.keys(g.fields).sort(), ["dob", "name"]);
  });
  it("a standing share answers immediately", async () => { assert.equal((await c.redeem("org1", null, { token: "kxhp1.mock.granted.p3" })).kind, "GRANTED"); });
  it("deny, expire and revoke end the request", async () => {
    for (const [s, kind] of [["deny", "DENIED"], ["expire", "EXPIRED"], ["revoke", "REVOKED"]] as const) {
      const id = ((await c.redeem("org1", null, { token: `kxhp1.mock.${s}.p1` })) as { approvalId: string }).approvalId;
      await c.approval("org1", null, id); assert.equal((await c.approval("org1", null, id)).kind, kind);
    }
  });
  it("refusals carry the Kiorly codes; a token is single use", async () => {
    assert.equal(await code(c.redeem("o", null, { token: "kxhp1.mock.expired.x" })), "410:PASSPORT_TOKEN_EXPIRED");
    assert.equal(await code(c.redeem("o", null, { token: "kxhp1.mock.invalid.x" })), "401:PASSPORT_TOKEN_INVALID");
    assert.equal(await code(c.redeem("o", null, { token: "garbage" })), "401:PASSPORT_TOKEN_INVALID");
    assert.equal(await code(c.redeem("o", null, { token: "kxhp1.mock.replayed.x" })), "409:PASSPORT_TOKEN_REPLAYED");
    assert.equal(await code(c.redeem("o", null, { token: "kxhp1.mock.approve.p1" })), "OK");
    assert.equal(await code(c.redeem("o", null, { token: "kxhp1.mock.approve.p1" })), "409:PASSPORT_TOKEN_REPLAYED");
  });
  it("cross-organisation isolation: another organisation cannot poll the approval and gets a different pseudonym", async () => {
    const id = ((await c.redeem("orgA", null, { token: "kxhp1.mock.approve.p1" })) as { approvalId: string }).approvalId;
    assert.equal(await code(c.approval("orgB", null, id)), "404:PASSPORT_APPROVAL_NOT_FOUND");
    assert.notEqual(MockMarketplacePassportClient.refOf("orgA", "p1"), MockMarketplacePassportClient.refOf("orgB", "p1"));
  });
});

describe("Kiorly passport client (real mode)", () => {
  const fake = (status: number, body: unknown, seen: { url?: string; init?: RequestInit } = {}) => (async (url: string, init: RequestInit) => { seen.url = url; seen.init = init; return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
  it("signs the partner request and maps 202 and 200", async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const r = await new RealMarketplacePassportClient(fake(202, { status: "PENDING_PATIENT_APPROVAL", approvalId: "ap1", pollAfterSeconds: 3 }, seen)).redeem("o", conn, { token: "kxhp1.a.b" });
    assert.equal(r.kind, "PENDING"); assert.equal(seen.url, "http://kiorex.test/api/v1/partner/passport/redeem");
    const h = seen.init!.headers as Record<string, string>; assert.equal(h["X-Kiorly-Client-Key"], "k1"); assert.ok(h["X-Kiorly-Signature"]); assert.ok(h["X-Kiorly-Nonce"]);
    assert.equal(h["X-Kiorly-Client-Secret"], undefined, "the client secret is never sent");
    assert.equal(JSON.parse(String(seen.init!.body)).providerProduct, "LAB");
    const g = await new RealMarketplacePassportClient(fake(200, { status: "GRANTED", kiorexPatientRef: "kxpr_abcdefgh", grantedFields: ["name"], notGrantedFields: [], fields: { name: { en: "A B" } } })).approval("o", conn, "ap1");
    assert.equal(g.kind, "GRANTED");
  });
  it("maps refusals and an unreachable Kiorly; no integration client is a closed error", async () => {
    assert.equal(await code(new RealMarketplacePassportClient(fake(410, { code: "PASSPORT_TOKEN_EXPIRED" })).redeem("o", conn, { token: "t" })), "410:PASSPORT_TOKEN_EXPIRED");
    assert.equal(await code(new RealMarketplacePassportClient((async () => { throw new Error("down"); }) as unknown as typeof fetch).redeem("o", conn, { token: "t" })), "503:PASSPORT_UNREACHABLE");
    assert.equal(await code(new RealMarketplacePassportClient(fake(200, {})).redeem("o", null, { token: "t" })), "503:PASSPORT_NOT_CONNECTED");
  });
});

describe("draft and error mapping", () => {
  it("draft holds only what was granted and never guesses", () => {
    assert.deepEqual(draftFromFields({ name: { ar: "منى حسن", en: "Mona Hassan" }, dob: "1990-05-17", sex: "FEMALE", phone: "+201000000101", nationalIdLast4: "1234" }), { fullName: "منى حسن", nameAr: "منى حسن", nameEn: "Mona Hassan", phone: "+201000000101", dateOfBirth: "1990-05-17", sex: "F", nationalIdLast4: "1234" });
    assert.deepEqual(draftFromFields({ name: { en: "Only English" } }), { fullName: "Only English", nameEn: "Only English" });
    assert.equal(draftFromFields({ dob: "1990-01-01" }), null);
  });
  it("Kiorly refusals become closed staff-facing codes", () => {
    for (const [k, status, c] of [["PASSPORT_TOKEN_EXPIRED", 410, "PASSPORT_TOKEN_EXPIRED"], ["FEATURE_DISABLED", 409, "PASSPORT_DISABLED"], ["HEALTH_PASSPORT_KEYS_NOT_CONFIGURED", 503, "PASSPORT_NOT_AVAILABLE"], ["WHATEVER", 400, "PASSPORT_REFUSED"]] as const) {
      assert.throws(() => mapPassportError(new PassportClientError(k === "WHATEVER" ? 400 : status, k)), (e: { getResponse(): { code: string }; getStatus(): number }) => e.getResponse().code === c && e.getStatus() === status);
    }
  });
});
