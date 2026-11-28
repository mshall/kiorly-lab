import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bytesToBase64, canApply, canReset, confirmMatches, daysLeft, missingFields, type ApplyGate, type ResetSummary } from "./catalogue-bulk.logic";

const sum = (o: Partial<ResetSummary> = {}): ResetSummary => ({ confirmName: "Nile Lab", confirmWord: "RESET", undoDays: 30, remove: { tests: 10, activeTests: 9, panels: 2, prices: 12 }, keep: { orders: 5, invoices: 3, results: 20, resultFields: 15, referenceIntervals: 30, referenceList: 100 }, openOrders: { count: 0, examples: [] }, kiorexConnected: false, undo: null, ...o });

describe("reset gate", () => {
  it("matches the lab name or the word, ignoring case, spacing and Unicode form; never an empty string", () => {
    assert.equal(confirmMatches("nile  lab ", "Nile Lab", "RESET"), true); assert.equal(confirmMatches("reset", "Nile Lab", "RESET"), true);
    assert.equal(confirmMatches("", "Nile Lab", "RESET"), false); assert.equal(confirmMatches("Nile", "Nile Lab", "RESET"), false);
    assert.equal(confirmMatches("مختبر النيل", "مختبر النيل", "RESET"), true); assert.equal(confirmMatches("é", "é", "RESET"), true);
  });
  it("the destructive button is disabled until everything is valid", () => {
    const base = { typed: "RESET", summary: sum(), ackOpenOrders: false, pending: false };
    assert.equal(canReset(base), true);
    assert.equal(canReset({ ...base, typed: "RES" }), false); assert.equal(canReset({ ...base, summary: undefined }), false); assert.equal(canReset({ ...base, pending: true }), false);
    assert.equal(canReset({ ...base, summary: sum({ remove: { tests: 0, activeTests: 0, panels: 0, prices: 0 } }) }), false, "nothing to reset");
    assert.equal(canReset({ ...base, summary: sum({ openOrders: { count: 3, examples: [] } }) }), false, "open orders must be acknowledged");
    assert.equal(canReset({ ...base, ackOpenOrders: true, summary: sum({ openOrders: { count: 3, examples: [] } }) }), true);
  });
  it("counts the days left in the undo window", () => {
    const now = Date.parse("2026-11-29T00:00:00Z");
    assert.equal(daysLeft("2026-12-29T00:00:00Z", now), 30); assert.equal(daysLeft("2026-11-29T12:00:00Z", now), 1); assert.equal(daysLeft("2026-11-01T00:00:00Z", now), 0);
  });
});

describe("import gate", () => {
  const g = (o: Partial<ApplyGate> = {}): ApplyGate => ({ summary: { rows: 3, create: 2, update: 1, unchanged: 0, skip: 0, errors: 0, warnings: 0 }, stale: false, pending: false, skipInvalid: false, mode: "ADD_ONLY", typed: "", confirmName: "Nile Lab", confirmWord: "RESET", ackOpenOrders: false, openOrders: 0, ...o });
  it("mapping: code, a name, and (unless updating) price and specimen", () => {
    assert.deepEqual(missingFields({}, "ADD_ONLY"), ["code", "nameEn", "price", "specimenType"]); assert.deepEqual(missingFields({ code: 0, nameAr: 1 }, "UPDATE"), []);
  });
  it("applies only a clean, fresh dry run; invalid rows need the explicit choice", () => {
    assert.equal(canApply(g()), true); assert.equal(canApply(g({ stale: true })), false); assert.equal(canApply(g({ pending: true })), false);
    const bad = { rows: 3, create: 1, update: 0, unchanged: 0, skip: 0, errors: 2, warnings: 0 };
    assert.equal(canApply(g({ summary: bad })), false); assert.equal(canApply(g({ summary: bad, skipInvalid: true })), true);
    assert.equal(canApply(g({ summary: { ...bad, create: 0, errors: 3 }, skipInvalid: true })), false, "nothing valid to import");
  });
  it("replace also needs the typed confirmation and the open orders acknowledgement", () => {
    assert.equal(canApply(g({ mode: "REPLACE" })), false); assert.equal(canApply(g({ mode: "REPLACE", typed: "reset" })), true);
    assert.equal(canApply(g({ mode: "REPLACE", typed: "reset", openOrders: 2 })), false); assert.equal(canApply(g({ mode: "REPLACE", typed: "reset", openOrders: 2, ackOpenOrders: true })), true);
  });
  it("base64 of bytes round trips", () => { const b = new Uint8Array(70_000).map((_v, i) => i % 251); assert.deepEqual(new Uint8Array(Buffer.from(bytesToBase64(b), "base64")), b); });
});
