/**
 * E06 flag gate parity (Phase 0 estimate-engine test pass). The flag gate exists three times (Clinic, Pharmacy, Lab). The contract oracle is
 * `evaluateFlag` from @kiorly/contracts (Pharmacy runs it directly). Lab runs the shared @kiorly/engines flagGate. For every combination below the
 * EFFECTIVE decision (enabled / disabled) must be identical; the layer reported in the 403 body may legitimately differ and is checked separately.
 * Pure and offline: no database, no network.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateFlag, type CodeDefaults } from "@kiorly/contracts";
import { FeatureFlagsService } from "./feature-flags.service";
import { FLAG_DEFINITIONS } from "./feature-flag-keys";

const PARENT = "lab.module";
const CHILD = "lab.analyzer_interfaces";
const defaults: CodeDefaults = Object.fromEntries(FLAG_DEFINITIONS.map((f) => [f.key, { launchLocked: f.launchLocked, dependsOn: f.dependsOn }]));
const FUTURE = new Date(Date.now() + 86_400_000).toISOString();
const PAST = new Date(Date.now() - 86_400_000).toISOString();

type Values = { global?: "OFF"; markets?: Record<string, "OFF">; orgs?: Record<string, "OFF"> };
const valueVariants: Array<[string, Values | undefined]> = [
  ["none", undefined],
  ["global OFF", { global: "OFF" }],
  ["market EG OFF", { markets: { EG: "OFF" } }],
  ["org o1 OFF", { orgs: { o1: "OFF" } }],
  ["other market OFF", { markets: { SA: "OFF" } }],
  ["other org OFF", { orgs: { o9: "OFF" } }],
];

function* scenarios() {
  for (const [pn, pv] of valueVariants)
    for (const [cn, cv] of valueVariants)
      for (const locked of [false, true])
        for (const gate of [false, true])
          for (const expiry of [undefined, FUTURE, PAST])
            for (const ctx of [{}, { market: "EG" }, { orgId: "o1" }, { market: "EG", orgId: "o1" }, { market: "SA", orgId: "o2" }])
              yield { name: `parent ${pn} | child ${cn} | locked ${locked} gate ${gate} | expiry ${expiry ? (expiry === PAST ? "past" : "future") : "-"} | ${JSON.stringify(ctx)}`, pv, cv, locked, gate, expiry, ctx };
}

const snap = (s: { pv?: Values; cv?: Values; locked: boolean; gate: boolean; expiry?: string }) => ({
  product: "kiorly-lab",
  version: 1,
  generatedAt: new Date().toISOString(),
  flags: [
    { key: PARENT, class: "Module", scopes: ["global", "market", "org"], dependsOn: [], launchLocked: false, gateSatisfied: false, values: s.pv ?? {}, ...(s.expiry ? { expiresAt: s.expiry } : {}) },
    { key: CHILD, class: "Integration", scopes: ["global", "market", "org"], dependsOn: [PARENT], launchLocked: s.locked, gateSatisfied: s.gate, values: s.cv ?? {}, ...(s.expiry ? { expiresAt: s.expiry } : {}) },
  ],
});

describe("E06 Lab flag gate (engine) equals the contract oracle on every combination", () => {
  it("effective decision identical for the whole matrix", () => {
    const svc = new FeatureFlagsService();
    let n = 0;
    const diffs: string[] = [];
    for (const s of scenarios()) {
      const snapshot = snap({ pv: s.pv, cv: s.cv, locked: s.locked, gate: s.gate, expiry: s.expiry });
      svc.setSnapshot(snapshot as never);
      for (const key of [PARENT, CHILD]) {
        const mine = svc.evaluate(key, s.ctx).enabled;
        const oracle = evaluateFlag(snapshot as never, key, s.ctx, defaults).enabled;
        n++;
        if (mine !== oracle) diffs.push(`${key} :: ${s.name} :: lab=${mine} oracle=${oracle}`);
      }
    }
    assert.ok(n > 4000, `matrix too small: ${n}`);
    assert.deepEqual(diffs.slice(0, 5), [], `${diffs.length} divergences of ${n}`);
  });

  it("market codes compare case-insensitively (an OFF for EG still applies to market 'eg'): fail-open otherwise", () => {
    const svc = new FeatureFlagsService();
    svc.setSnapshot(snap({ cv: { markets: { EG: "OFF" } }, locked: false, gate: false }) as never);
    assert.equal(svc.evaluate(CHILD, { market: "EG" }).enabled, false);
    assert.equal(svc.evaluate(CHILD, { market: "eg" }).enabled, false);
  });

  it("no snapshot: launch-locked stays OFF, everything else ON (fail static)", () => {
    const svc = new FeatureFlagsService();
    for (const f of FLAG_DEFINITIONS) {
      assert.equal(svc.evaluate(f.key).enabled, !f.launchLocked, f.key);
      assert.equal(evaluateFlag(null, f.key, {}, defaults).enabled, !f.launchLocked, f.key);
    }
  });
});
