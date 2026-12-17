import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";

/** PASSPORT_SCALE_01 ps-09 (Laboratory): branded public page. Flag lab.passport_portal, launch-locked OFF. Synthetic labs only, private database, nothing real. */
describe("Lab branded public page (passport portal)", () => {
  let t: TestApp, lab: Lab, other: Lab;
  const flagOn = () => t.flags.setSnapshot({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: [{ key: "lab.passport_portal", launchLocked: true, gateSatisfied: true }] } as never);
  const O = () => lab.tokens.OWNER;
  const body = (over: object = {}) => ({ slug: `pp-${lab.slug}`, displayName: "Synthetic Test Laboratory", primaryColor: "#1E3A8A", hours: "Sat-Thu 08:00-20:00", directions: "Synthetic address, Cairo", publicContact: "+20 100 000 0000", services: [{ name: "Glucose (fasting)", priceMinor: 15000, currency: "EGP" }, { name: "CBC", priceMinor: null, currency: "EGP" }], ...over });
  const pub = (slug: string) => call(t, "GET", `/public/portal/${slug}`);

  before(async () => { t = await bootApp(); lab = await makeLab(t); other = await makeLab(t); });
  after(async () => { t.flags.setSnapshot(null); await t.close(); });
  beforeEach(() => flagOn());

  it("flag OFF: staff routes 403 FEATURE_DISABLED", async () => {
    t.flags.setSnapshot(null);
    const r = await call(t, "PUT", "/passport-portal", { token: O(), body: body() });
    assert.equal(r.status, 403); assert.equal(r.body.code, "FEATURE_DISABLED");
    assert.equal((await call(t, "GET", "/passport-portal", { token: O() })).status, 403);
  });

  it("draft by default; no public projection; draft, unknown and flag-OFF are the identical 404", async () => {
    const r = await call(t, "PUT", "/passport-portal", { token: O(), body: body() });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.status, "DRAFT");
    const slug = `pp-${lab.slug}`;
    const draft = await pub(slug), unknown = await pub("no-such-lab-xyz");
    assert.equal(draft.status, 404); assert.equal(unknown.status, 404);
    assert.deepEqual(draft.body, unknown.body);
    assert.equal(draft.headers.get("x-robots-tag"), "noindex, nofollow");
    // the one slug store is the Storefront, held disabled (no booking page is live)
    const sf = await t.prisma.storefront.findUniqueOrThrow({ where: { orgId: lab.orgId } });
    assert.equal(sf.slug, slug); assert.equal(sf.enabled, false);
    assert.equal((await call(t, "GET", `/public/storefront/${slug}`)).status, 404);
  });

  it("publish needs a name and a service; published projection is an allow-list; flag OFF then returns the same 404", async () => {
    const slug = `pp-${lab.slug}`;
    await call(t, "PUT", "/passport-portal", { token: O(), body: body({ services: [] }) });
    const notReady = await call(t, "POST", "/passport-portal/publish", { token: O() });
    assert.equal(notReady.status, 400); assert.equal(notReady.body.code, "PORTAL_NOT_READY");
    await call(t, "PUT", "/passport-portal", { token: O(), body: body() });
    assert.equal((await call(t, "POST", "/passport-portal/publish", { token: O() })).status, 200);
    const ok = await pub(slug);
    assert.equal(ok.status, 200); assert.equal(ok.headers.get("x-robots-tag"), "index, follow");
    assert.deepEqual(Object.keys(ok.body).sort(), ["brand", "contact", "directions", "displayName", "hours", "services", "slug"]);
    assert.deepEqual(ok.body.services[0], { name: "Glucose (fasting)", price: { minor: 15000, currency: "EGP" } });
    assert.equal(ok.body.services[1].price, null);
    const unknown = await pub("no-such-lab-xyz");
    t.flags.setSnapshot(null);
    const off = await pub(slug);
    assert.equal(off.status, 404); assert.deepEqual(off.body, unknown.body);
    flagOn();
    assert.equal((await call(t, "POST", "/passport-portal/unpublish", { token: O() })).status, 200);
    assert.equal((await pub(slug)).status, 404);
  });

  it("validation: reserved word, double hyphen, colour, logo, widget origin; slug owned by one organisation; roles", async () => {
    const bad = async (over: object, code: string) => { const r = await call(t, "PUT", "/passport-portal", { token: other.tokens.OWNER, body: body(over) }); assert.equal(r.status, 400, JSON.stringify(r.body)); assert.equal(r.body.code, code); };
    await bad({ slug: "marketplace" }, "PORTAL_SLUG_RESERVED");
    await bad({ slug: "my--lab" }, "PORTAL_SLUG_DOUBLE_HYPHEN");
    await bad({ slug: "Bad_Slug" }, "PORTAL_SLUG_FORMAT");
    await bad({ slug: "ok-slug-1", primaryColor: "red" }, "PORTAL_COLOR_INVALID");
    await bad({ slug: "ok-slug-1", logoAssetPath: "//evil.test/x.png" }, "PORTAL_LOGO_INVALID");
    await bad({ slug: "ok-slug-1", allowedWidgetOrigins: ["http://insecure.test"] }, "PORTAL_ORIGIN_INVALID");
    await call(t, "PUT", "/passport-portal", { token: O(), body: body() });
    const clash = await call(t, "PUT", "/passport-portal", { token: other.tokens.OWNER, body: body({ slug: `pp-${lab.slug}` }) });
    assert.equal(clash.status, 409); assert.equal(clash.body.code, "PORTAL_SLUG_TAKEN");
    const fixed = await call(t, "PUT", "/passport-portal", { token: O(), body: body({ slug: "another-slug" }) });
    assert.equal(fixed.status, 409); assert.equal(fixed.body.code, "PORTAL_SLUG_FIXED");
    assert.equal((await call(t, "PUT", "/passport-portal", { token: lab.tokens.RECEPTION, body: body() })).status, 403);
    assert.equal((await call(t, "PUT", "/passport-portal", { body: body() })).status, 401);
  });

  it("tenant isolation: another organisation sees no page of this one and cannot publish it", async () => {
    await call(t, "PUT", "/passport-portal", { token: O(), body: body() });
    const mine = await call(t, "GET", "/passport-portal", { token: other.tokens.OWNER });
    assert.equal(mine.status, 200); assert.ok(mine.body === null || mine.body.slug !== `pp-${lab.slug}`);
    assert.equal((await call(t, "POST", "/passport-portal/publish", { token: other.tokens.OWNER })).status, 404);
  });
});
