import { idempotencyKey } from "../core/hash.ts";
import type { Protocol, QueueEntry } from "../core/types.ts";
import { sign } from "./signing.ts";

export const AGENT_VERSION = "0.1.0";

export type IngestResult =
  | { kind: "ok"; duplicate: boolean; status: string; usedPreviousKey: boolean; accepted: number; unmatched: number; errors: number }
  | { kind: "auth_failed" }
  | { kind: "key_expired" }
  | { kind: "blocked"; code: string }
  | { kind: "permanent"; code: string; httpStatus: number }
  | { kind: "retry"; reason: string; retryAfterMs?: number };

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; headers: { get(n: string): string | null }; text(): Promise<string> }>;

export interface WorklistEntry { specimenBarcode: string; tests: string[]; patientRef: string; priority?: "ROUTINE" | "URGENT" | "STAT" }
/** A registered analyzer of the gateway's site (Lab admin). `credentialRef` is a reference resolved on this PC, never a secret. */
export interface RegisteredDevice { id: string; name: string; protocol: Protocol | null; connection: Record<string, unknown> | null; credentialRef: string | null; sections: string[] }
export interface HeartbeatResult { ok: boolean; usedPreviousKey: boolean; auth: "ok" | "failed" | "expired"; serverTime?: string }
export interface EnrolResult { gatewayId: string; key: string; expiresAt?: string; instruments?: { id: string; name?: string; protocol?: Protocol }[] }

export class EnrolError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.name = "EnrolError"; this.code = code; }
}

const parse = (t: string): Record<string, unknown> => { try { const v = JSON.parse(t); return v && typeof v === "object" ? (v as Record<string, unknown>) : {}; } catch { return {}; } };
const codeOf = (b: Record<string, unknown>): string => (typeof b.code === "string" ? b.code : "UNKNOWN");

/**
 * HTTP client for the Lab API. Endpoints (all under `{baseUrl}`, e.g. https://lab.example/api/v1):
 *  - POST /analyzers/gateway/ingest     EXISTING (ADR-081)
 *  - POST /analyzers/gateway/heartbeat  EXISTING (ADR-081)
 *  - POST /analyzers/gateway/enrol      PROPOSED, not in the API yet
 *  - GET  /analyzers/gateway/worklist   PROPOSED, not in the API yet
 * Extra signature headers are additive and ignored by the current API.
 */
export class CloudClient {
  private readonly o: { baseUrl: string; fetch?: FetchLike; timeoutMs?: number; now?: () => number };
  constructor(o: { baseUrl: string; fetch?: FetchLike; timeoutMs?: number; now?: () => number }) { this.o = o; }

  private async call(method: string, path: string, body: string | undefined, headers: Record<string, string>) {
    const f = this.o.fetch ?? (globalThis.fetch as unknown as FetchLike);
    return f(this.o.baseUrl.replace(/\/$/, "") + path, { method, headers, body, signal: AbortSignal.timeout(this.o.timeoutMs ?? 15_000) });
  }

  private authHeaders(gatewayId: string, key: string, method: string, path: string, body: string): Record<string, string> {
    return { "content-type": "application/json", "x-gateway-id": gatewayId, "x-gateway-key": key, "x-agent-version": AGENT_VERSION, ...sign(key, method, new URL(this.o.baseUrl + path).pathname, body, this.o.now?.()) };
  }

  async ingest(gatewayId: string, key: string, e: QueueEntry): Promise<IngestResult> {
    const path = "/analyzers/gateway/ingest";
    const body = JSON.stringify({ instrumentId: e.instrumentId, protocol: e.protocol, payload: e.payload, idempotencyKey: idempotencyKey(e.hash) });
    let res;
    try { res = await this.call("POST", path, body, this.authHeaders(gatewayId, key, "POST", path, body)); } catch (err) {
      return { kind: "retry", reason: (err as Error).name === "TimeoutError" ? "timeout" : "network" };
    }
    const text = await res.text().catch(() => "");
    const b = parse(text);
    if (res.status >= 200 && res.status < 300) {
      const errors = Array.isArray(b.errors) ? b.errors.length : 0;
      return { kind: "ok", duplicate: b.duplicateMessage === true, status: String(b.status ?? "UNKNOWN"), usedPreviousKey: b.usedPreviousKey === true, accepted: Number(b.accepted ?? 0), unmatched: Number(b.unmatched ?? 0), errors };
    }
    if (res.status === 401) return codeOf(b) === "GATEWAY_KEY_EXPIRED" ? { kind: "key_expired" } : { kind: "auth_failed" };
    if (res.status === 402 || res.status === 403) return { kind: "blocked", code: codeOf(b) };
    if (res.status === 429 || res.status === 408 || res.status === 425) return { kind: "retry", reason: `http_${res.status}`, retryAfterMs: retryAfter(res.headers.get("retry-after")) };
    if (res.status >= 500) return { kind: "retry", reason: `http_${res.status}`, retryAfterMs: retryAfter(res.headers.get("retry-after")) };
    return { kind: "permanent", code: codeOf(b), httpStatus: res.status };
  }

