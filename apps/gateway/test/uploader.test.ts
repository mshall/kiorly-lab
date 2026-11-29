import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CircuitBreaker } from "../src/core/circuit-breaker.ts";
import { CredentialStore } from "../src/cloud/credentials.ts";
import { Uploader } from "../src/cloud/uploader.ts";
import type { CloudClient, IngestResult } from "../src/cloud/client.ts";
import { EncryptedQueue } from "../src/queue/encrypted-queue.ts";
import type { QueueEntry } from "../src/core/types.ts";
import { newKey, tmp } from "./helpers.ts";

const OK: IngestResult = { kind: "ok", duplicate: false, status: "PARSED", usedPreviousKey: false, accepted: 1, unmatched: 0, errors: 0 };
const msg = (n: number) => ({ instrumentId: "inst-1", protocol: "HL7_V2" as const, payload: `MSH|^~\\&|A|B|C|D|T||ORU|C${n}|P|2.5\r`, receivedAt: "t", source: "s" });

class FakeClient {
  calls: { key: string; seq: number }[] = [];
  hb: { auth: "ok" | "failed" | "expired" | "unreachable" } = { auth: "ok" };
  script: ((key: string, e: QueueEntry) => IngestResult)[] = [];
  fallback: (key: string, e: QueueEntry) => IngestResult = () => OK;
  async ingest(_g: string, key: string, e: QueueEntry) { this.calls.push({ key, seq: e.seq }); return (this.script.shift() ?? this.fallback)(key, e); }
  async heartbeat() { return this.hb; }
}

async function setup(opts: { enrol?: boolean } = {}) {
  const dir = await tmp(); const key = newKey();
  const queue = new EncryptedQueue({ dir, key }); await queue.init();
  const creds = new CredentialStore(dir, key);
  if (opts.enrol !== false) await creds.set("gw-1", "kxg_current");
  const client = new FakeClient();
  const breaker = new CircuitBreaker({ failureThreshold: 3, cooldownMs: 10_000 });
  const up = new Uploader({ queue, creds, client: client as unknown as CloudClient, breaker, rng: () => 0.5, backoff: { baseMs: 100, maxMs: 1000 }, blockedRetryMs: 7000 });
  return { queue, creds, client, up, breaker };
}

