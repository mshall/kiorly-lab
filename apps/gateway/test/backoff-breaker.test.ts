import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { backoffDelay } from "../src/core/backoff.ts";
import { CircuitBreaker } from "../src/core/circuit-breaker.ts";

describe("backoff with full jitter", () => {
  const o = { baseMs: 1000, maxMs: 60_000 };
  it("is bounded by the exponential cap and the max", () => {
    assert.equal(backoffDelay(0, o, () => 0.999999), 999);
    assert.equal(backoffDelay(3, o, () => 0.999999), 7999);
    assert.equal(backoffDelay(20, o, () => 0.999999), 59_999);
  });
  it("jitters: different random draws give different delays, never negative", () => {
    assert.equal(backoffDelay(4, o, () => 0), 0);
    assert.notEqual(backoffDelay(4, o, () => 0.2), backoffDelay(4, o, () => 0.8));
  });
  it("does not overflow for huge attempt counts", () => { assert.ok(backoffDelay(10_000, o, () => 0.5) <= 60_000); });
});

describe("circuit breaker", () => {
  it("opens after the threshold, half-opens after the cooldown, closes on success", () => {
    let t = 0; const b = new CircuitBreaker({ failureThreshold: 3, cooldownMs: 1000, now: () => t });
    b.failure(); b.failure(); assert.equal(b.state, "closed"); assert.ok(b.allow());
    b.failure(); assert.equal(b.state, "open"); assert.equal(b.allow(), false); assert.equal(b.retryInMs(), 1000);
    t = 999; assert.equal(b.state, "open"); t = 1000; assert.equal(b.state, "half-open"); assert.ok(b.allow());
    b.success(); assert.equal(b.state, "closed"); assert.equal(b.consecutiveFailures(), 0);
  });
  it("a failed probe re-opens at once", () => {
    let t = 0; const b = new CircuitBreaker({ failureThreshold: 1, cooldownMs: 100, now: () => t });
    b.failure(); t = 100; assert.equal(b.state, "half-open"); b.failure(); assert.equal(b.state, "open");
  });
});
