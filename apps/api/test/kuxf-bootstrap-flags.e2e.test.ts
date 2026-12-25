import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type Lab, type TestApp, bootApp, call, makeLab } from "./helpers/app";

/**
 * W436 (follow-up of W404): the Lab staff bootstrap `flags` map carries the KUXF kill switches the staff app reads (`kuxf.deep_links`, `kuxf.barcode`,
 * `kuxf.offline`; class Module, default ON, no lock, no gate). The app treats an absent key as ON and only an explicit false as OFF, so a switched-off
 * key has to be reported as false. Real Postgres, synthetic data.
 */
const KUXF = ["kuxf.deep_links", "kuxf.barcode", "kuxf.offline", "kuxf.wallet", "kuxf.nfc"] as const;
const snapshot = (flags: Array<{ key: string; values: object }>) => ({ product: "kiorly-lab", version: Date.now(), generatedAt: new Date().toISOString(), flags: flags.map((f) => ({ class: "Module", scopes: ["global", "market", "org"], dependsOn: [], launchLocked: false, gateSatisfied: false, ...f })) as never });

describe("Lab staff bootstrap carries the kuxf.* kill switches", () => {
  let t: TestApp, pro: Lab, other: Lab, lite: Lab;
  before(async () => { t = await bootApp(); pro = await makeLab(t, { edition: "PRO" }); other = await makeLab(t, { edition: "PRO" }); lite = await makeLab(t, { edition: "LITE" }); });
  after(async () => { t.flags.setSnapshot(null); await t.close(); });
  const bootOf = async (l: Lab) => { const r = await call(t, "GET", "/mobile/bootstrap", { token: l.tokens.OWNER }); assert.equal(r.status, 200); return r.body as Record<string, any>; };
  const flagsOf = async (l: Lab) => (await bootOf(l)).flags as Record<string, boolean>;

  it("every kuxf key is present and true by default, and the map holds nothing else", async () => {
    const f = await flagsOf(pro);
    for (const k of KUXF) assert.equal(f[k], true, k);
    assert.deepEqual(Object.keys(f).sort(), [...KUXF].sort());
  });

  it("an organisation override of one key turns only that key false, only for that organisation; restoring it brings true back", async () => {
    const base = await flagsOf(pro);
    t.flags.setSnapshot(snapshot([{ key: "kuxf.barcode", values: { orgs: { [pro.orgId]: "OFF" } } }]));
    const off = await flagsOf(pro);
    assert.equal(off["kuxf.barcode"], false);
    assert.deepEqual({ ...off, "kuxf.barcode": true }, base, "nothing else changed");
    assert.deepEqual(await flagsOf(other), base, "another organisation is unaffected");
    t.flags.setSnapshot(snapshot([{ key: "kuxf.barcode", values: {} }]));
    assert.deepEqual(await flagsOf(pro), base, "restored");
  });

  it("a global OFF in the snapshot turns each key false, and only that key", async () => {
    const base = await flagsOf(pro);
    for (const k of KUXF) {
      t.flags.setSnapshot(snapshot([{ key: k, values: { global: "OFF" } }]));
      const f = await flagsOf(pro);
      assert.equal(f[k], false, `${k} off`);
      assert.deepEqual({ ...f, [k]: true }, base, `${k}: nothing else changed`);
    }
    t.flags.setSnapshot(null);
    assert.deepEqual(await flagsOf(pro), base);
  });

  it("a snapshot that does not list the keys at all (control plane on an older catalogue) leaves them ON", async () => {
    t.flags.setSnapshot(snapshot([{ key: "mobile_staff_app", values: {} }]));
    const f = await flagsOf(pro);
    for (const k of KUXF) assert.equal(f[k], true, k);
    t.flags.setSnapshot(null);
  });

  it("the switches are served whatever the plan: a LITE laboratory (no staff app entitlement) still gets the map", async () => {
    const f = await flagsOf(lite);
    for (const k of KUXF) assert.equal(f[k], true, k);
    t.flags.setSnapshot(snapshot([{ key: "kuxf.offline", values: { orgs: { [lite.orgId]: "OFF" } } }]));
    assert.equal((await flagsOf(lite))["kuxf.offline"], false);
    t.flags.setSnapshot(null);
  });

  it("the switches do not depend on the staff-app entitlement or on the laboratory module flag", async () => {
    t.flags.setSnapshot(snapshot([{ key: "mobile_staff_app", values: { orgs: { [pro.orgId]: "OFF" } } }, { key: "lab.module", values: { global: "OFF" } }]));
    const b = await bootOf(pro);
    t.flags.setSnapshot(null);
    assert.equal(b.entitlement.enabled, false, "the entitlement flag really is off here");
    for (const k of KUXF) assert.equal(b.flags[k], true, k);
  });

  it("a switched-off key never changes the entitlement, the modules or the permissions", async () => {
    const before = await bootOf(pro);
    t.flags.setSnapshot(snapshot(KUXF.map((key) => ({ key, values: { global: "OFF" } }))));
    const after = await bootOf(pro);
    t.flags.setSnapshot(null);
    const { flags: _a, serverTime: _s1, ...rest } = after; const { flags: _b, serverTime: _s2, ...base } = before;
    assert.deepEqual(rest, base);
  });
});
