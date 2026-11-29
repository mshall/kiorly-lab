import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { astmOrderRecord, WorklistService } from "../src/cloud/worklist.ts";
import { InMemoryWorklist } from "../src/simulator/device-simulator.ts";
import { newKey, tmp } from "./helpers.ts";

const item = { specimenBarcode: "SYN-SPEC-1", tests: ["HB", "WBC"], patientRef: "opaque-ref-1", priority: "STAT" as const };
describe("worklist download", () => {
  it("downloads from a source (the simulator implements it), caches encrypted, answers lookups", async () => {
    const dir = await tmp(); const key = newKey(); const src = new InMemoryWorklist([item]);
    const w = new WorklistService({ dir, key, source: src });
    assert.equal(await w.refresh("inst-1"), 1);
    assert.deepEqual(await w.lookup("inst-1", "SYN-SPEC-1"), item); assert.equal(await w.lookup("inst-1", "NOPE"), undefined);
    for (const f of await readdir(dir)) { const b = await readFile(join(dir, f)); assert.equal(b.includes(Buffer.from("SYN-SPEC-1")), false); assert.equal(b.includes(Buffer.from("opaque-ref")), false); }
  });
  it("serves from the encrypted cache after a restart (cloud outage), but not with another key", async () => {
    const dir = await tmp(); const key = newKey();
    await new WorklistService({ dir, key, source: new InMemoryWorklist([item]) }).refresh("inst-1");
    const dead = { fetch: async () => { throw new Error("cloud down"); } };
    assert.deepEqual(await new WorklistService({ dir, key, source: dead }).lookup("inst-1", "SYN-SPEC-1"), item);
    assert.equal(await new WorklistService({ dir, key: newKey(), source: dead }).lookup("inst-1", "SYN-SPEC-1"), undefined);
  });
  it("a stale cache is not served silently", async () => {
    let t = 0; const w = new WorklistService({ dir: await tmp(), key: newKey(), source: new InMemoryWorklist([item]), maxAgeMs: 1000, now: () => t });
    await w.refresh("inst-1"); t = 999; assert.ok(await w.lookup("inst-1", "SYN-SPEC-1")); t = 1001; assert.equal(await w.lookup("inst-1", "SYN-SPEC-1"), undefined);
  });
  it("a failing download keeps the previous cache", async () => {
    const dir = await tmp(); const key = newKey(); const src = new InMemoryWorklist([item]); const w = new WorklistService({ dir, key, source: src });
    await w.refresh("inst-1"); src.fetch = async () => { throw new Error("down"); };
    await assert.rejects(w.refresh("inst-1")); assert.ok(await w.lookup("inst-1", "SYN-SPEC-1"));
  });
  it("builds an ASTM order record from the cached item without patient data", () => {
    const r = astmOrderRecord(item); assert.equal(r, "O|1|SYN-SPEC-1||^^^HB\\^^^WBC|S"); assert.doesNotMatch(r, /opaque/);
  });
});
