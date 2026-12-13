import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";
import { post } from "./helpers/hmac";
import { ElectronicOrdersService, INBOX_CONSUMER } from "../src/modules/electronic-orders/electronic-orders.service";

/** E46 inbound inbox: flag OFF is today's behaviour; flag ON gives idempotent claim-then-handle, backoff, DEAD state, audited org-scoped replay. */
describe("E46 inbound inbox and dead-letter on the electronic-order intake", () => {
  let t: TestApp, a: Lab, b: Lab, clinicA: { key: string; secret: string };
  const PATH = "/integration/v1/lab-order-events";
  const prescriber = { id: "dr_1", name: "Dr Issuer Synthetic", licenceNo: "SYN-LIC-1", licenceVerified: true, profession: "PHYSICIAN", specialty: "Internal medicine" };
  const issued = (id: string, version = 1, over: Record<string, unknown> = {}) => ({
    eventId: `evt_${randomUUID()}`, type: "LabOrderIssued", aggregateType: "LabOrderDocument", aggregateId: id, target: "KIOREX", occurredAt: new Date().toISOString(),
    data: { labOrderId: version === 1 ? id : `${id}:v${version}`, issuerKind: "KIORLY_CLINIC", encounterId: "enc_1", clinicId: "clinic_1", patientRef: `sub_${id}`, version, priority: "ROUTINE", collectionType: "LAB_VISIT", tests: [{ code: "GLU", nameEn: "Fasting glucose" }], issuedAt: new Date(Date.now() - 60_000).toISOString(), digestSha256: ("d" + version).repeat(32).slice(0, 64), trustLevel: "PLATFORM_ATTESTED", prescriber, consentToken: "ct_synthetic_001", ...over },
  });
  const send = (e: unknown) => post(t, clinicA, PATH, e);
  const svc = () => t.app.get(ElectronicOrdersService) as any;
  const rows = (orgId = a.orgId) => t.prisma.inboxEvent.findMany({ where: { orgId }, orderBy: { createdAt: "asc" } });

  before(async () => {
    t = await bootApp(); a = await makeLab(t); b = await makeLab(t);
    clinicA = (await call(t, "POST", "/integration-clients", { token: a.tokens.OWNER, body: { source: "KIORLY_CLINIC" } })).body;
  });
  after(async () => { delete process.env.LAB_INBOX_ELECTRONIC_ORDERS; await t.close(); });

  it("flag OFF (default): intake behaves as before and writes no inbox row", async () => {
    delete process.env.LAB_INBOX_ELECTRONIC_ORDERS;
    const e = issued("lo_off1");
    assert.equal((await send(e)).body.status, "AVAILABLE");
    assert.equal((await send(e)).body.duplicate, true);
    assert.equal(await t.prisma.inboxEvent.count({ where: { orgId: a.orgId } }), 0);
  });

  it("flag ON: applied once, duplicates ignored, permanent answers unchanged and never queued", async () => {
    process.env.LAB_INBOX_ELECTRONIC_ORDERS = "on";
    const e = issued("lo_on1");
    const r = await send(e);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.duplicate, r.body.status], [false, "AVAILABLE"]);
    assert.equal((await send(e)).body.duplicate, true);
    const rs = await rows();
    assert.equal(rs.length, 1);
    assert.deepEqual([rs[0]!.state, rs[0]!.attempts, rs[0]!.consumer], ["PROCESSED", 1, INBOX_CONSUMER]);
    // same version, changed content: the sender still gets 409 DIGEST_CONFLICT, nothing is queued for retry
    const changed = await send({ ...issued("lo_on1", 1, { digestSha256: "e".repeat(64) }), eventId: "evt_changed_on" });
    assert.equal(changed.status, 409); assert.equal(changed.body.code, "DIGEST_CONFLICT");
    assert.equal((await send({ ...issued("lo_bad"), data: { labOrderId: "lo_bad" } })).status, 400);
    assert.equal((await rows()).length, 1, "permanent failures leave no inbox row");
    assert.equal(await t.prisma.electronicOrderEvent.count({ where: { orgId: a.orgId, eventId: "evt_changed_on" } }), 0, "a refused event leaves no stored trace (same transaction)");
  });

  it("parallel duplicates: the effect is applied by exactly one", async () => {
    process.env.LAB_INBOX_ELECTRONIC_ORDERS = "on";
    const e = issued("lo_par1");
    const rs = await Promise.all(Array.from({ length: 6 }, () => send(e)));
    assert.ok(rs.every((r) => r.status === 200), JSON.stringify(rs.map((r) => r.status)));
    assert.equal(rs.filter((r) => r.body.duplicate === false).length, 1, "one applied, the rest duplicates");
    assert.equal(await t.prisma.electronicLabOrder.count({ where: { orgId: a.orgId, labOrderId: "lo_par1" } }), 1);
    assert.equal(await t.prisma.inboxEvent.count({ where: { orgId: a.orgId, eventId: e.eventId } }), 1);
  });

  it("transient failure: 503 for the sender, backoff before the next attempt, applied on retry, no half-written state", async () => {
    process.env.LAB_INBOX_ELECTRONIC_ORDERS = "on";
    const s = svc(); const real = s.issued.bind(s);
    s.issued = async () => { throw new Error("connection reset (simulated)"); };
    try {
      const e = issued("lo_tr1");
      const r1 = await send(e);
      assert.equal(r1.status, 503); assert.equal(r1.body.code, "INBOX_RETRY_SCHEDULED");
      let row = await t.prisma.inboxEvent.findFirstOrThrow({ where: { orgId: a.orgId, eventId: e.eventId } });
      assert.deepEqual([row.state, row.attempts], ["FAILED", 1]);
      assert.match(row.lastError ?? "", /connection reset/);
      assert.equal(await t.prisma.electronicOrderEvent.count({ where: { orgId: a.orgId, eventId: e.eventId } }), 0, "the failed attempt rolled back with its inbox claim");
      // a retry before nextAttemptAt is refused with the same 503 (not due), without counting an attempt
      await t.prisma.inboxEvent.update({ where: { id: row.id }, data: { nextAttemptAt: new Date(Date.now() + 3_600_000) } });
      const r2 = await send(e);
      assert.equal(r2.status, 503);
      assert.equal((await t.prisma.inboxEvent.findUniqueOrThrow({ where: { id: row.id } })).attempts, 1);
      // service recovers, the retry is due: applied exactly once
      s.issued = real;
      await t.prisma.inboxEvent.update({ where: { id: row.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
      const r3 = await send(e);
      assert.equal(r3.status, 200, JSON.stringify(r3.body)); assert.equal(r3.body.duplicate, false);
      row = await t.prisma.inboxEvent.findUniqueOrThrow({ where: { id: row.id } });
      assert.deepEqual([row.state, row.attempts, row.lastError], ["PROCESSED", 2, null]);
      assert.equal(await t.prisma.electronicLabOrder.count({ where: { orgId: a.orgId, labOrderId: "lo_tr1" } }), 1);
    } finally { s.issued = real; }
  });

  it("dead letter after the retry budget, listed for the operator, then replayed with permission, audit and organisation scope", async () => {
    process.env.LAB_INBOX_ELECTRONIC_ORDERS = "on";
    const s = svc(); const real = s.issued.bind(s);
    s.issued = async () => { throw new Error("disk full (simulated)"); };
    const e = issued("lo_dead1");
    try {
      let last: any;
      for (let i = 0; i < 5; i++) {
        last = await send(e);
        await t.prisma.inboxEvent.updateMany({ where: { orgId: a.orgId, eventId: e.eventId, state: "FAILED" }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
      }
      assert.equal(last.status, 200); assert.equal(last.body.deadLettered, true); assert.equal(last.body.code, "INBOX_DEAD_LETTERED");
      const row = await t.prisma.inboxEvent.findFirstOrThrow({ where: { orgId: a.orgId, eventId: e.eventId } });
      assert.deepEqual([row.state, row.attempts], ["DEAD", 5]);
      assert.ok(await t.prisma.auditLog.findFirst({ where: { orgId: a.orgId, action: "inbox.dead_lettered", entityId: e.eventId } }), "dead-lettering is audited");
      assert.equal((await send(e)).body.deadLettered, true, "a DEAD event is not retried by the sender");
    } finally { s.issued = real; }
    // visibility: permission and organisation scope
    const dead = await call(t, "GET", "/ops/inbox?state=DEAD", { token: a.tokens.OWNER });
    assert.equal(dead.status, 200);
    assert.deepEqual(dead.body.map((r: any) => r.eventId), [e.eventId]);
    assert.ok(!JSON.stringify(dead.body).includes("patientRef"), "the list never exposes the payload");
    assert.equal((await call(t, "GET", "/ops/inbox", { token: a.tokens.RECEPTION })).status, 403);
    assert.equal((await call(t, "GET", "/ops/inbox?state=DEAD", { token: b.tokens.OWNER })).body.length, 0, "another organisation sees nothing");
    assert.equal((await call(t, "GET", "/ops/inbox/summary", { token: a.tokens.OWNER })).status, 200);
    // replay: forbidden without permission, a no-op for another organisation, works for the owner
    const body = { consumer: INBOX_CONSUMER, eventIds: [e.eventId] };
    assert.equal((await call(t, "POST", "/ops/inbox/replay", { token: a.tokens.RECEPTION, body })).status, 403);
    assert.equal((await call(t, "POST", "/ops/inbox/replay", { token: b.tokens.OWNER, body })).body.results[0].outcome, "NOT_FOUND");
    assert.equal((await t.prisma.inboxEvent.findFirstOrThrow({ where: { orgId: a.orgId, eventId: e.eventId } })).state, "DEAD", "another organisation's replay changed nothing");
    const rp = await call(t, "POST", "/ops/inbox/replay", { token: a.tokens.OWNER, body });
    assert.equal(rp.status, 201, JSON.stringify(rp.body));
    assert.equal(rp.body.results[0].outcome, "APPLIED");
    assert.equal(await t.prisma.electronicLabOrder.count({ where: { orgId: a.orgId, labOrderId: "lo_dead1" } }), 1);
    assert.equal((await t.prisma.inboxEvent.findFirstOrThrow({ where: { orgId: a.orgId, eventId: e.eventId } })).state, "PROCESSED");
    assert.equal((await call(t, "POST", "/ops/inbox/replay", { token: a.tokens.OWNER, body })).body.results[0].outcome, "DUPLICATE_IGNORED", "replay twice applies once");
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { orgId: a.orgId, action: "inbox.replay" } });
    assert.equal(audit.actorId, a.staff.OWNER.id);
    assert.equal((await call(t, "POST", "/ops/inbox/replay", { token: a.tokens.OWNER, body: { consumer: INBOX_CONSUMER, eventIds: [] } })).status, 400);
  });

  it("the backoff is exponential, capped and jittered, and the retry budget is five", async () => {
    const { backoffMs: inboxBackoffMs, defaultRetry: defaultInboxRetry } = (await import("@kiorly/engines")).eventInbox;
    const hi = defaultInboxRetry(() => 0.999999);
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => inboxBackoffMs(n, hi)), [999, 1999, 3999, 7999, 15999, 31999, 59999, 59999, 59999]);
    assert.equal(inboxBackoffMs(3, defaultInboxRetry(() => 0)), 0);
    assert.equal(hi.maxAttempts, 5);
  });
});
