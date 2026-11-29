import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CredentialStore } from "../src/cloud/credentials.ts";
import { CloudClient, EnrolError } from "../src/cloud/client.ts";
import { enrol } from "../src/cloud/enrol.ts";
import { StubCloud } from "../src/simulator/stub-cloud.ts";
import { newKey, tmp } from "./helpers.ts";

describe("credential store", () => {
  it("is encrypted at rest: the key never appears on disk", async () => {
    const dir = await tmp(); const s = new CredentialStore(dir, newKey());
    await s.set("gw-1", "kxg_SECRETSECRETSECRET");
    const raw = await readFile(join(dir, "credentials.enc"));
    assert.equal(raw.includes(Buffer.from("kxg_SECRET")), false); assert.equal(raw.includes(Buffer.from("gw-1")), false);
    assert.equal((await s.load())?.key, "kxg_SECRETSECRETSECRET");
  });
  it("cannot be read with another key", async () => {
    const dir = await tmp(); await new CredentialStore(dir, newKey()).set("gw", "kxg_a");
    await assert.rejects(new CredentialStore(dir, newKey()).load());
  });
  it("returns undefined when nothing is enrolled", async () => { assert.equal(await new CredentialStore(await tmp(), newKey()).load(), undefined); });
  it("stage, promote and mark keep the rest of the record", async () => {
    const s = new CredentialStore(await tmp(), newKey());
    await s.set("gw", "kxg_old");
    await s.stageNext("kxg_new"); assert.equal((await s.load())?.nextKey, "kxg_new");
    await s.promote(); const c = await s.load(); assert.equal(c?.key, "kxg_new"); assert.equal(c?.nextKey, undefined); assert.equal(c?.gatewayId, "gw");
    await s.mark("CREDENTIAL_REJECTED", "x"); assert.equal((await s.load())?.state, "CREDENTIAL_REJECTED");
    await s.stageNext("kxg_third"); assert.equal((await s.load())?.state, "ACTIVE"); // staging a key clears the stopped state
  });
  it("stage and promote refuse when there is nothing to act on", async () => {
    const s = new CredentialStore(await tmp(), newKey());
    await assert.rejects(s.stageNext("kxg_x"), /not enrolled/);
    await s.set("gw", "kxg_a"); await assert.rejects(s.promote(), /nothing staged/);
  });
});

describe("enrolment with a one-time code", () => {
  async function setup() {
    const cloud = new StubCloud(); await cloud.start();
    const g = cloud.createGateway(); cloud.addInstrument("inst-1");
    return { cloud, g, code: cloud.createEnrolCode(g.id, g.key), store: new CredentialStore(await tmp(), newKey()) };
  }
  it("exchanges the code for the per-gateway credential and stores it encrypted", async () => {
    const { cloud, g, code, store } = await setup();
    try {
      const r = await enrol(new CloudClient({ baseUrl: cloud.url }), store, code);
      assert.equal(r.gatewayId, g.id); assert.equal(r.instruments, 1);
      assert.equal((await store.load())?.key, g.key);
    } finally { await cloud.stop(); }
  });
  it("the code works once only", async () => {
    const { cloud, code, store } = await setup();
    try {
      const c = new CloudClient({ baseUrl: cloud.url });
      await enrol(c, store, code);
      await assert.rejects(enrol(c, store, code), (e: EnrolError) => e.code === "ENROL_CODE_INVALID");
    } finally { await cloud.stop(); }
  });
  it("a wrong or too-short code stores nothing", async () => {
    const { cloud, store } = await setup();
    try {
      await assert.rejects(enrol(new CloudClient({ baseUrl: cloud.url }), store, "ENR-wrongwrongwrong"), EnrolError);
      await assert.rejects(enrol(new CloudClient({ baseUrl: cloud.url }), store, "abc"), /too short/);
      assert.equal(await store.load(), undefined);
    } finally { await cloud.stop(); }
  });
  it("tells the operator when the Lab API has no enrolment endpoint yet (today's API)", async () => {
    const c = new CloudClient({ baseUrl: "http://x/api/v1", fetch: async () => ({ status: 404, headers: { get: () => null }, text: async () => '{"statusCode":404}' }) });
    await assert.rejects(c.enrol("ENR-12345678"), (e: EnrolError) => e.code === "ENROL_NOT_AVAILABLE" && /set the credential/.test(e.message));
  });
  it("an unreachable cloud is a clear network error", async () => {
    const c = new CloudClient({ baseUrl: "http://x/api/v1", fetch: async () => { throw new Error("ECONNREFUSED"); } });
    await assert.rejects(c.enrol("ENR-12345678"), (e: EnrolError) => e.code === "NETWORK");
  });
});
