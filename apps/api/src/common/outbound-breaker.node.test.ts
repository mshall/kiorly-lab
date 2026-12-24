import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Breaker, CircuitOpenError, breaker, breakerStatus, guardedFetch, resetBreakers } from "./outbound-breaker";

describe("marketplace circuit breaker", () => {
  beforeEach(() => resetBreakers());
  const clock = () => { let t = 0; return { now: () => t, tick: (ms: number) => { t += ms; } }; };

  it("opens after the threshold, half-opens after the cool-down with a single trial, closes on success", () => {
    const c = clock();
    const b = new Breaker("x", () => ({ threshold: 3, openMs: 1000 }), c.now);
    assert.equal(b.state(), "closed");
    b.failure(); b.failure();
    assert.equal(b.state(), "closed");
    b.failure();
    assert.equal(b.state(), "open");
    assert.equal(b.tryAcquire(), false);
    c.tick(1000);
    assert.equal(b.state(), "half-open");
    assert.equal(b.tryAcquire(), true, "the trial");
    assert.equal(b.tryAcquire(), false, "only one trial at a time");
    b.failure();
    assert.equal(b.state(), "open", "a failed trial re-opens");
    c.tick(1000);
    assert.equal(b.tryAcquire(), true);
    b.success();
    assert.equal(b.state(), "closed");
    assert.equal(b.status().tripped, 2, "opened twice: the threshold, then the failed trial");
  });

  it("guardedFetch: 5xx and network errors count, 4xx does not, open breaker fails at once without calling the host", async () => {
    let calls = 0;
    const down = (async () => { calls++; return new Response("x", { status: 503 }); }) as typeof fetch;
    for (let i = 0; i < 5; i++) await guardedFetch("t.a", "http://x", {}, down);
    assert.equal(breaker("t.a").state(), "open");
    await assert.rejects(() => guardedFetch("t.a", "http://x", {}, down), CircuitOpenError);
    assert.equal(calls, 5, "no sixth call");
    const client4xx = (async () => new Response("no", { status: 404 })) as typeof fetch;
    for (let i = 0; i < 10; i++) await guardedFetch("t.b", "http://x", {}, client4xx);
    assert.equal(breaker("t.b").state(), "closed");
    const boom = (async () => { throw new Error("ECONNREFUSED"); }) as typeof fetch;
    for (let i = 0; i < 5; i++) await assert.rejects(() => guardedFetch("t.c", "http://x", {}, boom), /ECONNREFUSED/);
    await assert.rejects(() => guardedFetch("t.c", "http://x", {}, boom), CircuitOpenError);
  });

  it("status lists names and counters only", async () => {
    await guardedFetch("t.d", "http://x", {}, (async () => new Response("ok")) as typeof fetch);
    assert.deepEqual(breakerStatus().find((s) => s.name === "t.d"), { name: "t.d", state: "closed", consecutiveFailures: 0, rejected: 0, tripped: 0 });
  });

  it("breakerNameFor: one host per breaker, host only in the name, unparsable input keeps the plain name", async () => {
    const { breakerNameFor } = await import("./outbound-breaker");
    assert.equal(breakerNameFor("marketplace.outbox", "https://hub.example.test:8443/api/v1/webhooks/lab?x=secret"), "marketplace.outbox@hub.example.test:8443");
    assert.equal(breakerNameFor("marketplace.outbox", "not a url"), "marketplace.outbox");
    // a dead host opens only its own breaker
    for (let i = 0; i < 5; i++) await guardedFetch(breakerNameFor("marketplace.outbox", "http://dead.test/x"), "http://dead.test/x", {}, (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch).catch(() => undefined);
    const ok = await guardedFetch(breakerNameFor("marketplace.outbox", "http://live.test/x"), "http://live.test/x", {}, (async () => new Response("ok")) as unknown as typeof fetch);
    assert.equal(ok.status, 200);
  });
});
