import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";
import { newBookingRef, validSlug } from "../src/modules/storefront/storefront.service";
import { REPORT_LINK, inServiceWindow } from "../src/modules/inbox/inbox.service";

describe("white-label storefront and conversation inbox", () => {
  let t: TestApp, lab: Lab, slug: string;
  const T = () => lab.tokens;
  const clearThrottle = () => t.prisma.$executeRawUnsafe(`DELETE FROM "RateLimitBucket" WHERE "key" LIKE 'storefront-%'`);
  before(async () => { t = await bootApp(); lab = await makeLab(t); slug = `lab-${lab.slug}`; await clearThrottle(); });
  after(async () => { await clearThrottle(); await t.close(); });
  const pub = (method: string, path: string, body?: unknown) => call(t, method, path, { body });
  const book = (over: object = {}) => pub("POST", `/public/storefront/${slug}/bookings`, { fullName: "Store Patient Synthetic", phone: "+201000002301", dateOfBirth: "1992-04-04", sex: "F", testCodes: ["GLU"], consentGiven: true, ...over });

  it("pure rules: slugs, booking references, the 24 hour service window, report links in chat", () => {
    for (const ok of ["nile-lab", "abc", "lab-2"]) assert.ok(validSlug(ok), ok);
    for (const bad of ["ab", "Nile", "-lab", "lab-", "a--b", "admin", "kiorex", "has space", "x".repeat(41)]) assert.ok(!validSlug(bad), bad);
    assert.match(newBookingRef(), /^SB-[A-HJ-NP-Z2-9]{10}$/);
    assert.equal(inServiceWindow(new Date(Date.now() - 23 * 3_600_000)), true); assert.equal(inServiceWindow(new Date(Date.now() - 25 * 3_600_000)), false); assert.equal(inServiceWindow(null), false);
    assert.ok(REPORT_LINK.test("here https://lab.example.test/r/abcdef123")); assert.ok(REPORT_LINK.test("http://x.test/verify/AbCd")); assert.ok(!REPORT_LINK.test("see you at 10 am"));
  });

  it("setup: slug rules, unknown tests refused, cannot go live without tests and terms; a disabled or unknown storefront is one uniform 404", async () => {
    const put = (b: object, who: keyof Lab["tokens"] = "OWNER") => call(t, "PUT", "/storefront", { token: T()[who], body: { slug, displayName: "Nile Lab (synthetic)", ...b } });
    assert.equal((await put({}, "RECEPTION")).status, 403);
    assert.equal((await put({ slug: "Admin" })).body.code, "SLUG_INVALID");
    assert.equal((await put({ testCodes: ["NOPE"] })).body.code, "UNKNOWN_TESTS");
    assert.equal((await put({ enabled: true })).body.code, "STOREFRONT_INCOMPLETE");
    const a = await pub("GET", `/public/storefront/${slug}`); const b = await pub("GET", "/public/storefront/not-here");
    assert.deepEqual([a.status, b.status, JSON.stringify(a.body)], [404, 404, JSON.stringify(b.body)]);
    const ok = await put({ testCodes: ["GLU", "CBC", "TSH"], terms: "By booking you agree to be contacted by the laboratory (synthetic terms).", welcomeText: "Welcome", enabled: true, homeCollectionEnabled: false });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const other = await makeLab(t);
    assert.equal((await call(t, "PUT", "/storefront", { token: other.tokens.OWNER, body: { slug, displayName: "Copycat" } })).body.code, "SLUG_TAKEN");
  });

  it("public page: tests with prices, no patient data, no marketplace, no store of anything; booking is a REQUEST that needs consent and offered tests only; throttled", async () => {
    const info = await pub("GET", `/public/storefront/${slug}`);
    assert.equal(info.status, 200, JSON.stringify(info.body));
    assert.deepEqual(info.body.tests.map((x: any) => x.code), ["CBC", "GLU", "TSH"]); assert.equal(info.body.marketplace, false); assert.equal(info.body.poweredBy, null);
    assert.ok(typeof info.body.tests[0].price === "number"); assert.ok(!/orgId|labId|patient/i.test(JSON.stringify(info.body)));
    assert.equal((await book({ consentGiven: false })).status, 400);
    assert.equal((await book({ testCodes: ["LFT"] })).body.code, "TEST_NOT_OFFERED");
    assert.equal((await book({ collectionType: "HOME", address: "5 Test St" })).body.code, "HOME_COLLECTION_NOT_OFFERED");
    const ordersBefore = await t.prisma.labOrder.count({ where: { orgId: lab.orgId } });
    const r = await book(); assert.equal(r.status, 201, JSON.stringify(r.body)); assert.match(r.body.reference, /^SB-/); assert.equal(r.body.status, "REQUESTED");
    assert.ok(!JSON.stringify(r.body).includes("Store Patient"), "the answer holds no patient data");
    assert.equal(await t.prisma.labOrder.count({ where: { orgId: lab.orgId } }), ordersBefore, "a request is not an order");
    const st = await pub("GET", `/public/storefront/${slug}/bookings/${r.body.reference}`); assert.deepEqual(st.body, { reference: r.body.reference, status: "REQUESTED" });
    assert.equal((await pub("GET", `/public/storefront/${slug}/bookings/SB-NOPE`)).status, 404);
    for (let i = 0; i < 9; i++) await book();
    const limited = await book(); assert.equal(limited.status, 429); assert.equal(limited.body.code, "RATE_LIMITED");
    await clearThrottle();
  });

  it("restricted tests cannot be self-booked (country policy); staff confirm creates an order with source STOREFRONT that no marketplace path can see: no Kiorex event, no acquisition block, no commission", async () => {
    const D = T().LAB_DIRECTOR;
    const rule = await call(t, "POST", "/policy/rules", { token: T().OWNER, body: { kind: "RESTRICTED_TEST", subjectKey: "TSH", value: { requiresReferral: true } } });
    await call(t, "POST", `/policy/rules/${rule.body.id}/approve`, { token: D });
    const blocked = await book({ testCodes: ["TSH"] });
    assert.equal(blocked.status, 422); assert.equal(blocked.body.code, "RESTRICTED_TEST_NEEDS_REFERRAL");
    assert.equal((await pub("GET", `/public/storefront/${slug}`)).body.tests.find((x: any) => x.code === "TSH").needsReferral, true, "the page says so up front");
    const r = await book({ testCodes: ["GLU", "CBC"], phone: "+201000002302", fullName: "Confirm Synthetic" });
    const list = await call(t, "GET", "/storefront/bookings?status=REQUESTED", { token: T().RECEPTION });
    const bk = list.body.find((x: any) => x.reference === r.body.reference);
    assert.ok(bk);
    assert.equal((await call(t, "POST", `/storefront/bookings/${bk.id}/confirm`, { token: T().PHLEBOTOMIST, body: {} })).status, 403);
    const ok = await call(t, "POST", `/storefront/bookings/${bk.id}/confirm`, { token: T().RECEPTION, body: {} });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const o = await t.prisma.labOrder.findUniqueOrThrow({ where: { id: ok.body.orderId }, include: { items: true } });
    assert.deepEqual([o.source, o.sourceRef, o.items.length, o.acquisitionOrigin, o.identityVerified], ["STOREFRONT", r.body.reference, 2, null, false]);
    const inv = await call(t, "POST", `/orders/${o.id}/invoice`, { token: T().RECEPTION });
    await call(t, "POST", `/invoices/${inv.body.id}/payments`, { token: T().RECEPTION, headers: { "idempotency-key": "store-1" }, body: { method: "CASH", amount: inv.body.total } });
    assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: lab.orgId, aggregateId: { in: [o.id, inv.body.id] } } }), 0, "nothing about a storefront order is ever sent to Kiorex");
    assert.equal((await pub("GET", `/public/storefront/${slug}/bookings/${r.body.reference}`)).body.status, "CONFIRMED");
    assert.equal((await call(t, "POST", `/storefront/bookings/${bk.id}/confirm`, { token: T().RECEPTION, body: {} })).body.code, "BOOKING_NOT_OPEN");
    // decline and expiry
    const r2 = await book({ phone: "+201000002303" }); const bk2 = (await call(t, "GET", "/storefront/bookings?status=REQUESTED", { token: T().RECEPTION })).body.find((x: any) => x.reference === r2.body.reference);
    assert.equal((await call(t, "POST", `/storefront/bookings/${bk2.id}/decline`, { token: T().RECEPTION, body: { reason: "cannot serve this area" } })).body.status, "DECLINED");
    const r3 = await book({ phone: "+201000002304" }); await t.prisma.storefrontBooking.updateMany({ where: { reference: r3.body.reference }, data: { createdAt: new Date(Date.now() - 4 * 86_400_000) } });
    assert.equal((await pub("GET", `/public/storefront/${slug}/bookings/${r3.body.reference}`)).body.status, "EXPIRED");
    const bk3 = (await call(t, "GET", "/storefront/bookings?status=EXPIRED", { token: T().RECEPTION })).body;
    assert.ok(bk3.some((x: any) => x.reference === r3.body.reference));
    // switching the storefront off hides it again, records stay
    await call(t, "PUT", "/storefront", { token: T().OWNER, body: { slug, displayName: "Nile Lab (synthetic)", enabled: false } });
    assert.equal((await pub("GET", `/public/storefront/${slug}`)).status, 404);
    assert.ok(await t.prisma.storefrontBooking.findFirst({ where: { orgId: lab.orgId } }));
  });

  it("inbox: an inbound message opens a conversation (patient linked by phone), a reply goes through the messaging adapter inside the 24 hour window only, never with a result value or a report link; outside the window nothing free-form is sent", async () => {
    const f = await call(t, "POST", "/orders", { token: T().RECEPTION, body: { patient: { fullName: "Chat Patient", phone: "+201000002399", dateOfBirth: "1990-01-01", sex: "F" }, testCodes: ["GLU"], identifiersChecked: ["dateOfBirth", "phone"], consentChannels: ["PRINTED"] } });
    assert.equal((await call(t, "POST", "/inbox/simulate-inbound", { token: T().RECEPTION, body: { from: "+201000002399", text: "Is my result ready?" } })).status, 403, "only managers use the simulator");
    const sim = await call(t, "POST", "/inbox/simulate-inbound", { token: T().OWNER, body: { from: "+201000002399", text: "Is my result ready?", name: "Chat Patient" } });
    assert.equal(sim.status, 201, JSON.stringify(sim.body));
    const list = (await call(t, "GET", "/inbox/conversations", { token: T().RECEPTION })).body;
    assert.deepEqual([list.length, list[0].unread, list[0].canReplyFreeForm, list[0].patientId], [1, 1, true, f.body.patientId]);
    const conv = (await call(t, "GET", `/inbox/conversations/${sim.body.conversationId}`, { token: T().RECEPTION })).body;
    assert.equal(conv.messages.length, 1); assert.equal((await call(t, "GET", "/inbox/conversations", { token: T().RECEPTION })).body[0].unread, 0, "reading marks it read");
    const reply = (text: string) => call(t, "POST", `/inbox/conversations/${conv.id}/reply`, { token: T().RECEPTION, body: { text } });
    assert.equal((await reply("Your result is not ready yet, we will message you.")).status, 201);
    assert.equal((await reply("Glucose is 190 mg/dL")).body.code, "CONTAINS_CLINICAL_VALUE", "the existing guard against values in messages applies");
    assert.equal((await reply("Download it: https://lab.example.test/r/abcdef123456")).body.code, "NO_REPORT_LINKS_IN_CHAT");
    const sent = await t.prisma.notificationAttempt.findMany({ where: { orgId: lab.orgId, purpose: "CONVERSATION" } });
    assert.equal(sent.length, 1); assert.equal(sent[0]!.channel, "WHATSAPP"); assert.equal(sent[0]!.recipientRef, "+201000002399");
    assert.equal((await call(t, "GET", `/inbox/conversations/${conv.id}`, { token: T().RECEPTION })).body.messages.map((m: any) => m.direction).join(), "IN,OUT");
    // outside the window
    await t.prisma.conversation.update({ where: { id: conv.id }, data: { lastInboundAt: new Date(Date.now() - 26 * 3_600_000) } });
    const late = await reply("Following up on your question.");
    assert.equal(late.status, 409); assert.equal(late.body.code, "OUTSIDE_SERVICE_WINDOW");
    assert.equal((await t.prisma.notificationAttempt.count({ where: { orgId: lab.orgId, purpose: "CONVERSATION" } })), 1, "nothing was sent");
    // assign, close, isolation
    assert.equal((await call(t, "PUT", `/inbox/conversations/${conv.id}`, { token: T().RECEPTION, body: { assignedTo: lab.staff.SUPERVISOR.id, status: "CLOSED" } })).body.status, "CLOSED");
    assert.equal((await call(t, "GET", "/inbox/conversations", { token: T().RECEPTION })).body.length, 0, "closed conversations leave the default list");
    assert.equal((await call(t, "GET", `/inbox/conversations/${conv.id}`, { token: (await makeLab(t)).tokens.RECEPTION })).status, 404);
    const savedMode = process.env.WHATSAPP_MODE; process.env.WHATSAPP_MODE = "real";
    try { assert.equal((await call(t, "POST", "/inbox/simulate-inbound", { token: T().OWNER, body: { from: "+201000002398", text: "x" } })).body.code, "SIMULATOR_ONLY_IN_MOCK_MODE"); } finally { if (savedMode === undefined) delete process.env.WHATSAPP_MODE; else process.env.WHATSAPP_MODE = savedMode; }
  });
});
