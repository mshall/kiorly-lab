import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { EncryptedQueue, QueueFullError } from "../src/queue/encrypted-queue.ts";
import { newKey, tmp } from "./helpers.ts";

const msg = (n: number, extra = "") => ({ instrumentId: "inst-1", protocol: "HL7_V2" as const, payload: `MSH|^~\\&|A|B|C|D|20261130||ORU^R01|C${n}|P|2.5\rPID|1||SYN-PID-${n}||Synthetic^Name${extra}\r`, receivedAt: "2026-11-30T00:00:00Z", source: "test" });

async function mk(dir: string, key = newKey(), o: Partial<ConstructorParameters<typeof EncryptedQueue>[0]> = {}) { const q = new EncryptedQueue({ dir, key, ...o }); await q.init(); return { q, key }; }

describe("encrypted local queue", () => {
  it("replays in the order received", async () => {
    const { q } = await mk(await tmp());
    for (let i = 1; i <= 5; i++) await q.enqueue(msg(i));
    const seen: string[] = [];
    for (let e = await q.peek(); e; e = await q.peek()) { seen.push(e.payload.split("\r")[0].split("|")[9]); await q.ack(e.seq); }
    assert.deepEqual(seen, ["C1", "C2", "C3", "C4", "C5"]);
    assert.equal(q.depth(), 0);
  });

  it("writes only ciphertext: no PHI or protocol text anywhere on disk", async () => {
    const dir = await tmp();
    const { q } = await mk(dir);
    await q.enqueue(msg(1)); await q.rejectToDead(msg(2), "malformed:x");
    for (const sub of ["queue", "dead"]) for (const f of await readdir(join(dir, sub))) {
      const b = await readFile(join(dir, sub, f));
      for (const needle of ["Synthetic", "SYN-PID", "MSH", "ORU", "inst-1"]) assert.equal(b.includes(Buffer.from(needle)), false, `${needle} in ${sub}/${f}`);
    }
  });

  it("survives a restart: nothing acknowledged is lost, order and sequence continue", async () => {
    const dir = await tmp(); const key = newKey();
    const a = await mk(dir, key);
    await a.q.enqueue(msg(1)); await a.q.enqueue(msg(2));
    const b = await mk(dir, key);
    assert.equal(b.q.depth(), 2);
    assert.equal((await b.q.peek())?.seq, 1);
    const r = await b.q.enqueue(msg(3));
    assert.equal(r.seq, 3);
  });

  it("a wrong key cannot read the queue; the entries are moved aside as corrupt, not dropped silently", async () => {
    const dir = await tmp();
    await (await mk(dir)).q.enqueue(msg(1));
    const other = await mk(dir, newKey());
    assert.equal(await other.q.peek(), undefined);
    assert.equal(other.q.corruptedCount(), 1);
    assert.equal((await readdir(join(dir, "corrupt"))).length, 1);
  });

  it("detects tampering with a queued file", async () => {
    const dir = await tmp(); const { q } = await mk(dir);
    await q.enqueue(msg(1)); await q.enqueue(msg(2));
    const f = join(dir, "queue", (await readdir(join(dir, "queue"))).sort()[0]);
    const b = await readFile(f); b[b.length - 3] ^= 0xff; await writeFile(f, b);
    const e = await q.peek();
    assert.equal(e?.seq, 2); assert.equal(q.corruptedCount(), 1);
  });

  it("an identical message already waiting is a local duplicate: acknowledged, stored once", async () => {
    const { q } = await mk(await tmp());
    const a = await q.enqueue(msg(1)); const b = await q.enqueue(msg(1));
    assert.equal(a.duplicate, false); assert.equal(b.duplicate, true); assert.equal(b.seq, a.seq); assert.equal(q.depth(), 1);
    assert.equal((await q.enqueue({ ...msg(1), instrumentId: "inst-2" })).duplicate, false); // another instrument is not a duplicate
  });

  it("a message that was already uploaded and acked is queued again (the cloud decides)", async () => {
    const { q } = await mk(await tmp());
    const a = await q.enqueue(msg(1)); await q.ack(a.seq);
    assert.equal((await q.enqueue(msg(1))).duplicate, false);
  });

  it("backpressure: high-water, then full refuses with QueueFullError", async () => {
    const { q } = await mk(await tmp(), newKey(), { maxItems: 5, highWater: 0.6 });
    for (let i = 1; i <= 2; i++) await q.enqueue(msg(i));
    assert.equal(q.pressure(), "ok");
    await q.enqueue(msg(3)); assert.equal(q.pressure(), "high");
    await q.enqueue(msg(4)); await q.enqueue(msg(5)); assert.equal(q.pressure(), "full");
    await assert.rejects(q.enqueue(msg(6)), QueueFullError);
    const e = await q.peek(); await q.ack(e!.seq);
    assert.equal(q.pressure(), "high"); await q.enqueue(msg(6));
  });

  it("byte limit also applies", async () => {
    const { q } = await mk(await tmp(), newKey(), { maxBytes: 600 });
    await q.enqueue(msg(1)); await q.enqueue(msg(2));
    await assert.rejects(q.enqueue(msg(3)), QueueFullError);
  });

  it("dead letters keep the message and the reason sealed, can be listed and requeued at the tail", async () => {
    const dir = await tmp(); const { q } = await mk(dir);
    const a = await q.enqueue(msg(1)); await q.enqueue(msg(2));
    await q.deadLetter(a.seq, "404:INSTRUMENT_NOT_FOUND");
    assert.equal(q.depth(), 1); assert.equal(q.deadLetterCount(), 1);
    const dl = await q.listDead();
    assert.equal(dl[0].reason, "404:INSTRUMENT_NOT_FOUND"); assert.match(dl[0].entry.payload, /C1/);
    await q.requeueDead(dl[0].seq);
    assert.equal(q.deadLetterCount(), 0);
    const order: number[] = [];
    for (let e = await q.peek(); e; e = await q.peek()) { order.push(Number(e.payload.split("|")[9].slice(1))); await q.ack(e.seq); }
    assert.deepEqual(order, [2, 1]);
  });

  it("the dead-letter store is capped and counts what it had to drop", async () => {
    const { q } = await mk(await tmp(), newKey(), { maxDeadLetters: 2 });
    for (let i = 1; i <= 4; i++) await q.rejectToDead(msg(i), "malformed");
    assert.equal(q.deadLetterCount(), 2); assert.equal(q.droppedDeadLetters(), 2);
  });

  it("recordAttempt persists the attempt count; leftover temp files from a crash are cleaned", async () => {
    const dir = await tmp(); const key = newKey(); const a = await mk(dir, key);
    await a.q.enqueue(msg(1));
    const e = (await a.q.peek())!; await a.q.recordAttempt(e);
    await writeFile(join(dir, "queue", "0000000000000009.q.tmp"), "half written");
    const b = await mk(dir, key);
    assert.equal((await b.q.peek())?.attempts, 1);
    assert.equal((await readdir(join(dir, "queue"))).some((f) => f.endsWith(".tmp")), false);
  });

  it("concurrent enqueues all land, in a consistent order, without gaps", async () => {
    const { q } = await mk(await tmp());
    const rs = await Promise.all(Array.from({ length: 25 }, (_, i) => q.enqueue(msg(i + 1))));
    assert.deepEqual(rs.map((r) => r.seq).sort((x, y) => x - y), Array.from({ length: 25 }, (_, i) => i + 1));
    assert.equal(q.depth(), 25);
  });
});