describe("uploader", () => {
  it("uploads in order and acknowledges only after the cloud accepted", async () => {
    const { queue, up, client } = await setup();
    for (const n of [1, 2, 3]) await queue.enqueue(msg(n));
    while ((await up.step()) === 0) { /* drain */ }
    assert.deepEqual(client.calls.map((c) => c.seq), [1, 2, 3]);
    assert.equal(queue.depth(), 0); assert.equal(up.stats.uploaded, 3);
  });

  it("not enrolled: keeps queueing, says so, uploads nothing", async () => {
    const { queue, up, client } = await setup({ enrol: false });
    await queue.enqueue(msg(1));
    await up.step();
    assert.equal(up.state, "NOT_ENROLLED"); assert.match(up.stateMessage, /enrol/); assert.equal(client.calls.length, 0); assert.equal(queue.depth(), 1);
  });

  it("retryable failure stops at the head (order kept), backs off with jitter, then continues", async () => {
    const { queue, up, client } = await setup();
    await queue.enqueue(msg(1)); await queue.enqueue(msg(2));
    client.script.push(() => ({ kind: "retry", reason: "http_503" }));
    const wait = await up.step();
    assert.equal(wait, 50); // full jitter: rng 0.5 * min(1000, 100 * 2^0)
    assert.equal(up.state, "BACKING_OFF"); assert.equal(queue.depth(), 2);
    assert.equal((await queue.peek())?.attempts, 1);
    await up.step(); await up.step();
    assert.deepEqual(client.calls.map((c) => c.seq), [1, 1, 2]); // 2 never overtakes 1
    assert.equal(queue.depth(), 0);
  });

  it("Retry-After wins over a shorter backoff", async () => {
    const { queue, up, client } = await setup(); await queue.enqueue(msg(1));
    client.script.push(() => ({ kind: "retry", reason: "http_429", retryAfterMs: 9000 }));
    assert.equal(await up.step(), 9000);
  });

  it("circuit opens after repeated failures and stops calling the cloud until the cooldown", async () => {
    const { queue, up, client, breaker } = await setup(); await queue.enqueue(msg(1));
    client.fallback = () => ({ kind: "retry", reason: "network" });
    for (let i = 0; i < 3; i++) await up.step();
    assert.equal(breaker.state, "open"); assert.equal(up.state, "CIRCUIT_OPEN");
    const n = client.calls.length; await up.step(); assert.equal(client.calls.length, n);
  });

  it("permanent failure dead-letters that message only and carries on", async () => {
    const { queue, up, client } = await setup();
    await queue.enqueue(msg(1)); await queue.enqueue(msg(2));
    client.script.push(() => ({ kind: "permanent", code: "INSTRUMENT_NOT_FOUND", httpStatus: 404 }));
    await up.step(); await up.step();
    assert.equal(queue.deadLetterCount(), 1); assert.equal(up.stats.deadLettered, 1); assert.equal(queue.depth(), 0);
    assert.equal((await queue.listDead())[0].reason, "404:INSTRUMENT_NOT_FOUND");
  });

  it("a cloud that parsed the message as FAILED still counts as delivered (it is stored there); the count is shown", async () => {
    const { queue, up, client } = await setup(); await queue.enqueue(msg(1));
    client.fallback = () => ({ ...OK, status: "FAILED", errors: 1 });
    await up.step();
    assert.equal(queue.depth(), 0); assert.equal(up.stats.cloudFailedMessages, 1);
  });

  it("revoked credential: after repeated 401 with a failing heartbeat uploads stop, the data stays, the state says so", async () => {
    const { queue, up, client, creds } = await setup();
    await queue.enqueue(msg(1)); await queue.enqueue(msg(2));
    client.fallback = () => ({ kind: "auth_failed" }); client.hb = { auth: "failed" };
    await up.step(); assert.notEqual(up.state, "CREDENTIAL_REJECTED"); // one 401 is not enough
    await up.step();
    assert.equal(up.state, "CREDENTIAL_REJECTED"); assert.match(up.stateMessage, /revoked or rejected/); assert.match(up.stateMessage, /queued data is kept/);
    assert.equal((await creds.load())?.state, "CREDENTIAL_REJECTED");
    const n = client.calls.length;
    await up.step(); await up.step();
    assert.equal(client.calls.length, n, "no upload attempts while rejected"); assert.equal(queue.depth(), 2);
  });

  it("a 401 while the heartbeat is merely unreachable is not treated as revocation", async () => {
    const { queue, up, client } = await setup(); await queue.enqueue(msg(1));
    client.fallback = () => ({ kind: "auth_failed" }); client.hb = { auth: "unreachable" };
    for (let i = 0; i < 4; i++) await up.step();
    assert.notEqual(up.state, "CREDENTIAL_REJECTED");
  });

  it("resumes by itself once an operator stores a new credential, and drains the backlog in order", async () => {
    const { queue, up, client, creds } = await setup();
    await queue.enqueue(msg(1)); await queue.enqueue(msg(2));
    client.fallback = () => ({ kind: "auth_failed" }); client.hb = { auth: "failed" };
    await up.step(); await up.step(); assert.equal(up.state, "CREDENTIAL_REJECTED");
    client.fallback = () => OK; client.calls.length = 0;
    await creds.set("gw-1", "kxg_brand_new");
    while ((await up.step()) === 0) { /* drain */ }
    assert.equal(up.state, "IDLE"); assert.deepEqual(client.calls.map((c) => [c.seq, c.key]), [[1, "kxg_brand_new"], [2, "kxg_brand_new"]]);
  });

  it("expired key: stops, keeps data, says to rotate", async () => {
    const { queue, up, client } = await setup(); await queue.enqueue(msg(1));
    client.fallback = () => ({ kind: "key_expired" });
    await up.step();
    assert.equal(up.state, "KEY_EXPIRED"); assert.match(up.stateMessage, /rotate/); assert.equal(queue.depth(), 1);
    const n = client.calls.length; await up.step(); assert.equal(client.calls.length, n);
  });

  it("blocked by plan or flag: keeps data, retries slowly, says why", async () => {
    const { queue, up, client } = await setup(); await queue.enqueue(msg(1));
    client.fallback = () => ({ kind: "blocked", code: "PLAN_REQUIRED" });
    assert.equal(await up.step(), 7000);
    assert.equal(up.state, "BLOCKED"); assert.match(up.stateMessage, /PLAN_REQUIRED/); assert.equal(queue.depth(), 1);
  });

  describe("rotation without downtime", () => {
    it("staged key is tried first and promoted on success; nothing is lost", async () => {
      const { queue, up, client, creds } = await setup();
      for (const n of [1, 2]) await queue.enqueue(msg(n));
      await up.step(); // message 1 with the old key
      await creds.stageNext("kxg_next");
      await up.step();
      assert.deepEqual(client.calls.map((c) => c.key), ["kxg_current", "kxg_next"]);
      const c = await creds.load(); assert.equal(c?.key, "kxg_next"); assert.equal(c?.nextKey, undefined); assert.equal(up.stats.rotations, 1);
      assert.equal(queue.depth(), 0);
    });
    it("staged before the cloud rotated: falls back to the current key, keeps the staged one, tries it again later", async () => {
      const { queue, up, client, creds } = await setup();
      await queue.enqueue(msg(1)); await queue.enqueue(msg(2));
      await creds.stageNext("kxg_next");
      client.fallback = (k) => (k === "kxg_current" ? OK : { kind: "auth_failed" });
      await up.step(); await up.step();
      assert.deepEqual(client.calls.map((c) => c.key), ["kxg_next", "kxg_current", "kxg_current"]); // second message skips the known-bad staged key
      assert.equal((await creds.load())?.nextKey, "kxg_next"); assert.equal(queue.depth(), 0);
    });
    it("during the grace window the cloud reports the previous key in use and the agent says so", async () => {
      const { queue, up, client } = await setup(); await queue.enqueue(msg(1));
      client.fallback = () => ({ ...OK, usedPreviousKey: true });
      await up.step();
      assert.equal(up.stats.previousKeyInUse, true);
    });
    it("a staged key that fails together with the old one leads to rejection, not a loop", async () => {
      const { queue, up, client, creds } = await setup(); await queue.enqueue(msg(1));
      await creds.stageNext("kxg_next");
      client.fallback = () => ({ kind: "auth_failed" }); client.hb = { auth: "failed" };
      await up.step(); await up.step();
      assert.equal(up.state, "CREDENTIAL_REJECTED");
    });
  });
});
