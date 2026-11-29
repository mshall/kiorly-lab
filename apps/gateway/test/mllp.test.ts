import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { attachMllp, buildAck, frameMllp, MllpDecoder, MllpFrameError } from "../src/protocols/mllp.ts";
import { hl7Malformed, hl7Oru } from "../src/simulator/fixtures.ts";
import { MemStream, pipelineWithQueue } from "./support.ts";
import { sleep, waitFor } from "./helpers.ts";

describe("MLLP framing", () => {
  it("decodes one frame, split chunks, coalesced frames and ignores junk before <VT>", () => {
    const d = new MllpDecoder(); const f = frameMllp("MSH|a\r");
    assert.deepEqual(d.push(f), ["MSH|a\r"]);
    assert.deepEqual(d.push(f.subarray(0, 4)), []); assert.deepEqual(d.push(f.subarray(4)), ["MSH|a\r"]);
    assert.deepEqual(d.push(Buffer.concat([f, frameMllp("MSH|b\r")])), ["MSH|a\r", "MSH|b\r"]);
    assert.deepEqual(d.push(Buffer.concat([Buffer.from("garbage"), f])), ["MSH|a\r"]);
  });
  it("splits the end block across chunks", () => {
    const d = new MllpDecoder(); const f = frameMllp("MSH|a\r");
    assert.deepEqual(d.push(f.subarray(0, f.length - 1)), []); assert.deepEqual(d.push(f.subarray(f.length - 1)), ["MSH|a\r"]);
  });
  it("refuses frames over the size limit", () => { assert.throws(() => new MllpDecoder(50).push(Buffer.concat([Buffer.from([0x0b]), Buffer.alloc(100, 0x41)])), MllpFrameError); });
  it("builds an ACK that echoes the control id and swaps sender and receiver", () => {
    const a = buildAck(hl7Oru({ control: "CTRL9" }), "AA", "stored");
    assert.match(a, /^MSH\|\^~\\&\|KIORLY-GATEWAY\|LAB\|SimAnalyzer\|LAB\|\d{14}\|\|ACK\|ACKCTRL9\|P\|2\.5\r/);
    assert.match(a, /MSA\|AA\|CTRL9\|stored\r$/);
  });
  it("builds a usable ACK even from garbage", () => { assert.match(buildAck("garbage", "AR", "bad"), /MSA\|AR\|\|bad/); });
});

describe("MLLP session", () => {
  it("ACKs AA only after the message is durable, in order", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    const s = new MemStream(); attachMllp(s, { instrumentId: "inst-1", pipeline, source: "t" });
    s.feed(Buffer.concat([frameMllp(hl7Oru({ control: "A1" })), frameMllp(hl7Oru({ control: "A2" }))]));
    await waitFor(() => s.out.length === 2);
    assert.match(s.out[0].toString(), /MSA\|AA\|A1\|stored/); assert.match(s.out[1].toString(), /MSA\|AA\|A2\|stored/);
    assert.equal(queue.depth(), 2);
  });
  it("does not ACK while the write is still in flight", async () => {
    const { pipeline } = await pipelineWithQueue();
    let release!: () => void; const gate = new Promise<void>((r) => (release = r));
    const orig = pipeline.accept.bind(pipeline);
    pipeline.accept = async (m) => { await gate; return orig(m); };
    const s = new MemStream(); attachMllp(s, { instrumentId: "inst-1", pipeline, source: "t" });
    s.feed(frameMllp(hl7Oru()));
    await sleep(60); assert.equal(s.out.length, 0, "no ACK before the durable write");
    release(); await waitFor(() => s.out.length === 1);
  });
  it("answers AR for a malformed message and stores nothing in the queue", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    const s = new MemStream(); attachMllp(s, { instrumentId: "inst-1", pipeline, source: "t" });
    s.feed(frameMllp(hl7Malformed())); await waitFor(() => s.out.length === 1);
    assert.match(s.out[0].toString(), /MSA\|AR\|/); assert.equal(queue.depth(), 0); assert.equal(queue.deadLetterCount(), 1);
  });
  it("answers AE (retry) and does not lose the message when the queue is full", async () => {
    const { pipeline } = await pipelineWithQueue({ maxItems: 1 });
    const s = new MemStream(); attachMllp(s, { instrumentId: "inst-1", pipeline, source: "t" });
    s.feed(frameMllp(hl7Oru({ control: "F1" }))); s.feed(frameMllp(hl7Oru({ control: "F2" })));
    await waitFor(() => s.out.length === 2);
    assert.match(s.out[0].toString(), /MSA\|AA\|F1/); assert.match(s.out[1].toString(), /MSA\|AE\|F2\|gateway cannot store now/);
    assert.equal(pipeline.stats.backpressure, 1);
  });
  it("an identical resend is acknowledged as a duplicate and stored once", async () => {
    const { pipeline, queue } = await pipelineWithQueue();
    const s = new MemStream(); attachMllp(s, { instrumentId: "inst-1", pipeline, source: "t" });
    s.feed(frameMllp(hl7Oru())); s.feed(frameMllp(hl7Oru())); await waitFor(() => s.out.length === 2);
    assert.match(s.out[1].toString(), /duplicate stored/); assert.equal(queue.depth(), 1);
  });
  it("closes the connection on an oversize frame", async () => {
    const { pipeline } = await pipelineWithQueue();
    const s = new MemStream(); attachMllp(s, { instrumentId: "inst-1", pipeline, source: "t", maxBytes: 100 });
    s.feed(Buffer.concat([Buffer.from([0x0b]), Buffer.alloc(300, 0x41)]));
    assert.equal(s.closed, true);
  });
});
