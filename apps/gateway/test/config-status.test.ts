import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { ConfigError, parseConfig } from "../src/core/config.ts";
import { NonLoopbackError, renderHtml, StatusServer } from "../src/status/status-server.ts";

const base = { cloud: { baseUrl: "https://lab.example/api/v1" }, dataDir: "/var/lib/kiorly-gateway" };
describe("config validation (fail closed)", () => {
  it("accepts a minimal config and fills safe defaults", () => {
    const c = parseConfig(base);
    assert.equal(c.status.host, "127.0.0.1"); assert.equal(c.keySource, "auto"); assert.deepEqual(c.listeners, []);
  });
  it("requires https for the cloud, except for localhost", () => {
    assert.throws(() => parseConfig({ ...base, cloud: { baseUrl: "http://lab.example/api/v1" } }), ConfigError);
    assert.doesNotThrow(() => parseConfig({ ...base, cloud: { baseUrl: "http://127.0.0.1:3000/api/v1" } }));
    assert.throws(() => parseConfig({ ...base, cloud: { baseUrl: "not a url" } }), ConfigError);
  });
  it("refuses a non-loopback status host", () => { assert.throws(() => parseConfig({ ...base, status: { host: "0.0.0.0" } }), /loopback/); assert.throws(() => parseConfig({ ...base, status: { host: "192.168.1.5" } }), ConfigError); });
  it("refuses wildcard device listeners and duplicate addresses", () => {
    assert.throws(() => parseConfig({ ...base, listeners: [{ kind: "hl7-mllp", instrumentId: "i", host: "0.0.0.0", port: 2575 }] }), /wildcard/);
    const l = { kind: "hl7-mllp", instrumentId: "i", host: "10.0.0.5", port: 2575 };
    assert.throws(() => parseConfig({ ...base, listeners: [l, { ...l, instrumentId: "j" }] }), /duplicate/);
    assert.equal(parseConfig({ ...base, listeners: [l] }).listeners.length, 1);
  });
  it("validates listener fields", () => {
    for (const l of [{ kind: "hl7-mllp", host: "10.0.0.5", port: 1 }, { kind: "astm-tcp", instrumentId: "i", host: "10.0.0.5", port: 70000 }, { kind: "serial", instrumentId: "i", path: "COM3" }, { kind: "folder", instrumentId: "i" }, { kind: "ftp", instrumentId: "i" }]) assert.throws(() => parseConfig({ ...base, listeners: [l] }), ConfigError);
    assert.equal(parseConfig({ ...base, listeners: [{ kind: "serial", instrumentId: "i", protocol: "ASTM_E1394", path: "/dev/ttyS0", baudRate: 9600 }, { kind: "folder", instrumentId: "j", protocol: "HL7_V2", dir: "/srv/drop" }] }).listeners.length, 2);
  });
  it("rejects missing basics", () => { assert.throws(() => parseConfig(null), ConfigError); assert.throws(() => parseConfig({ cloud: {} }), ConfigError); assert.throws(() => parseConfig({ cloud: base.cloud }), /dataDir/); });
});

const get = (port: number, path: string, host?: string): Promise<{ status: number; body: string }> => new Promise((res, rej) => {
  const r = request({ host: "127.0.0.1", port, path, headers: host ? { host } : {} }, (x) => { let b = ""; x.on("data", (c) => (b += c)); x.on("end", () => res({ status: x.statusCode ?? 0, body: b })); });
  r.on("error", rej); r.end();
});

describe("status page", () => {
  it("refuses to bind anywhere but loopback", () => {
    for (const host of ["0.0.0.0", "192.168.0.10", "::", ""]) assert.throws(() => new StatusServer({ host, port: 0, provider: () => ({}) }), NonLoopbackError);
  });
  it("serves JSON, HTML and health on loopback", async () => {
    const s = new StatusServer({ port: 0, provider: () => ({ attention: "credential revoked or rejected", queueDepth: 3 }) }); await s.start();
    try {
      assert.equal((await get(s.port, "/healthz")).body, "ok");
      assert.deepEqual(JSON.parse((await get(s.port, "/status.json")).body), { attention: "credential revoked or rejected", queueDepth: 3 });
      const h = await get(s.port, "/"); assert.equal(h.status, 200); assert.match(h.body, /class="warn">credential revoked or rejected/); assert.equal((await get(s.port, "/nope")).status, 404);
    } finally { await s.stop(); }
  });
  it("rejects requests with a non-loopback Host header (DNS rebinding)", async () => {
    const s = new StatusServer({ port: 0, provider: () => ({}) }); await s.start();
    try { assert.equal((await get(s.port, "/status.json", "evil.example.com")).status, 403); assert.equal((await get(s.port, "/status.json", "localhost:8787")).status, 200); } finally { await s.stop(); }
  });
  it("escapes HTML in values", () => { assert.doesNotMatch(renderHtml({ a: "<script>alert(1)</script>", attention: '"><img src=x>' }), /<script>|<img/); });
});
