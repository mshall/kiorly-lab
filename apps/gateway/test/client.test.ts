import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CloudClient, type FetchLike } from "../src/cloud/client.ts";
import { idempotencyKey, messageHash } from "../src/core/hash.ts";
import type { QueueEntry } from "../src/core/types.ts";

const entry: QueueEntry = { seq: 1, instrumentId: "inst-1", protocol: "HL7_V2", payload: "MSH|^~\\&|A|B|C|D|T||ORU|1|P|2.5\r", receivedAt: "t", source: "s", hash: messageHash("inst-1", "MSH|^~\\&|A|B|C|D|T||ORU|1|P|2.5\r"), attempts: 0 };
const reply = (status: number, body: unknown, headers: Record<string, string> = {}): FetchLike => async () => ({ status, headers: { get: (n) => headers[n.toLowerCase()] ?? null }, text: async () => JSON.stringify(body) });
const client = (f: FetchLike) => new CloudClient({ baseUrl: "https://lab.example/api/v1", fetch: f });

describe("cloud client contract (ADR-081)", () => {
  it("posts the documented body and headers, with idempotency key derived from the message hash and a signature", async () => {
    let seen: Parameters<FetchLike> | undefined;
    await client(async (...a) => { seen = a; return { status: 200, headers: { get: () => null }, text: async () => '{"status":"PARSED","accepted":1,"errors":[]}' }; }).ingest("gw-1", "kxg_k", entry);
    const [url, init] = seen!;
    assert.equal(url, "https://lab.example/api/v1/analyzers/gateway/ingest");
    assert.equal(init.method, "POST");
    assert.equal(init.headers["x-gateway-id"], "gw-1"); assert.equal(init.headers["x-gateway-key"], "kxg_k");
    assert.match(init.headers["x-gateway-signature"], /^v1=[0-9a-f]{64}$/); assert.ok(init.headers["x-gateway-nonce"]); assert.ok(init.headers["x-gateway-timestamp"]);
    assert.deepEqual(JSON.parse(init.body!), { instrumentId: "inst-1", protocol: "HL7_V2", payload: entry.payload, idempotencyKey: idempotencyKey(entry.hash) });
    const k = idempotencyKey(entry.hash); assert.ok(k.length >= 8 && k.length <= 120);
  });
  it("classifies 200 as ok and reads duplicateMessage, usedPreviousKey, unmatched", async () => {
    const r = await client(reply(200, { status: "PARTIAL", accepted: 1, unmatched: 2, errors: [{ code: "UNKNOWN_SPECIMEN" }], duplicateMessage: true, usedPreviousKey: true })).ingest("g", "k", entry);
    assert.deepEqual(r, { kind: "ok", duplicate: true, status: "PARTIAL", usedPreviousKey: true, accepted: 1, unmatched: 2, errors: 1 });
  });
  it("401 GATEWAY_KEY_EXPIRED is distinguishable from a generic 401", async () => {
    assert.equal((await client(reply(401, { code: "GATEWAY_KEY_EXPIRED" })).ingest("g", "k", entry)).kind, "key_expired");
    assert.equal((await client(reply(401, { code: "GATEWAY_AUTH_FAILED" })).ingest("g", "k", entry)).kind, "auth_failed");
  });
  it("402 and 403 are blocked (configuration), not failures of the message", async () => {
    assert.deepEqual(await client(reply(402, { code: "PLAN_REQUIRED" })).ingest("g", "k", entry), { kind: "blocked", code: "PLAN_REQUIRED" });
    assert.equal((await client(reply(403, { code: "FLAG_OFF" })).ingest("g", "k", entry)).kind, "blocked");
  });
  it("400, 404, 413, 422 are permanent", async () => {
    for (const s of [400, 404, 413, 422]) assert.equal((await client(reply(s, { code: "X" })).ingest("g", "k", entry)).kind, "permanent");
  });
  it("429, 5xx, timeouts and network errors are retryable; Retry-After is honoured", async () => {
    const r = await client(reply(429, {}, { "retry-after": "7" })).ingest("g", "k", entry);
    assert.deepEqual(r, { kind: "retry", reason: "http_429", retryAfterMs: 7000 });
    assert.equal((await client(reply(503, {})).ingest("g", "k", entry)).kind, "retry");
    assert.equal((await client(async () => { throw new Error("ECONNRESET"); }).ingest("g", "k", entry)).kind, "retry");
    const te = Object.assign(new Error("t"), { name: "TimeoutError" });
    assert.deepEqual(await client(async () => { throw te; }).ingest("g", "k", entry), { kind: "retry", reason: "timeout" });
  });
  it("tolerates a non-JSON error body", async () => {
    assert.equal((await client(async () => ({ status: 502, headers: { get: () => null }, text: async () => "<html>bad gateway</html>" })).ingest("g", "k", entry)).kind, "retry");
  });
  it("heartbeat reports auth state and previous-key use", async () => {
    assert.deepEqual(await client(reply(200, { ok: true, usedPreviousKey: true, serverTime: "T" })).heartbeat("g", "k"), { ok: true, usedPreviousKey: true, auth: "ok", serverTime: "T" });
    assert.equal(((await client(reply(401, { code: "GATEWAY_AUTH_FAILED" })).heartbeat("g", "k")) as { auth: string }).auth, "failed");
    assert.equal(((await client(reply(401, { code: "GATEWAY_KEY_EXPIRED" })).heartbeat("g", "k")) as { auth: string }).auth, "expired");
    assert.equal(((await client(async () => { throw new Error("x"); }).heartbeat("g", "k")) as { auth: string }).auth, "unreachable");
  });
  it("hash is stable per instrument and payload", () => {
    assert.equal(messageHash("a", "x"), messageHash("a", "x")); assert.notEqual(messageHash("a", "x"), messageHash("b", "x")); assert.notEqual(messageHash("a", "x"), messageHash("a", "y"));
  });
});