  async heartbeat(gatewayId: string, key: string): Promise<HeartbeatResult | { auth: "unreachable" }> {
    const path = "/analyzers/gateway/heartbeat";
    try {
      const res = await this.call("POST", path, "{}", this.authHeaders(gatewayId, key, "POST", path, "{}"));
      const b = parse(await res.text().catch(() => ""));
      if (res.status === 401) return { ok: false, usedPreviousKey: false, auth: codeOf(b) === "GATEWAY_KEY_EXPIRED" ? "expired" : "failed" };
      if (res.status >= 200 && res.status < 300) return { ok: true, usedPreviousKey: b.usedPreviousKey === true, auth: "ok", serverTime: typeof b.serverTime === "string" ? b.serverTime : undefined };
      return { auth: "unreachable" };
    } catch { return { auth: "unreachable" }; }
  }

  /** PROPOSED endpoint. Exchanges a one-time code for the per-gateway credential. The code is single use and short lived server-side. */
  async enrol(code: string): Promise<EnrolResult> {
    const path = "/analyzers/gateway/enrol";
    const body = JSON.stringify({ code, agentVersion: AGENT_VERSION });
    let res;
    try { res = await this.call("POST", path, body, { "content-type": "application/json", "x-agent-version": AGENT_VERSION }); } catch { throw new EnrolError("NETWORK", "cannot reach the Lab API"); }
    const b = parse(await res.text().catch(() => ""));
    if (res.status >= 200 && res.status < 300 && typeof b.gatewayId === "string" && typeof b.key === "string") return { gatewayId: b.gatewayId, key: b.key, expiresAt: typeof b.expiresAt === "string" ? b.expiresAt : undefined, instruments: Array.isArray(b.instruments) ? (b.instruments as EnrolResult["instruments"]) : undefined };
    throw new EnrolError(res.status === 404 ? "ENROL_NOT_AVAILABLE" : codeOf(b), res.status === 404 ? "this Lab API does not offer enrolment yet; set the credential issued in the Lab app" : "enrolment code rejected, expired or already used");
  }

  /** The analyzers registered for this gateway's site in the Lab admin, and how to reach them (references only). */
  async devices(gatewayId: string, key: string): Promise<RegisteredDevice[]> {
    const path = "/analyzers/gateway/devices";
    const res = await this.call("GET", path, undefined, this.authHeaders(gatewayId, key, "GET", path, ""));
    if (res.status < 200 || res.status >= 300) throw new Error(`devices http ${res.status}`);
    const b = parse(await res.text());
    return Array.isArray(b.devices) ? (b.devices as RegisteredDevice[]) : [];
  }

  /** Pending orders for an instrument, so a host-query can be answered locally (GET /analyzers/gateway/worklist). */
  async worklist(gatewayId: string, key: string, instrumentId: string): Promise<WorklistEntry[]> {
    const path = `/analyzers/gateway/worklist?instrumentId=${encodeURIComponent(instrumentId)}`;
    const res = await this.call("GET", path, undefined, this.authHeaders(gatewayId, key, "GET", path, ""));
    if (res.status < 200 || res.status >= 300) throw new Error(`worklist http ${res.status}`);
    const b = parse(await res.text());
    return Array.isArray(b.items) ? (b.items as WorklistEntry[]) : [];
  }
}

function retryAfter(v: string | null): number | undefined {
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(n * 1000, 3_600_000) : undefined;
}
