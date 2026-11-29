import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createLogger, scrub } from "../src/core/log.ts";

describe("structured logs without PHI", () => {
  it("drops PHI-bearing keys and secrets", () => {
    const s = scrub({ payload: "MSH|x", patient: "A", patientId: "1", specimenId: "SYN-1", value: 5, key: "kxg_abc", token: "t", name: "n", bytes: 10, seq: 3, instrumentId: "inst-1" });
    assert.deepEqual(s, { bytes: 10, seq: 3, instrumentId: "inst-1" });
  });
  it("redacts strings that look like HL7 or ASTM content even under an innocent key", () => {
    assert.equal(scrub({ detail: "MSH|^~\\&|A|B" }).detail, "[redacted]");
    assert.equal(scrub({ detail: "H|\\^&|||x\rP|1" }).detail, "[redacted]");
    assert.equal(scrub({ detail: "\x0bMSH" }).detail, "[redacted]");
    assert.equal(scrub({ reason: "timeout" }).reason, "timeout");
  });
  it("keeps only primitives, truncates long strings, names errors without messages", () => {
    const s = scrub({ obj: { a: 1 }, arr: [1], long: "x".repeat(500), err: new Error("contains MSH|secret") });
    assert.equal(s.obj, undefined); assert.equal(s.arr, undefined); assert.equal((s.long as string).length, 200); assert.equal(s.err, "Error");
  });
  it("emits one JSON line per event and honours the level", () => {
    const lines: string[] = [];
    const l = createLogger({ level: "warn", sink: (x) => lines.push(x), now: () => new Date("2026-11-30T00:00:00Z") });
    l.info("a"); l.warn("b", { n: 1 });
    assert.equal(lines.length, 1);
    assert.deepEqual(JSON.parse(lines[0]), { ts: "2026-11-30T00:00:00.000Z", level: "warn", event: "b", n: 1 });
  });
});
