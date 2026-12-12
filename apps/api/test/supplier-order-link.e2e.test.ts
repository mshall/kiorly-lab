import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { signSupplierLink, validateSupplierOrderView } from "@kiorly/contracts";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";
import { SupplierLinkService } from "../src/modules/inventory/supplier-link.service";

/**
 * Supplier order link for Lab procurement (contracts 1.45.0, the 1.43.0 link; flag lab.supplier_order_link, launch-locked OFF). Pharmacy's design (70c3e1f):
 * signed, expiring, single-use link to a read-only page with business data only; ACCEPT, DECLINE with a reason, or PROPOSE_CHANGES for the buyer's approval.
 * Lab specifics: whole-unit lines only (a fractional order is refused, never rounded); message through the Lab messaging seam (SUPPLIER_ORDER, SUPPLIER).
 * Synthetic data, private database, no real supplier and no credential.
 */
describe("Lab supplier order link", () => {
  let t: TestApp, lab: Lab, other: Lab;
  let n = 0;
  const T = () => lab.tokens;
  const flagOn = () => t.flags.setSnapshot({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: [{ key: "lab.supplier_order_link", launchLocked: true, gateSatisfied: true }] } as never);
  const sentPo = async (qty: number[] = [10, 2], who: Lab = lab) => {
    const k = ++n;
    const s = (await call(t, "POST", "/inventory/suppliers", { token: who.tokens.OWNER, body: { name: `Synthetic Reagents ${k}`, email: `orders${k}@supplier.example`, phone: "+201000009900" } })).body;
    const items = await Promise.all(qty.map(async (_, i) => (await call(t, "POST", "/inventory/items", { token: who.tokens.OWNER, body: { code: `SR${k}-${i}`, name: `Synthetic reagent ${k}.${i}`, unit: "box" } })).body));
    const po = (await call(t, "POST", "/inventory/purchase-orders", { token: who.tokens.OWNER, body: { supplierId: s.id, expectedAt: "2027-01-15", lines: qty.map((q, i) => ({ itemId: items[i].id, qty: q, unitCost: 125.5 })) } })).body;
    assert.ok(po.id, JSON.stringify(po));
    const sent = await call(t, "POST", `/inventory/purchase-orders/${po.id}/send`, { token: who.tokens.OWNER });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    return { po, supplier: s };
  };
  const tokenOf = async (poId: string) => {
    const link = await t.prisma.supplierOrderLink.findFirstOrThrow({ where: { purchaseOrderId: poId, status: "ACTIVE" }, orderBy: { createdAt: "desc" } });
    return signSupplierLink({ secret: "dev-only-lab-supplier-link-secret", linkId: link.id, orgId: link.orgId, documentRef: poId, expiresAt: link.expiresAt });
  };
  const issue = (poId: string, who: Lab = lab, body: Record<string, unknown> = {}) => call(t, "POST", `/inventory/purchase-orders/${poId}/supplier-link`, { token: who.tokens.OWNER, body });
  const view = (token: string) => call(t, "GET", `/public/supplier-orders/${token}`);
  const answer = (token: string, body: Record<string, unknown>) => call(t, "POST", `/public/supplier-orders/${token}/responses`, { body });

  before(async () => { t = await bootApp(); lab = await makeLab(t); other = await makeLab(t); });
  after(async () => { t.flags.setSnapshot(null); SupplierLinkService.now = () => new Date(); await t.close(); });
  beforeEach(() => { flagOn(); SupplierLinkService.now = () => new Date(); });

  it("OFF by default: no link is issued and an existing link's page answers FEATURE_DISABLED", async () => {
    const { po } = await sentPo();
    assert.equal((await issue(po.id)).status, 201);
    const token = await tokenOf(po.id);
    t.flags.setSnapshot(null);
    const off = await issue(po.id);
    assert.deepEqual([off.status, off.body.code], [403, "FEATURE_DISABLED"]);
    assert.deepEqual([(await view(token)).status, (await view(token)).body.code], [403, "FEATURE_DISABLED"]);
  });

  it("issue: only for a sent order of whole units; the supplier is messaged through the Lab seam (SUPPLIER_ORDER), the stored copy has no usable link, audited", async () => {
    const draft = (await call(t, "POST", "/inventory/purchase-orders", { token: T().OWNER, body: { supplierId: (await sentPo()).supplier.id, lines: [{ itemId: (await t.prisma.inventoryItem.findFirstOrThrow({ where: { orgId: lab.orgId } })).id, qty: 1, unitCost: 1 }] } })).body;
    assert.equal((await issue(draft.id)).body.code, "PO_NOT_SENT");
    const frac = await sentPo([2.5, 3]);
    const f = await issue(frac.po.id);
    assert.deepEqual([f.status, f.body.code], [409, "SUPPLIER_LINK_FRACTIONAL_QUANTITY"]);
    assert.equal(f.body.lineIds.length, 1, "the fractional line is named; nothing is rounded");
    assert.equal(await t.prisma.supplierOrderLink.count({ where: { purchaseOrderId: frac.po.id } }), 0);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${frac.po.id}/supplier-link`, { token: T().RECEPTION, body: {} })).status, 403);
    assert.equal((await issue(frac.po.id, other)).status, 404, "another organisation's order is invisible");
    const { po } = await sentPo();
    const r = await issue(po.id);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.via, "EMAIL");
    const msg = await t.prisma.notificationAttempt.findUniqueOrThrow({ where: { id: r.body.notificationId } });
    assert.equal(msg.purpose, "SUPPLIER_ORDER");
    assert.equal((msg.params as any).link, "[link]", "the stored copy never keeps the token");
    assert.ok(!JSON.stringify(msg).includes("sl1"), "no token in the stored message");
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "supplier_link.issue", entityId: r.body.linkId } }));
    assert.ok(!JSON.stringify(await t.prisma.supplierOrderLink.findUniqueOrThrow({ where: { id: r.body.linkId } })).includes("sl1"), "the token is never stored");
  });

  it("the supplier page is business data only (contract-valid), never cached, each view counted and audited", async () => {
    const { po } = await sentPo([10, 2]);
    await issue(po.id);
    const token = await tokenOf(po.id);
    const v = await view(token);
    assert.equal(v.status, 200, JSON.stringify(v.body));
    assert.equal(validateSupplierOrderView(v.body).valid, true);
    assert.equal(v.headers.get("cache-control"), "no-store"); assert.equal(v.headers.get("referrer-policy"), "no-referrer");
    assert.deepEqual(v.body.lines.map((l: any) => [l.quantity, l.unit, l.unitPrice]), [[10, "box", "125.50"], [2, "box", "125.50"]]);
    assert.deepEqual([v.body.reference, v.body.requestedDeliveryDate, v.body.linkStatus, v.body.currency], [po.number, "2027-01-15", "ACTIVE", "EGP"]);
    await view(token);
    const link = await t.prisma.supplierOrderLink.findFirstOrThrow({ where: { purchaseOrderId: po.id } });
    assert.equal(link.viewCount, 2);
    assert.equal(await t.prisma.auditLog.count({ where: { orgId: lab.orgId, action: "supplier_link.view", entityId: link.id } }), 2);
  });

  it("single use: ACCEPT once; the same idempotency key replays the first answer; a different answer is LINK_USED and the refusal is audited (outside the rolled-back transaction)", async () => {
    const { po } = await sentPo();
    await issue(po.id);
    const token = await tokenOf(po.id);
    const a = await answer(token, { idempotencyKey: "idem-accept-0001", action: "ACCEPT" });
    assert.deepEqual([a.status, a.body.status, a.body.response.action], [200, "RECORDED", "ACCEPT"]);
    assert.equal((await answer(token, { idempotencyKey: "idem-accept-0001", action: "ACCEPT" })).body.status, "DUPLICATE");
    const used = await answer(token, { idempotencyKey: "idem-decline-0002", action: "DECLINE", reason: "out of stock" });
    assert.deepEqual([used.status, used.body.code], [409, "LINK_USED"]);
    const link = await t.prisma.supplierOrderLink.findFirstOrThrow({ where: { purchaseOrderId: po.id } });
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "supplier_link.reuse_refused", entityId: link.id } }), "the refusal survives the rollback");
    assert.equal((await t.prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).supplierStatus, "ACCEPTED");
    assert.equal((await view(token)).body.linkStatus, "RESPONDED");
  });

  it("tampered, forged and expired links: LINK_INVALID (bad signature, unknown id, wrong secret, edited character) and LINK_EXPIRED after the expiry", async () => {
    const { po } = await sentPo();
    await issue(po.id);
    const token = await tokenOf(po.id);
    const flip = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
    for (const bad of [flip, "sl1" + "x".repeat(65), "not-a-token", signSupplierLink({ secret: "another-secret", linkId: (await t.prisma.supplierOrderLink.findFirstOrThrow({ where: { purchaseOrderId: po.id } })).id, orgId: lab.orgId, documentRef: po.id, expiresAt: new Date(Date.now() + 86_400_000) })]) {
      const r = await view(bad);
      assert.deepEqual([r.status, r.body.code], [404, "LINK_INVALID"], bad.slice(0, 12));
      assert.equal((await answer(bad, { idempotencyKey: "idem-tamper-0001", action: "ACCEPT" })).body.code, "LINK_INVALID");
    }
    // a valid signature for another order (the link id of this order, documentRef of another) is refused too
    const second = await sentPo();
    const link = await t.prisma.supplierOrderLink.findFirstOrThrow({ where: { purchaseOrderId: po.id } });
    assert.equal((await view(signSupplierLink({ secret: "dev-only-lab-supplier-link-secret", linkId: link.id, orgId: lab.orgId, documentRef: second.po.id, expiresAt: link.expiresAt }))).body.code, "LINK_INVALID");
    SupplierLinkService.now = () => new Date(link.expiresAt.getTime() + 1000);
    const exp = await view(token);
    assert.deepEqual([exp.status, exp.body.code], [410, "LINK_EXPIRED"]);
    assert.equal((await answer(token, { idempotencyKey: "idem-late-0001", action: "ACCEPT" })).body.code, "LINK_EXPIRED");
    assert.equal(await t.prisma.supplierOrderResponse.count({ where: { purchaseOrderId: po.id } }), 0);
  });

  it("reissue revokes the old link (LINK_REVOKED); revoke and cancel stop the link at once; another organisation cannot revoke", async () => {
    const { po } = await sentPo();
    await issue(po.id);
    const first = await tokenOf(po.id);
    const re = await issue(po.id);
    assert.equal(re.body.replaced, 1);
    assert.deepEqual([(await view(first)).status, (await view(first)).body.code], [410, "LINK_REVOKED"]);
    const second = await tokenOf(po.id);
    assert.equal((await view(second)).status, 200);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${po.id}/supplier-link/revoke`, { token: other.tokens.OWNER, body: { reason: "not mine" } })).body.revoked, 0);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${po.id}/supplier-link/revoke`, { token: T().OWNER, body: { reason: "wrong supplier" } })).body.revoked, 1);
    assert.equal((await view(second)).body.code, "LINK_REVOKED");
    const c = await sentPo();
    await issue(c.po.id);
    const ct = await tokenOf(c.po.id);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/${c.po.id}/cancel`, { token: T().OWNER })).status, 201);
    assert.equal((await view(ct)).body.code, "LINK_REVOKED", "a cancelled order's link stops");
  });

  it("PROPOSE_CHANGES waits for a person with po.approve; approval applies the whole quantities, the total and the date; a second decision is refused", async () => {
    const { po } = await sentPo([10, 2]);
    await issue(po.id);
    const token = await tokenOf(po.id);
    const bad = await answer(token, { idempotencyKey: "idem-bad-0001", action: "PROPOSE_CHANGES", lines: [{ lineId: "ln_not_on_this_order", quantity: 5 }] });
    assert.equal(bad.body.code, "VALIDATION_FAILED");
    assert.equal((await answer(token, { idempotencyKey: "idem-dec-0001", action: "DECLINE" })).body.code, "VALIDATION_FAILED", "a decline needs a reason");
    const p = await answer(token, { idempotencyKey: "idem-prop-0001", action: "PROPOSE_CHANGES", proposedDeliveryDate: "2027-01-20", lines: [{ lineId: po.lines[0].id, quantity: 8 }] });
    assert.equal(p.body.status, "RECORDED", JSON.stringify(p.body));
    const st = (await call(t, "GET", `/inventory/purchase-orders/${po.id}/supplier-link`, { token: T().OWNER })).body;
    assert.equal(st.supplierStatus, "CHANGES_PROPOSED");
    const rid = st.responses[0].id;
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/supplier-responses/${rid}/decision`, { token: T().RECEPTION, body: { decision: "APPROVE" } })).status, 403);
    const ok = await call(t, "POST", `/inventory/purchase-orders/supplier-responses/${rid}/decision`, { token: T().OWNER, body: { decision: "APPROVE" } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const after = (await call(t, "GET", `/inventory/purchase-orders/${po.id}`, { token: T().OWNER })).body;
    assert.deepEqual([after.lines.find((l: any) => l.id === po.lines[0].id).qtyOrdered, after.total, after.supplierStatus, after.expectedAt.slice(0, 10)], [8, 1255, "CHANGES_APPROVED", "2027-01-20"]);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/supplier-responses/${rid}/decision`, { token: T().OWNER, body: { decision: "APPROVE" } })).body.replayed, true);
    assert.equal((await call(t, "POST", `/inventory/purchase-orders/supplier-responses/${rid}/decision`, { token: T().OWNER, body: { decision: "REJECT" } })).body.code, "ALREADY_DECIDED");
    assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: lab.orgId, action: "supplier_link.proposal_approved" } }));
  });

  it("parallel first answers: exactly one is recorded, the others replay it or are refused", async () => {
    const { po } = await sentPo();
    await issue(po.id);
    const token = await tokenOf(po.id);
    const rs = await Promise.all(Array.from({ length: 5 }, (_, i) => answer(token, { idempotencyKey: `idem-race-000${i}`, action: "ACCEPT" })));
    assert.equal(rs.filter((r) => r.body.status === "RECORDED").length, 1, JSON.stringify(rs.map((r) => r.body.status ?? r.body.code)));
    assert.ok(rs.every((r) => r.body.status === "RECORDED" || r.body.code === "LINK_USED"));
    assert.equal(await t.prisma.supplierOrderResponse.count({ where: { purchaseOrderId: po.id } }), 1);
  });
});
