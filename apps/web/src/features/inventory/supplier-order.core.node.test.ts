import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAnswer, errorKey, newAnswerKey } from "./supplier-order.core";

const lines = [{ lineId: "l1", description: "A", quantity: 10 }, { lineId: "l2", description: "B", quantity: 5 }];
describe("supplier order page rules (contracts 1.45.0, Lab)", () => {
  it("accept is bare; decline needs a reason", () => {
    assert.deepEqual(buildAnswer("ACCEPT", {}, lines, "k-12345678"), { ok: true, body: { idempotencyKey: "k-12345678", action: "ACCEPT" } });
    assert.deepEqual(buildAnswer("DECLINE", { reason: "  " }, lines, "k-12345678"), { ok: false, error: "supLink.needReason" });
    const declined = buildAnswer("DECLINE", { reason: "Out of stock" }, lines, "k-12345678");
    assert.ok(declined.ok);
    assert.equal(declined.body.reason, "Out of stock");
  });
  it("a proposal sends only changed lines and a valid date, and needs at least one change", () => {
    assert.deepEqual(buildAnswer("PROPOSE_CHANGES", { qty: { l1: "10", l2: "3" } }, lines, "k-12345678"), { ok: true, body: { idempotencyKey: "k-12345678", action: "PROPOSE_CHANGES", lines: [{ lineId: "l2", quantity: 3 }] } });
    assert.deepEqual(buildAnswer("PROPOSE_CHANGES", { qty: { l1: "10" } }, lines, "k-12345678"), { ok: false, error: "supLink.needChange" });
    assert.deepEqual(buildAnswer("PROPOSE_CHANGES", { qty: { l1: "-1" } }, lines, "k-12345678"), { ok: false, error: "supLink.badQty" });
    assert.deepEqual(buildAnswer("PROPOSE_CHANGES", { date: "2026-12-12" }, lines, "k-12345678"), { ok: true, body: { idempotencyKey: "k-12345678", action: "PROPOSE_CHANGES", proposedDeliveryDate: "2026-12-12" } });
  });
  it("errors map to their own message; unknown codes are generic; keys fit the contract pattern", () => {
    assert.equal(errorKey("LINK_EXPIRED"), "supLink.err.LINK_EXPIRED"); assert.equal(errorKey("NOPE"), "supLink.err.GENERIC"); assert.equal(errorKey(undefined), "supLink.err.GENERIC");
    assert.match(newAnswerKey(() => "0b4c-9e"), /^[A-Za-z0-9._:-]{8,128}$/);
  });
});
