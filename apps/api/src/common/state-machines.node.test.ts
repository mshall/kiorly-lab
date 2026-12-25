import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import type { OrderItemStatus, OrderStatus, SpecimenStatus } from "../generated/prisma/client";
import { PR_TRANSITIONS, canMove } from "../modules/central-procurement/procurement.logic";
import { ITEM_RANK, deriveOrderStatus } from "./order-status";

/** E44: Lab's deterministic domain state machines, pinned as tables and properties (no engine needed: these are Lab's own rules, this is their regression suite). */
describe("E44 procurement request machine", () => {
  const states = Object.keys(PR_TRANSITIONS);
  it("terminal states have no exit and every state is reachable from DRAFT", () => {
    for (const s of ["REJECTED", "ORDERED", "CANCELLED"]) assert.deepEqual(PR_TRANSITIONS[s], [], s);
    const seen = new Set(["DRAFT"]); const q = ["DRAFT"];
    while (q.length) for (const n of PR_TRANSITIONS[q.shift()!]!) if (!seen.has(n)) { seen.add(n); q.push(n); }
    assert.deepEqual([...seen].sort(), [...states].sort());
  });
  it("canMove agrees with the table for every ordered pair; no self loops; every target is a known state", () => {
    for (const a of states) for (const b of states) assert.equal(canMove(a, b), PR_TRANSITIONS[a]!.includes(b), `${a}->${b}`);
    for (const a of states) { assert.equal(canMove(a, a), false, `${a} self`); for (const b of PR_TRANSITIONS[a]!) assert.ok(states.includes(b), `${a}->${b}`); }
    assert.equal(canMove("NOPE", "DRAFT"), false);
  });
  it("approval can only be reached from SUBMITTED (a request cannot skip review)", () => {
    for (const a of states) assert.equal(canMove(a, "APPROVED"), a === "SUBMITTED", a);
  });
});

const ITEM: OrderItemStatus[] = ["PENDING", "IN_PROGRESS", "RESULTED", "VALIDATED", "RELEASED", "CANCELLED"];
const SPEC: SpecimenStatus[] = ["PENDING_COLLECTION", "COLLECTED", "IN_TRANSIT", "RECEIVED", "PROCESSING", "STORED", "DISPOSED", "REJECTED"];
const ORDER: OrderStatus[] = ["DRAFT", "AWAITING_COLLECTION", "COLLECTED", "IN_LAB", "PARTIALLY_RESULTED", "AWAITING_VALIDATION", "VALIDATED", "RELEASED", "CANCELLED"];
const derive = (items: OrderItemStatus[], specimens: SpecimenStatus[], current: OrderStatus = "AWAITING_COLLECTION", cancelled = false) => deriveOrderStatus({ cancelled, items, specimens, current });

describe("E44 order status is a pure function of items and specimens", () => {
  const arbItems = fc.array(fc.constantFrom(...ITEM), { minLength: 0, maxLength: 6 });
  const arbSpec = fc.array(fc.constantFrom(...SPEC), { minLength: 0, maxLength: 4 });
  const arbOrder = fc.constantFrom(...ORDER);
  it("always returns a known status; cancelled wins; all-cancelled items cancel the order", () => {
    fc.assert(fc.property(arbItems, arbSpec, arbOrder, fc.boolean(), (i, s, c, x) => {
      const r = derive(i, s, c, x);
      assert.ok(ORDER.includes(r));
      if (x) assert.equal(r, "CANCELLED");
      if (i.length > 0 && i.every((v) => v === "CANCELLED")) assert.equal(r, "CANCELLED");
    }), { numRuns: 500 });
  });
  it("released only when every live item is released; validated only when every live item is at least validated", () => {
    fc.assert(fc.property(arbItems, arbSpec, arbOrder, (i, s, c) => {
      const live = i.filter((v) => v !== "CANCELLED"); const r = derive(i, s, c);
      if (r === "RELEASED") assert.ok(live.length > 0 && live.every((v) => ITEM_RANK[v] === 4));
      if (r === "VALIDATED") assert.ok(live.length > 0 && live.every((v) => ITEM_RANK[v] >= 3));
      if (r === "AWAITING_VALIDATION") assert.ok(live.every((v) => ITEM_RANK[v] >= 2));
    }), { numRuns: 500 });
  });
  it("monotone: advancing one item never moves the order backwards", () => {
    const order = (st: OrderStatus) => ["DRAFT", "AWAITING_COLLECTION", "COLLECTED", "IN_LAB", "PARTIALLY_RESULTED", "AWAITING_VALIDATION", "VALIDATED", "RELEASED"].indexOf(st);
    fc.assert(fc.property(fc.array(fc.constantFrom<OrderItemStatus>("PENDING", "IN_PROGRESS", "RESULTED", "VALIDATED", "RELEASED"), { minLength: 1, maxLength: 5 }), arbSpec, fc.nat(), (i, s, k) => {
      const idx = k % i.length; const next = [...i]; const rank = ITEM_RANK[next[idx]!];
      next[idx] = (["PENDING", "IN_PROGRESS", "RESULTED", "VALIDATED", "RELEASED"] as OrderItemStatus[])[Math.min(4, rank + 1)]!;
      assert.ok(order(derive(next, s, "IN_LAB")) >= order(derive(i, s, "IN_LAB")));
    }), { numRuns: 500 });
  });
  it("an order with no items and no live specimens stays DRAFT only while it is a draft", () => {
    assert.equal(derive([], [], "DRAFT"), "DRAFT");
    assert.equal(derive([], [], "AWAITING_COLLECTION"), "AWAITING_COLLECTION");
  });
});
