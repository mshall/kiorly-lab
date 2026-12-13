import { createHash, createHmac, randomBytes } from "node:crypto";
import { signatureCanonical } from "../../src/modules/analyzers/gateway.service";
import { type TestApp, call } from "./app";

/** lab.device_gateway is launch-locked: ON only with its gate satisfied in the Kiorly snapshot. */
export const DEVICE_GATEWAY_GATE = { key: "lab.device_gateway", launchLocked: true, gateSatisfied: true };
export const deviceGatewayOn = (t: TestApp, extra: unknown[] = []) => t.flags.setSnapshot({ product: "kiorly-lab", version: 1, generatedAt: new Date().toISOString(), flags: [DEVICE_GATEWAY_GATE, ...extra] } as never);

/** The agent's signature headers (same canonical string as apps/gateway/src/cloud/signing.ts), for tests that call the API without the agent. */
export function signedHeaders(key: string, method: string, path: string, body: string, opts: { now?: number; nonce?: string } = {}) {
  const ts = String(opts.now ?? Date.now());
  const nonce = opts.nonce ?? randomBytes(16).toString("base64url");
  const secret = createHash("sha256").update(key).digest("hex");
  return { "x-gateway-timestamp": ts, "x-gateway-nonce": nonce, "x-gateway-signature": `v1=${createHmac("sha256", secret).update(signatureCanonical(method, path, ts, nonce, body)).digest("hex")}` };
}

/** A signed gateway request: `path` is relative to /api/v1 (query string allowed; it is not signed). */
export function gwCall(t: TestApp, method: "GET" | "POST", path: string, o: { id: string; key: string; body?: unknown; sign?: false | { now?: number; nonce?: string }; headers?: Record<string, string> }) {
  const raw = o.body === undefined ? (method === "POST" ? "{}" : "") : JSON.stringify(o.body);
  const sig = o.sign === false ? {} : signedHeaders(o.key, method, `/api/v1${path.split("?")[0]}`, raw, o.sign || {});
  return call(t, method, path, { headers: { "x-gateway-id": o.id, "x-gateway-key": o.key, ...sig, ...(o.headers ?? {}) }, ...(method === "POST" ? { rawBody: raw } : {}) });
}
