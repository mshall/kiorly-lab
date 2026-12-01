import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { GENESIS, nextChain, sealHashOf, stableStringify, type ChainRow } from "./audit-chain";

const row = (over: Partial<ChainRow> = {}): ChainRow => ({ id: "a1", orgId: "o1", actorId: "s1", action: "x.y", entityType: "T", entityId: "e1", meta: { b: 1, a: [2, { d: 1, c: 2 }] }, at: new Date("2026-12-01T10:00:00.123Z"), ...over });

describe("E48 audit hash chain (pure)", () => {
  it("stable JSON ignores key order and is unambiguous", () => {
    assert.equal(stableStringify({ b: 1, a: 2 }), stableStringify({ a: 2, b: 1 }));
    assert.equal(stableStringify({ a: [1, { y: 1, x: 2 }] }), '{"a":[1,{"x":2,"y":1}]}');
    assert.equal(stableStringify(undefined), "null");
    assert.notEqual(stableStringify({ a: "1" }), stableStringify({ a: 1 }));
  });
  it("the chain is deterministic and every field, and the order, changes the head", () => {
    const base = nextChain(GENESIS, row());
    assert.equal(base, nextChain(GENESIS, row({ meta: { a: [2, { c: 2, d: 1 }], b: 1 } })));
    for (const over of [{ id: "a2" }, { orgId: "o2" }, { actorId: null }, { action: "x.z" }, { entityType: "U" }, { entityId: "e2" }, { meta: { b: 2 } }, { at: new Date("2026-12-01T10:00:00.124Z") }]) assert.notEqual(nextChain(GENESIS, row(over)), base, JSON.stringify(over));
    const r2 = row({ id: "a2" });
    assert.notEqual(nextChain(nextChain(GENESIS, row()), r2), nextChain(nextChain(GENESIS, r2), row()), "order matters");
  });
  it("a seal hash covers every field of the checkpoint", () => {
    const core = { orgId: "o", seq: 1, rowCount: 5, lastAuditId: "z", lastAt: new Date("2026-12-01T10:00:00Z"), headHash: "h", prevSealHash: null };
    const h = sealHashOf(core);
    for (const over of [{ orgId: "p" }, { seq: 2 }, { rowCount: 6 }, { lastAuditId: "y" }, { lastAt: new Date("2026-12-01T10:00:01Z") }, { headHash: "g" }, { prevSealHash: "q" }]) assert.notEqual(sealHashOf({ ...core, ...over }), h, JSON.stringify(over));
  });
});
