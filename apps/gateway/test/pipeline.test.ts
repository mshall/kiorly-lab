import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isAcknowledgeable } from "../src/core/pipeline.ts";
import { astmCbc, hl7Malformed, hl7Oru } from "../src/simulator/fixtures.ts";
import { pipelineWithQueue } from "./support.ts";

const m = (protocol: "HL7_V2" | "ASTM_E1394", payload: string) => ({ instrumentId: "inst-1", protocol, payload, source: "t" });
describe("ingest pipeline", () => {
  it("stores valid HL7 and ASTM, counts them, and calls onStored", async () => {
    const { pipeline } = await pipelineWithQueue(); let n = 0; pipeline.onStored = () => n++;
    assert.equal(await pipeline.accept(m("HL7_V2", hl7Oru())), "STORED");
    assert.equal(await pipeline.accept(m("ASTM_E1394", astmCbc())), "STORED");
    assert.deepEqual([pipeline.stats.received, pipeline.stats.stored, n], [2, 2, 2]);
  });
  it("rejects malformed structures", async () => {
    const { pipeline } = await pipelineWithQueue();
    for (const [p, x] of [["HL7_V2", hl7Malformed()], ["HL7_V2", ""], ["HL7_V2", "MSH|a"], ["ASTM_E1394", "R|1|^^^HB|1\r"], ["ASTM_E1394", "x".repeat(200_000)]] as const) assert.equal(await pipeline.accept(m(p, x)), "REJECTED_MALFORMED", String(x).slice(0, 20));
    assert.equal(pipeline.stats.malformed, 5);
  });
  it("duplicate, then backpressure; only STORED and DUPLICATE may be acknowledged", async () => {
    const { pipeline } = await pipelineWithQueue({ maxItems: 1 });
    assert.equal(await pipeline.accept(m("HL7_V2", hl7Oru())), "STORED");
    assert.equal(await pipeline.accept(m("HL7_V2", hl7Oru())), "DUPLICATE");
    assert.equal(await pipeline.accept(m("HL7_V2", hl7Oru({ control: "X2" }))), "BACKPRESSURE");
    assert.deepEqual((["STORED", "DUPLICATE", "REJECTED_MALFORMED", "BACKPRESSURE", "ERROR"] as const).map(isAcknowledgeable), [true, true, false, false, false]);
  });
  it("a storage failure is an ERROR verdict, never a silent success", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    queue.enqueue = async () => { throw new Error("disk full"); };
    assert.equal(await pipeline.accept(m("HL7_V2", hl7Oru())), "ERROR"); assert.equal(pipeline.stats.errors, 1);
  });
});
