// E39/E46 (Phase 0 estimate-engine test pass): Lab outbox dispatchers running in parallel deliver each event once. Real Postgres, counting transport stub.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { OutboxDispatcher } from "../src/outbox/outbox.dispatcher";
import { type Lab, type TestApp, bootApp, makeLab } from "./helpers/app";

describe("E39 Lab outbox: one delivery per event under parallel dispatchers", () => {
  let t: TestApp, lab: Lab;
  before(async () => { t = await bootApp(); lab = await makeLab(t); });
  after(async () => { await t.close(); });
  it("4 parallel dispatchers deliver each of 25 events exactly once", async () => {
    const delivered = new Map<string, number>();
    const transport = { deliver: async (m: { eventId: string }) => { await new Promise((r) => setTimeout(r, 5)); delivered.set(m.eventId, (delivered.get(m.eventId) ?? 0) + 1); return { ok: true, status: 200 }; } };
    const ids: string[] = [];
    for (let i = 0; i < 25; i++) ids.push((await t.prisma.outboxEvent.create({ data: { orgId: lab.orgId, type: "LabOrderStatusChanged", aggregateType: "LabOrder", aggregateId: `e39-${i}`, payload: { i }, status: "PENDING", nextAttemptAt: new Date(Date.now() - 1000) } })).id);
    const mk = () => new OutboxDispatcher(t.prisma as never, transport as never, { record: async () => undefined } as never);
    await Promise.all(Array.from({ length: 4 }, () => mk().dispatchDue(new Date(), 5000)));
    const counts = ids.map((id) => delivered.get(id) ?? 0);
    assert.ok(counts.every((c) => c === 1), `deliveries per event: max ${Math.max(...counts)}, total ${counts.reduce((a, b) => a + b, 0)} for ${ids.length} events`);
    assert.equal(await t.prisma.outboxEvent.count({ where: { id: { in: ids }, status: "SENT" } }), 25);
  });
});
