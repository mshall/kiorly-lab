// F-03 follow-up (V20.2 section 12): the Lab outbox survives a long receiver outage. Real Postgres, fake clock (dispatchDue takes `now`), stub transport.
import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { OutboxDispatcher } from "../src/outbox/outbox.dispatcher";
import { type Lab, type TestApp, bootApp, makeLab } from "./helpers/app";

const H = 3_600_000;
describe("F-03 Lab outbox: long outage", () => {
  let t: TestApp, lab: Lab;
  const saved = { ...process.env };
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });
  afterEach(() => { for (const k of ["OUTBOX_DEAD_AFTER_MS", "OUTBOX_BREAKER_THRESHOLD", "OUTBOX_BREAKER_COOLDOWN_MS", "OUTBOX_PARKED_RETRY_MS"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

  /** a dispatcher with its own breaker state and a controllable receiver; `calls` records the event ids in delivery order */
  const make = (up: () => boolean) => {
    const calls: string[] = [];
    const transport = { deliver: async (m: { eventId: string }) => { calls.push(m.eventId); return up() ? { ok: true, status: 200 } : { ok: false, status: 503, error: "receiver down" }; } };
    const d = new OutboxDispatcher(t.prisma as never, transport as never, { record: async () => undefined } as never);
    d.random = () => 0.5;
    return { d, calls };
  };
  const row = (data: Record<string, unknown>) => t.prisma.outboxEvent.create({ data: { orgId: lab.orgId, type: "LabOrderStatusChanged", aggregateType: "LabOrder", payload: {}, status: "PENDING", ...data } as never });
  const state = async (id: string) => t.prisma.outboxEvent.findUniqueOrThrow({ where: { id } });

  it("a 6 hour outage kills nothing; after recovery the order's events arrive oldest first, exactly once", async () => {
    const t0 = new Date(Date.now() - 7 * H);
    let up = false;
    const { d, calls } = make(() => up);
    const key = `order:f03-a-${Date.now()}`;
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await row({ aggregateId: key, orderingKey: key, sequence: i, occurredAt: t0, nextAttemptAt: t0 })).id);
    for (let ms = 0; ms <= 6 * H; ms += 30_000) await d.dispatchDue(new Date(t0.getTime() + ms), 50); // 6 h of 30 s sweeps
    const mid = await t.prisma.outboxEvent.findMany({ where: { id: { in: ids } }, orderBy: { seq: "asc" } });
    assert.deepEqual(mid.map((r) => r.status), ["PENDING", "PENDING", "PENDING"], "no event died in 6 h of outage");
    assert.ok(mid[0]!.attempts > 10, `the head was parked, not dropped (attempts ${mid[0]!.attempts})`);
    assert.equal(mid[1]!.attempts + mid[2]!.attempts, 0, "followers wait behind their head");
    up = true;
    calls.length = 0;
    for (let i = 0; i < 6; i++) await d.dispatchDue(new Date(t0.getTime() + 6 * H + 2 * H + i * 60_000), 50);
    assert.deepEqual(calls.filter((c) => ids.includes(c)), ids, "delivered oldest first, once each");
    assert.ok((await t.prisma.outboxEvent.findMany({ where: { id: { in: ids } } })).every((r) => r.status === "SENT"));
  });

  it("past the horizon the row becomes a dead letter; a replay restarts the horizon from the replay", async () => {
    process.env.OUTBOX_DEAD_AFTER_MS = String(2 * H);
    const t0 = new Date(Date.now() - 4 * H);
    const { d } = make(() => false);
    const r1 = await row({ aggregateId: "f03-b1", occurredAt: t0, nextAttemptAt: t0 });
    await d.dispatchDue(new Date(t0.getTime() + H), 50);
    assert.equal((await state(r1.id)).status, "PENDING", "inside the horizon");
    await d.dispatchDue(new Date(t0.getTime() + 3 * H), 50);
    const dead = await state(r1.id);
    assert.equal(dead.status, "FAILED"); assert.ok(dead.deadLetteredAt);
    // an operator replay (lastReplayedAt) is the new anchor: the row is 4 h old but gets a fresh horizon
    const old = await row({ aggregateId: "f03-b2", status: "PENDING", occurredAt: t0, nextAttemptAt: t0, lastReplayedAt: new Date(t0.getTime() + 3 * H), replayCount: 1 });
    await d.dispatchDue(new Date(t0.getTime() + 3.5 * H), 50);
    assert.equal((await state(old.id)).status, "PENDING", "horizon runs from the replay, not from creation");
  });

  it("an open breaker holds the herd: one timed-out call, not one per row; one probe after the cooldown; recovery closes it", async () => {
    process.env.OUTBOX_BREAKER_THRESHOLD = "3";
    process.env.OUTBOX_BREAKER_COOLDOWN_MS = "30000";
    let up = false;
    const { d, calls } = make(() => up);
    const t0 = new Date(Date.now() - H);
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.push((await row({ aggregateId: `f03-c-${Date.now()}-${i}`, occurredAt: t0, nextAttemptAt: t0 })).id);
    const mine = new Set(ids);
    const n = () => calls.filter((c) => mine.has(c)).length;
    const r1 = await d.dispatchDue(new Date(t0.getTime() + 1000), 50);
    assert.equal(n(), 3, "the breaker opens after 3 failures and the other 27 rows are not called");
    assert.ok((r1.skippedByBreaker ?? 0) >= 27);
    assert.equal((await t.prisma.outboxEvent.count({ where: { id: { in: ids }, attempts: 0 } })), 27, "skipped rows spent no attempt");
    await d.dispatchDue(new Date(t0.getTime() + 20_000), 50);
    assert.equal(n(), 3, "still open inside the cooldown");
    await d.dispatchDue(new Date(t0.getTime() + 40_000), 50);
    assert.equal(n(), 4, "after the cooldown exactly one probe");
    up = true;
    await d.dispatchDue(new Date(t0.getTime() + 80_000), 50);
    await d.dispatchDue(new Date(t0.getTime() + 140_000), 50);
    assert.equal(await t.prisma.outboxEvent.count({ where: { id: { in: ids }, status: "SENT" } }), 30, "everything delivered after recovery");
    assert.ok(!d.breaker.openKeys().length, "closed again");
  });

  it("one organisation's failing receiver does not open the breaker for another organisation", async () => {
    process.env.OUTBOX_BREAKER_THRESHOLD = "2";
    const other = await makeLab(t);
    const t0 = new Date(Date.now() - H);
    const mkRow = (orgId: string, agg: string) => t.prisma.outboxEvent.create({ data: { orgId, type: "LabOrderStatusChanged", aggregateType: "LabOrder", aggregateId: agg, payload: {}, status: "PENDING", occurredAt: t0, nextAttemptAt: t0 } });
    const bad = await Promise.all([1, 2, 3].map((i) => mkRow(lab.orgId, `f03-d-bad-${i}`)));
    const good = await mkRow(other.orgId, "f03-d-good");
    const sent: string[] = [];
    const transport = { deliver: async (m: { orgId: string; eventId: string }) => { if (m.orgId === lab.orgId) return { ok: false, status: 503, error: "down" }; sent.push(m.eventId); return { ok: true, status: 200 }; } };
    const d = new OutboxDispatcher(t.prisma as never, transport as never, { record: async () => undefined } as never);
    await d.dispatchDue(new Date(t0.getTime() + 1000), 50);
    assert.ok(d.breaker.openKeys().includes(`${lab.orgId}|KIORLY`));
    assert.equal((await state(good.id)).status, "SENT");
    assert.ok(bad.length === 3);
  });

  it("report: waiting, retrying, parked and dead are counted without payloads", async () => {
    const o = await makeLab(t);
    const mk = (data: Record<string, unknown>) => t.prisma.outboxEvent.create({ data: { orgId: o.orgId, type: "LabOrderStatusChanged", aggregateType: "LabOrder", payload: {}, ...data } as never });
    await mk({ aggregateId: "r1", status: "PENDING", attempts: 0 }); await mk({ aggregateId: "r2", status: "PENDING", attempts: 3 });
    await mk({ aggregateId: "r3", status: "PENDING", attempts: 14 }); await mk({ aggregateId: "r4", status: "FAILED", attempts: 20, deadLetteredAt: new Date() });
    const rep = await t.outbox.report(o.orgId);
    assert.deepEqual([rep.waiting, rep.retrying, rep.parked, rep.dead], [1, 1, 1, 1]);
    assert.ok(!JSON.stringify(rep).includes("payload"));
  });
});
