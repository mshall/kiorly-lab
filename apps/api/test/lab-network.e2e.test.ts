import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, PATIENT, bootApp, call, makeLab, makeOrder, qcPass, enterAndTechValidate, NORMAL } from "./helpers/app";

const FUTURE = new Date(Date.now() + 400 * 86_400_000);
/** L-P1-5 Lab Network: partners, quotation, referral with chain of custody by global specimen id, receiving acceptance, result return with attribution, B2B invoice, settlement, dispute. Two real laboratories. */
describe("lab network", () => {
  let t: TestApp, A: Lab, B: Lab, partnerId: string, slugA: string;
  const a = () => A.tokens, b = () => B.tokens;
  const verify = (lab: Lab) => t.prisma.facilityVerification.create({ data: { orgId: lab.orgId, state: "VERIFIED", licenceAuthority: "MoH (synthetic)", licenceNo: "L-1", licenceExpiresAt: FUTURE, licenceEvidenceRef: "sha256:x", reviewerRef: "r1", approverRef: "r2", validUntil: FUTURE, directorName: "Dr D", directorLicenceNo: "D1" } });
  before(async () => {
    t = await bootApp(); A = await makeLab(t); B = await makeLab(t);
    slugA = A.slug;
    await verify(A); await verify(B);
    for (const l of [A, B]) assert.equal((await call(t, "PUT", "/participation", { token: l.tokens.OWNER, body: { b2bReferral: true } })).status, 200);
    assert.equal((await call(t, "PUT", "/network/offers", { token: B.tokens.OWNER, body: { testCode: "TSH", price: 90, tatHours: 24 } })).status, 200);
    assert.equal((await call(t, "PUT", "/network/offers", { token: B.tokens.OWNER, body: { testCode: "KFT", price: 110.5 } })).status, 200);
  });
  after(async () => { await t.close(); });

  it("partner onboarding: the invitee must be open to referrals; only the invited lab answers; an unavailable lab is indistinguishable from an unknown one", async () => {
    const off = await makeLab(t);
    assert.equal((await call(t, "POST", "/network/partners", { token: A.tokens.OWNER, body: { partnerSlug: off.slug } })).body.code, "PARTNER_NOT_AVAILABLE", "B2B switch off on their side");
    assert.equal((await call(t, "POST", "/network/partners", { token: A.tokens.OWNER, body: { partnerSlug: "no-such-lab" } })).body.code, "PARTNER_NOT_AVAILABLE");
    assert.equal((await call(t, "POST", "/network/partners", { token: A.tokens.RECEPTION, body: { partnerSlug: B.slug } })).status, 403);
    const inv = await call(t, "POST", "/network/partners", { token: A.tokens.OWNER, body: { partnerSlug: B.slug, note: "synthetic referral partner" } });
    assert.equal(inv.status, 201, JSON.stringify(inv.body)); assert.equal(inv.body.status, "INVITED");
    assert.equal((await call(t, "POST", "/network/partners", { token: A.tokens.OWNER, body: { partnerSlug: B.slug } })).body.code, "PARTNERSHIP_EXISTS");
    assert.equal((await call(t, "POST", `/network/partners/${inv.body.id}/respond`, { token: A.tokens.OWNER, body: { action: "ACCEPT" } })).body.code, "ONLY_THE_INVITED_LAB_ANSWERS");
    const bl = (await call(t, "GET", "/network/partners", { token: B.tokens.OWNER })).body;
    assert.deepEqual([bl[0].direction, bl[0].status], ["INVITED_ME", "INVITED"]);
    assert.equal((await call(t, "POST", `/network/partners/${bl[0].id}/respond`, { token: B.tokens.OWNER, body: { action: "ACCEPT" } })).body.status, "ACTIVE");
    partnerId = inv.body.id;
    assert.equal((await call(t, "GET", "/network/partners", { token: (await makeLab(t)).tokens.OWNER })).body.length, 0, "a third lab sees nothing");
  });

  let quote: any;
  it("quotation is an immutable snapshot of the partner's offers; tests not offered are refused", async () => {
    const offers = await call(t, "GET", `/network/partners/${partnerId}/offers`, { token: A.tokens.RECEPTION });
    assert.deepEqual(offers.body.map((o: any) => o.testCode), ["KFT", "TSH"]);
    assert.equal((await call(t, "POST", "/network/quotations", { token: A.tokens.RECEPTION, body: { partnerId, lines: [{ senderTestCode: "LFT", partnerTestCode: "LFT" }] } })).body.code, "TEST_NOT_OFFERED");
    const q = await call(t, "POST", "/network/quotations", { token: A.tokens.RECEPTION, body: { partnerId, lines: [{ senderTestCode: "TSH", partnerTestCode: "TSH" }, { senderTestCode: "KFT", partnerTestCode: "KFT" }] } });
    assert.equal(q.status, 201, JSON.stringify(q.body)); assert.equal(q.body.total, 200.5);
    quote = q.body;
    await call(t, "PUT", "/network/offers", { token: B.tokens.OWNER, body: { testCode: "TSH", price: 999 } });
    assert.equal((await t.prisma.networkQuotation.findUniqueOrThrow({ where: { id: quote.id } })).total.toString(), "200.5", "price changes never alter a quotation");
    await assert.rejects(t.prisma.networkQuotation.update({ where: { id: quote.id }, data: { total: 1 } }), /immutable/);
    await call(t, "PUT", "/network/offers", { token: B.tokens.OWNER, body: { testCode: "TSH", price: 90, tatHours: 24 } });
  });

  const mkOrder = async (name: string, phone: string) => {
    const o = await makeOrder(t, A, ["TSH", "KFT"], { patient: { ...PATIENT, fullName: name, phone } });
    for (const s of o.specimens) await call(t, "POST", `/specimens/${s.id}/collect`, { token: a().RECEPTION, body: { scannedBarcode: s.barcode } });
    const q = (await call(t, "POST", "/network/quotations", { token: a().RECEPTION, body: { partnerId, lines: [{ senderTestCode: "TSH", partnerTestCode: "TSH" }, { senderTestCode: "KFT", partnerTestCode: "KFT" }] } })).body;
    return { o, q, body: (over: object = {}) => ({ partnerId, orderId: o.orderId, quotationId: q.id, specimenIds: o.specimens.map((s: any) => s.id), consentRecorded: true, ...over }) };
  };
  let referral: any, fx: Awaited<ReturnType<typeof mkOrder>>, receivingOrderId: string, invoice: any;

  it("referral: consent is required, a draft is invisible to the performing lab, send, accept, and receipt by GLOBAL specimen id creates the performing lab's own order", async () => {
    fx = await mkOrder("Referred Synthetic", "+201000000771");
    assert.equal((await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: fx.body({ consentRecorded: false }) })).body.code, "PATIENT_CONSENT_REQUIRED");
    assert.equal((await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: fx.body({ quotationId: "nope" }) })).status, 404);
    const r = await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: fx.body() });
    assert.equal(r.status, 201, JSON.stringify(r.body)); assert.deepEqual([r.body.status, r.body.role], ["DRAFT", "SENDER"]);
    referral = r.body;
    assert.equal((await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: fx.body() })).body.code, "ALREADY_REFERRED");
    assert.equal((await call(t, "GET", `/network/referrals/${referral.id}`, { token: b().RECEPTION })).status, 404, "a draft is the sender's alone");
    assert.equal((await call(t, "POST", `/network/referrals/${referral.id}/send`, { token: b().RECEPTION })).status, 404);
    assert.equal((await call(t, "POST", `/network/referrals/${referral.id}/send`, { token: a().RECEPTION })).body.status, "SENT");
    // each side sees only its own side
    const inB = (await call(t, "GET", `/network/referrals/${referral.id}`, { token: b().RECEPTION })).body;
    assert.deepEqual([inB.role, inB.patient.fullName, inB.fromOrderId], ["PERFORMER", "Referred Synthetic", undefined]);
    assert.ok(!JSON.stringify(inB).includes(fx.o.orderId), "the sender's order id never reaches the performing lab");
    const inA = (await call(t, "GET", `/network/referrals/${referral.id}`, { token: a().RECEPTION })).body;
    assert.equal(inA.patient, undefined);
    assert.equal((await call(t, "GET", `/network/referrals/${referral.id}`, { token: (await makeLab(t)).tokens.OWNER })).status, 404, "a third lab sees nothing");
    // only the performing lab answers; receive before accept is illegal
    assert.equal((await call(t, "POST", `/network/referrals/${referral.id}/accept`, { token: a().TECHNOLOGIST })).body.code, "NOT_YOUR_SIDE_OF_THE_REFERRAL");
    const gids = inB.specimens.map((s: any) => s.globalId);
    assert.equal((await call(t, "POST", `/network/referrals/${referral.id}/receive`, { token: b().TECHNOLOGIST, body: { scannedGlobalIds: gids } })).body.code, "ILLEGAL_REFERRAL_TRANSITION");
    assert.equal((await call(t, "POST", `/network/referrals/${referral.id}/accept`, { token: b().TECHNOLOGIST })).body.status, "ACCEPTED");
    // wrong or missing scans
    const bad = await call(t, "POST", `/network/referrals/${referral.id}/receive`, { token: b().TECHNOLOGIST, body: { scannedGlobalIds: [gids[0], "kxsp_not_ours"] } });
    assert.equal(bad.status, 409); assert.equal(bad.body.code, "SPECIMEN_SCAN_MISMATCH"); assert.deepEqual(bad.body.unexpected, ["kxsp_not_ours"]);
    const rc = await call(t, "POST", `/network/referrals/${referral.id}/receive`, { token: b().TECHNOLOGIST, body: { scannedGlobalIds: gids, temperatureC: 4 } });
    assert.equal(rc.status, 201, JSON.stringify(rc.body)); assert.equal(rc.body.status, "RECEIVED");
    receivingOrderId = rc.body.receivingOrderId;
    const ro = await t.prisma.labOrder.findUniqueOrThrow({ where: { id: receivingOrderId }, include: { specimens: true, items: { include: { test: true } } } });
    assert.deepEqual([ro.source, ro.referralId, ro.orgId, ro.identityVerified], ["NETWORK_REFERRAL", referral.id, B.orgId, true]);
    assert.deepEqual(ro.items.map((i) => i.test.code).sort(), ["KFT", "TSH"]);
    assert.ok(ro.specimens.every((s) => s.status === "RECEIVED"));
    const custody = await t.prisma.custodyEvent.findMany({ where: { specimenId: { in: ro.specimens.map((s) => s.id) } } });
    assert.ok(custody.some((c) => (c.note ?? "").includes(gids[0])), "the sender's global specimen id is in the receiving chain of custody");
    assert.equal(await t.prisma.outboxEvent.count({ where: { orgId: B.orgId, type: "LabOrderCreated", aggregateId: receivingOrderId } }), 0, "a referral is not a marketplace order");
    assert.equal((await t.prisma.orderItem.findMany({ where: { orderId: fx.o.orderId } })).every((i) => i.status === "IN_PROGRESS"), true, "the sender's tests are being done elsewhere");
  });

  it("the performing lab runs its normal safety flow (QC, dual control, validation, signed report); releasing sends results home with attribution, read-only, and issues the B2B invoice", async () => {
    const T = b();
    const early = await call(t, "GET", `/network/referrals/${referral.id}/results`, { token: a().TECHNOLOGIST });
    assert.equal(early.status, 404); assert.equal(early.body.code, "RESULTS_NOT_RETURNED_YET");
    const o = (await call(t, "GET", `/orders/${receivingOrderId}`, { token: T.TECHNOLOGIST })).body;
    for (const s of o.specimens) assert.equal((await call(t, "POST", `/specimens/${s.id}/process`, { token: T.TECHNOLOGIST, body: { scannedBarcode: s.barcode } })).status, 201);
    await qcPass(t, B, B.instruments.bench, Object.keys(NORMAL));
    await enterAndTechValidate(t, B, receivingOrderId, NORMAL);
    assert.equal((await call(t, "POST", `/orders/${receivingOrderId}/medical-validate`, { token: T.AUTHORIZED_SIGNATORY })).status, 201);
    const signed = await call(t, "POST", `/orders/${receivingOrderId}/reports`, { token: T.AUTHORIZED_SIGNATORY });
    assert.equal(signed.status, 201, JSON.stringify(signed.body));
    const patient = await call(t, "POST", `/reports/${signed.body.id}/release`, { token: T.RECEPTION, body: { channels: ["PATIENT_LINK_OTP"] } });
    assert.equal(patient.body.code, "CONSENT_REQUIRED", "the patient was never asked by the performing lab: results do not go to the patient from there");
    const rel = await call(t, "POST", `/reports/${signed.body.id}/release`, { token: T.RECEPTION, body: { channels: ["LAB_NETWORK"] } });
    assert.equal(rel.status, 201, JSON.stringify(rel.body));
    assert.equal((await call(t, "GET", `/network/referrals/${referral.id}`, { token: a().RECEPTION })).body.status, "RETURNED");
    const res = await call(t, "GET", `/network/referrals/${referral.id}/results`, { token: a().TECHNOLOGIST });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.readOnly, res.body.performingLab.name.startsWith("Test "), res.body.performingLab.branch], [true, true, "Test Lab"]);
    const ver = await t.prisma.reportVerification.findFirstOrThrow({ where: { reportVersionId: signed.body.id } });
    assert.equal(res.body.reportVerifyRef, ver.ref, "the sender can verify the performing lab's report");
    const tsh = res.body.items.find((i: any) => i.analyteName === "TSH");
    assert.deepEqual([tsh.value, tsh.senderTestCode, tsh.unit], [2, "TSH", "mIU/L"]);
    assert.ok(tsh.refLow != null && tsh.method, "original interval and method are kept");
    assert.equal((await call(t, "GET", `/network/referrals/${referral.id}/results`, { token: b().TECHNOLOGIST })).status, 404, "results are fetched by the sender only");
    await assert.rejects(t.prisma.receivedResult.update({ where: { referralId: referral.id }, data: { items: [] } }), /append|forbid|not allowed|immutable/i);
    const inv = (await call(t, "GET", "/network/invoices?role=issued", { token: b().FINANCE })).body;
    assert.equal(inv.length, 1); assert.deepEqual([inv[0].role, inv[0].total, inv[0].status, inv[0].outstanding], ["ISSUER", 200.5, "ISSUED", 200.5]);
    invoice = inv[0];
    assert.equal((await call(t, "GET", "/network/invoices?role=payable", { token: a().FINANCE })).body[0].role, "PAYER");
    const tl = (await call(t, "GET", `/network/referrals/${referral.id}`, { token: a().RECEPTION })).body.timeline.map((e: any) => e.type);
    assert.deepEqual(tl, ["CREATED", "SENT", "ACCEPTED", "RECEIVED", "RESULTS_RETURNED"]);
  });

  it("B2B settlement: payments are reported by the payer and count only when the issuer confirms; overpayment and reused references are refused; a dispute is resolved by a credit note; the statement nets to zero", async () => {
    const pay = (amount: number, reference: string, who: keyof Lab["tokens"] = "FINANCE") => call(t, "POST", `/network/invoices/${invoice.id}/payments`, { token: A.tokens[who], body: { amount, method: "TRANSFER", reference } });
    assert.equal((await call(t, "POST", `/network/invoices/${invoice.id}/payments`, { token: b().FINANCE, body: { amount: 10, method: "TRANSFER", reference: "ref-issuer" } })).body.code, "ONLY_THE_PAYER_REPORTS_PAYMENTS");
    assert.equal((await pay(300, "ref-too-much")).body.code, "OVERPAYMENT");
    const p1 = await pay(100, "BANK-0001"); assert.equal(p1.status, 201, JSON.stringify(p1.body));
    assert.equal((await pay(10, "BANK-0001")).body.code, "PAYMENT_REFERENCE_REUSED");
    assert.equal((await call(t, "GET", "/network/invoices?role=payable", { token: a().FINANCE })).body[0].paidTotal, 0, "unconfirmed money does not count");
    assert.equal((await call(t, "POST", `/network/payments/${p1.body.id}/confirm`, { token: a().FINANCE })).status, 404, "only the issuer confirms");
    const c1 = await call(t, "POST", `/network/payments/${p1.body.id}/confirm`, { token: b().FINANCE });
    assert.deepEqual([c1.body.status, c1.body.paidTotal, c1.body.outstanding], ["PARTIALLY_PAID", 100, 100.5]);
    assert.equal((await call(t, "POST", `/network/payments/${p1.body.id}/confirm`, { token: b().FINANCE })).body.code, "PAYMENT_ALREADY_CONFIRMED");
    // dispute: the payer says the price is wrong; the issuer credits 30.5
    assert.equal((await call(t, "POST", `/network/invoices/${invoice.id}/disputes`, { token: b().FINANCE, body: { reasonCode: "WRONG_PRICE", note: "issuer cannot dispute its own invoice", disputedAmount: 10 } })).body.code, "ONLY_THE_PAYER_DISPUTES");
    const d = await call(t, "POST", `/network/invoices/${invoice.id}/disputes`, { token: a().FINANCE, body: { reasonCode: "WRONG_PRICE", note: "agreed price was lower", disputedAmount: 40 } });
    assert.equal(d.status, 201, JSON.stringify(d.body));
    assert.equal((await call(t, "GET", "/network/invoices?role=payable", { token: a().FINANCE })).body[0].status, "DISPUTED");
    assert.equal((await call(t, "POST", `/network/disputes/${d.body.id}/resolve`, { token: a().FINANCE, body: { action: "CREDIT", creditAmount: 30.5, resolution: "payer cannot resolve" } })).body.code, "ONLY_THE_ISSUER_RESOLVES");
    assert.equal((await call(t, "POST", `/network/disputes/${d.body.id}/resolve`, { token: b().FINANCE, body: { action: "CREDIT", creditAmount: 50, resolution: "too much" } })).body.code, "CREDIT_INVALID");
    const rs = await call(t, "POST", `/network/disputes/${d.body.id}/resolve`, { token: b().FINANCE, body: { action: "CREDIT", creditAmount: 30.5, resolution: "price corrected per agreement (synthetic)" } });
    assert.equal(rs.status, 201, JSON.stringify(rs.body)); assert.deepEqual([rs.body.status, rs.body.creditedTotal, rs.body.outstanding], ["PARTIALLY_PAID", 30.5, 70]);
    const p2 = await pay(70, "BANK-0002"); await call(t, "POST", `/network/payments/${p2.body.id}/confirm`, { token: b().FINANCE });
    const st = await call(t, "GET", `/network/partners/${partnerId}/settlement`, { token: b().FINANCE });
    assert.deepEqual([st.body.weAreOwed.invoiced, st.body.weAreOwed.confirmedPaid, st.body.weAreOwed.credited, st.body.weAreOwed.outstanding, st.body.net], [200.5, 170, 30.5, 0, 0]);
    assert.match(st.body.note, /No Kiorly marketplace commission/);
    assert.equal((await call(t, "GET", "/network/invoices?role=issued", { token: b().FINANCE })).body[0].status, "PAID");
    await assert.rejects(t.prisma.networkInvoice.update({ where: { id: invoice.id }, data: { paidTotal: 9999 } }), /money_chk/);
    assert.equal((await call(t, "GET", "/network/disputes", { token: a().FINANCE })).body.length, 1);
  });

  it("failed referral and recollection: an unsuitable specimen fails the referral, the sender's tests return to pending and its specimen is rejected through the normal recollection flow", async () => {
    const f2 = await mkOrder("Failed Referral", "+201000000772");
    const r = (await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: f2.body() })).body;
    await call(t, "POST", `/network/referrals/${r.id}/send`, { token: a().RECEPTION });
    await call(t, "POST", `/network/referrals/${r.id}/accept`, { token: b().TECHNOLOGIST });
    const gids = (await call(t, "GET", `/network/referrals/${r.id}`, { token: b().RECEPTION })).body.specimens.map((s: any) => s.globalId);
    const f = await call(t, "POST", `/network/referrals/${r.id}/receive`, { token: b().TECHNOLOGIST, body: { scannedGlobalIds: gids, unsuitable: [{ globalId: gids[0], reason: "haemolysed on arrival" }] } });
    assert.equal(f.body.status, "FAILED", JSON.stringify(f.body)); assert.match(f.body.failReason, /haemolysed/);
    assert.equal(await t.prisma.labOrder.count({ where: { orgId: B.orgId, referralId: r.id } }), 0, "no order is created for a failed receipt");
    assert.ok((await t.prisma.orderItem.findMany({ where: { orderId: f2.o.orderId } })).every((i) => i.status === "PENDING"));
    const rc = await call(t, "POST", `/network/referrals/${r.id}/recollect`, { token: a().SUPERVISOR });
    assert.equal(rc.status, 201, JSON.stringify(rc.body)); assert.equal(rc.body.rejectedSpecimens.length, 1);
    assert.equal(await t.prisma.recollectionRequest.count({ where: { orgId: A.orgId, orderId: f2.o.orderId } }), 1, "the normal recollection request exists");
    assert.equal((await call(t, "POST", `/network/referrals/${r.id}/recollect`, { token: b().SUPERVISOR })).status, 404);
    // rejection at the door
    const f3 = await mkOrder("Rejected Referral", "+201000000773");
    const r3 = (await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: f3.body() })).body;
    await call(t, "POST", `/network/referrals/${r3.id}/send`, { token: a().RECEPTION });
    assert.equal((await call(t, "POST", `/network/referrals/${r3.id}/reject`, { token: b().TECHNOLOGIST, body: {} })).body.code, "REASON_REQUIRED");
    assert.equal((await call(t, "POST", `/network/referrals/${r3.id}/reject`, { token: b().TECHNOLOGIST, body: { reason: "test not available this week" } })).body.status, "REJECTED");
    assert.ok((await t.prisma.orderItem.findMany({ where: { orderId: f3.o.orderId } })).every((i) => i.status === "PENDING"));
    // sender cancels before the partner answers
    const f4 = await mkOrder("Cancelled Referral", "+201000000774");
    const r4 = (await call(t, "POST", "/network/referrals", { token: a().RECEPTION, body: f4.body() })).body;
    await call(t, "POST", `/network/referrals/${r4.id}/send`, { token: a().RECEPTION });
    assert.equal((await call(t, "POST", `/network/referrals/${r4.id}/cancel`, { token: a().SUPERVISOR, body: { reason: "patient changed mind" } })).body.status, "CANCELLED");
    assert.equal((await call(t, "POST", `/network/referrals/${r4.id}/accept`, { token: b().TECHNOLOGIST })).body.code, "ILLEGAL_REFERRAL_TRANSITION");
  });

  it("switch and suspension: with B2B off on either side no new network action works, every record stays readable; a suspended partnership stops quotes; re-enabling restores it", async () => {
    await call(t, "PUT", "/participation", { token: b().OWNER, body: { b2bReferral: false } });
    const q = await call(t, "POST", "/network/quotations", { token: a().RECEPTION, body: { partnerId, lines: [{ senderTestCode: "TSH", partnerTestCode: "TSH" }] } });
    assert.equal(q.status, 409); assert.equal(q.body.code, "PARTNER_NOT_AVAILABLE");
    assert.equal((await call(t, "GET", `/network/referrals/${referral.id}`, { token: a().RECEPTION })).status, 200, "records are never deleted by a switch");
    assert.equal((await call(t, "GET", `/network/referrals/${referral.id}/results`, { token: a().TECHNOLOGIST })).status, 200);
    assert.equal((await call(t, "PUT", "/network/offers", { token: b().OWNER, body: { testCode: "TSH", price: 1 } })).body.code, "B2B_REFERRAL_DISABLED");
    await call(t, "PUT", "/participation", { token: b().OWNER, body: { b2bReferral: true } });
    assert.equal((await call(t, "POST", "/network/quotations", { token: a().RECEPTION, body: { partnerId, lines: [{ senderTestCode: "TSH", partnerTestCode: "TSH" }] } })).status, 201);
    assert.equal((await call(t, "POST", `/network/partners/${partnerId}/respond`, { token: a().OWNER, body: { action: "SUSPEND" } })).body.status, "SUSPENDED");
    assert.equal((await call(t, "POST", "/network/quotations", { token: a().RECEPTION, body: { partnerId, lines: [{ senderTestCode: "TSH", partnerTestCode: "TSH" }] } })).body.code, "PARTNERSHIP_NOT_ACTIVE");
    // a suspended facility cannot refer either
    await call(t, "POST", `/network/partners/${partnerId}/respond`, { token: a().OWNER, body: { action: "END" } });
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: A.orgId, action: "network.referral_create" } }));
    void slugA;
  });
});
