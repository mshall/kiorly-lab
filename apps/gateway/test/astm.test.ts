import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ACK, astmChecksum, AstmSession, buildFrame, ENQ, EOT, NAK } from "../src/protocols/astm.ts";
import { astmCbc, astmMalformed } from "../src/simulator/fixtures.ts";
import { MemStream, pipelineWithQueue } from "./support.ts";
import { sleep, waitFor } from "./helpers.ts";

const enq = Buffer.from([ENQ]), eot = Buffer.from([EOT]);
async function session(o: { framing?: "lowlevel" | "raw"; rawAck?: boolean; maxItems?: number } = {}) {
  const p = await pipelineWithQueue({ maxItems: o.maxItems }); const s = new MemStream();
  const a = new AstmSession(s, { instrumentId: "inst-1", pipeline: p.pipeline, source: "t", framing: o.framing, rawAck: o.rawAck });
  return { ...p, s, a };
}

describe("ASTM E1381 low-level", () => {
  it("checksum is the byte sum mod 256 in two uppercase hex digits", () => {
    assert.equal(astmChecksum(Buffer.from("1H|\\^&\r\x03")), (Buffer.from("1H|\\^&\r\x03").reduce((a, b) => a + b, 0) & 0xff).toString(16).toUpperCase().padStart(2, "0"));
    assert.equal(astmChecksum(Buffer.from([0xff, 0x02])), "01");
  });
  it("ENQ is ACKed, a good frame is ACKed, the message is stored once the L record frame is durable", async () => {
    const { s, queue } = await session();
    s.feed(enq); await waitFor(() => s.out.length === 1); assert.equal(s.out[0][0], ACK);
    s.feed(buildFrame(1, astmCbc())); await waitFor(() => s.out.length === 2);
    assert.equal(s.out[1][0], ACK); assert.equal(queue.depth(), 1);
    s.feed(eot); await sleep(30); assert.equal(queue.depth(), 1, "EOT after a complete message adds nothing");
    assert.equal((await queue.peek())?.payload, astmCbc());
  });
  it("assembles a message split over several frames (ETB intermediate, ETX last) with frame numbers 1..7,0", async () => {
    const { s, queue } = await session(); const m = astmCbc(); const parts = [m.slice(0, 60), m.slice(60, 120), m.slice(120)];
    s.feed(enq);
    for (let i = 0; i < parts.length; i++) { s.feed(buildFrame(i + 1, parts[i], i === parts.length - 1)); await waitFor(() => s.out.length === i + 2); assert.equal(s.out[i + 1][0], ACK); }
    assert.equal((await queue.peek())?.payload, m);
    // frame numbering wraps 7 -> 0
    const big = Array.from({ length: 9 }, (_, i) => `C|${i + 1}|I|comment ${i}\r`).join("");
    const s2 = await session(); s2.s.feed(enq);
    const text = "H|\\^&|||x\r" + big + "L|1|N\r"; const chunks = text.match(/[\s\S]{1,20}/g)!;
    for (let i = 0; i < chunks.length; i++) { s2.s.feed(buildFrame(i + 1, chunks[i], i === chunks.length - 1)); await waitFor(() => s2.s.out.length === i + 2); assert.equal(s2.s.out[i + 1][0], ACK, `frame ${i + 1}`); }
    assert.equal(s2.queue.depth(), 1);
  });
  it("a corrupted checksum gets NAK and nothing is stored; the retransmission is accepted", async () => {
    const { s, queue } = await session(); s.feed(enq); await waitFor(() => s.out.length === 1);
    const f = Buffer.from(buildFrame(1, astmCbc())); f[f.length - 4] = f[f.length - 4] === 0x30 ? 0x31 : 0x30;
    s.feed(f); await waitFor(() => s.out.length === 2); assert.equal(s.out[1][0], NAK); assert.equal(queue.depth(), 0);
    s.feed(buildFrame(1, astmCbc())); await waitFor(() => s.out.length === 3); assert.equal(s.out[2][0], ACK); assert.equal(queue.depth(), 1);
  });
  it("a retransmitted already-accepted intermediate frame is ACKed but not appended twice", async () => {
    const { s, queue } = await session(); const m = astmCbc(); s.feed(enq);
    s.feed(buildFrame(1, m.slice(0, 80), false)); s.feed(buildFrame(1, m.slice(0, 80), false)); s.feed(buildFrame(2, m.slice(80), true));
    await waitFor(() => queue.depth() === 1); assert.equal((await queue.peek())?.payload, m);
    assert.deepEqual(s.bytes().slice(0, 4), [ACK, ACK, ACK, ACK]);
  });
  it("a wrong frame number is NAKed", async () => {
    const { s, queue } = await session(); s.feed(enq); s.feed(buildFrame(3, astmCbc()));
    await waitFor(() => s.out.length === 2); assert.equal(s.out[1][0], NAK); assert.equal(queue.depth(), 0);
  });
  it("a frame without ENQ is NAKed", async () => { const { s } = await session(); s.feed(buildFrame(1, astmCbc())); await waitFor(() => s.out.length === 1); assert.equal(s.out[0][0], NAK); });
  it("does not ACK the final frame before the durable write", async () => {
    const { s, pipeline } = await session();
    let release!: () => void; const gate = new Promise<void>((r) => (release = r)); const orig = pipeline.accept.bind(pipeline);
    pipeline.accept = async (m) => { await gate; return orig(m); };
    s.feed(enq); await waitFor(() => s.out.length === 1); s.feed(buildFrame(1, astmCbc()));
    await sleep(60); assert.equal(s.out.length, 1, "final frame is not acknowledged yet");
    release(); await waitFor(() => s.out.length === 2); assert.equal(s.out[1][0], ACK);
  });
  it("queue full: the final frame gets NAK, the device retransmits and succeeds after space frees", async () => {
    const { s, queue } = await session({ maxItems: 1 }); await queue.enqueue({ instrumentId: "x", protocol: "HL7_V2", payload: "MSH|a|b|c|d|e|f|g|h|i\r", receivedAt: "t", source: "t" });
    s.feed(enq); s.feed(buildFrame(1, astmCbc())); await waitFor(() => s.out.length === 2); assert.equal(s.out[1][0], NAK);
    await queue.ack((await queue.peek())!.seq);
    s.feed(buildFrame(1, astmCbc())); await waitFor(() => s.out.length === 3); assert.equal(s.out[2][0], ACK); assert.equal(queue.depth(), 1);
  });
  it("a malformed message that is complete (has an L record) is NAKed and kept (encrypted) only in the dead-letter store", async () => {
    const { s, queue } = await session(); s.feed(enq); s.feed(buildFrame(1, astmMalformed() + "L|1|N\r"));
    await waitFor(() => s.out.length === 2); assert.equal(s.out[1][0], NAK); assert.equal(queue.depth(), 0); assert.equal(queue.deadLetterCount(), 1);
  });
  it("a malformed message with no L record is dead-lettered at EOT (there is no ACK to refuse at that point)", async () => {
    const { s, queue } = await session(); s.feed(enq); s.feed(buildFrame(1, astmMalformed())); await waitFor(() => s.out.length === 2);
    s.feed(eot); await waitFor(() => queue.deadLetterCount() === 1); assert.equal(queue.depth(), 0);
  });
  it("EOT without an L record stores what arrived so the cloud can flag it", async () => {
    const { s, queue } = await session(); s.feed(enq); s.feed(buildFrame(1, "H|\\^&|||x\rP|1|||\r", false)); await waitFor(() => s.out.length === 2);
    s.feed(eot); await waitFor(() => queue.depth() === 1);
  });
  it("a second ENQ while receiving is NAKed (line contention)", async () => { const { s } = await session(); s.feed(enq); s.feed(enq); await waitFor(() => s.out.length === 2); assert.equal(s.out[1][0], NAK); });
  it("handles frames split across TCP chunks", async () => {
    const { s, queue } = await session(); const f = buildFrame(1, astmCbc()); s.feed(enq);
    for (let i = 0; i < f.length; i += 7) s.feed(f.subarray(i, i + 7));
    await waitFor(() => queue.depth() === 1);
  });
});

describe("ASTM raw records over TCP", () => {
  it("stores at the L record and can answer ACK after the durable write", async () => {
    const { s, queue } = await session({ framing: "raw", rawAck: true }); s.feed(astmCbc().replace(/\r/g, "\r\n"));
    await waitFor(() => queue.depth() === 1); await waitFor(() => s.out.length === 1); assert.equal(s.out[0][0], ACK);
    assert.equal((await queue.peek())?.payload, astmCbc());
  });
  it("sends NAK for malformed records when acking is enabled, nothing otherwise", async () => {
    const a = await session({ framing: "raw", rawAck: true }); a.s.feed(astmMalformed() + "L|1|N\r");
    await waitFor(() => a.s.out.length === 1); assert.equal(a.s.out[0][0], NAK);
    const b = await session({ framing: "raw" }); b.s.feed(astmCbc()); await waitFor(() => b.queue.depth() === 1); assert.equal(b.s.out.length, 0);
  });
});
