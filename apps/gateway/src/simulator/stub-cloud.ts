import { createServer, type Server } from "node:http";
import { randomBytes } from "node:crypto";
import { sha256Hex } from "../core/hash.ts";
import { SignatureVerifier } from "../cloud/signing.ts";

/**
 * A faithful local stand-in for the Lab API gateway endpoints (ADR-081): same paths, headers, status codes, error codes and response fields as
 * `apps/api/src/modules/analyzers`. It also implements the PROPOSED enrol and worklist endpoints and verifies the additive request signature.
 * It is a stub: it proves the agent speaks the contract, not that the real API accepts a given instrument's messages.
 */
export interface ParsedGroup { specimenId: string; isQc: boolean; observations: { testCode: string; value?: number; unit?: string }[] }
export type StubParser = (protocol: "ASTM_E1394" | "HL7_V2", raw: string) => { groups: ParsedGroup[] };

export function miniParse(protocol: "ASTM_E1394" | "HL7_V2", raw: string): { groups: ParsedGroup[] } {
  const groups: ParsedGroup[] = [];
  if (protocol === "HL7_V2") {
    if (!raw.startsWith("MSH")) throw new Error("HL7: missing MSH");
    let cur: ParsedGroup | undefined;
    for (const seg of raw.split("\r")) {
      const f = seg.split("|");
      if (f[0] === "OBR") { const id = (f[3] ?? "").split("^")[0]; cur = { specimenId: id === "QC" ? "" : id, isQc: id === "QC", observations: [] }; groups.push(cur); }
      if (f[0] === "OBX" && cur) { const n = Number(f[5]); cur.observations.push({ testCode: (f[3] ?? "").split("^")[0], value: Number.isFinite(n) ? n : undefined, unit: f[6] || undefined }); }
    }
  } else {
    if (!/(^|\r)H\|/.test(raw)) throw new Error("ASTM: missing H record");
    let cur: ParsedGroup | undefined;
    for (const rec of raw.split("\r")) {
      const f = rec.split("|");
      if (f[0] === "O") { const id = (f[2] ?? "").split("^")[0]; cur = { specimenId: id === "QC" ? "" : id, isQc: id === "QC", observations: [] }; groups.push(cur); }
      if (f[0] === "R" && cur) { const n = Number(f[3]); cur.observations.push({ testCode: (f[2] ?? "").split("^")[3] ?? "", value: Number.isFinite(n) ? n : undefined, unit: f[4] || undefined }); }
    }
  }
  return { groups };
}

interface GatewayRow { id: string; keyHash: string; prevHash?: string; prevExp?: number; expiresAt: number; status: "ACTIVE" | "REVOKED"; labId: string }
interface InstrumentRow { id: string; labId: string; specimens: Set<string>; analytes: Set<string> }

export class StubCloud {
  readonly gateways = new Map<string, GatewayRow>();
  readonly instruments = new Map<string, InstrumentRow>();
  readonly enrolCodes = new Map<string, { gatewayId: string; key: string; used: boolean }>();
  readonly messages = new Map<string, { id: string; status: string; resultCount: number; duplicateCount: number }>();
  readonly idem = new Map<string, string>();
  readonly unmatched: { specimen: string; test: string; unit?: string }[] = [];
  readonly accepted: { instrumentId: string; test: string; value?: number; unit?: string }[] = [];
  readonly qc: { test: string; value?: number }[] = [];
  readonly requests: { path: string; status: number }[] = [];
  worklist: unknown[] = [];
  /** Failure injection. */
  down = false;
  failNext = 0;
  /** Process the request, then drop the connection before replying (the agent cannot know it succeeded). */
  dropResponses = 0;
  planRequired = false;
  requireSignature = true;
  private server: Server | undefined;
  private readonly verifier = new SignatureVerifier();
  private counter = 0;

  private readonly parse: StubParser;
  constructor(parse: StubParser = miniParse) { this.parse = parse; }

  get url(): string { const a = this.server?.address(); return `http://127.0.0.1:${a && typeof a === "object" ? a.port : 0}/api/v1`; }
  private newKey() { return `kxg_${randomBytes(32).toString("base64url")}`; }

  addInstrument(id: string, labId = "lab-1", specimens: string[] = [], analytes: string[] = ["HB", "WBC", "PLT", "GLU"]) { this.instruments.set(id, { id, labId, specimens: new Set(specimens), analytes: new Set(analytes) }); }
  createGateway(labId = "lab-1", validDays = 90): { id: string; key: string } {
    const key = this.newKey(); const id = `gw-${++this.counter}`;
    this.gateways.set(id, { id, keyHash: sha256Hex(key), expiresAt: Date.now() + validDays * 86_400_000, status: "ACTIVE", labId });
    return { id, key };
  }
  createEnrolCode(gatewayId: string, key: string): string { const code = `ENR-${randomBytes(9).toString("base64url")}`; this.enrolCodes.set(code, { gatewayId, key, used: false }); return code; }
  rotate(id: string, graceMinutes = 60): string {
    const g = this.gateways.get(id) as GatewayRow; const key = this.newKey();
    g.prevHash = g.keyHash; g.prevExp = Date.now() + graceMinutes * 60_000; g.keyHash = sha256Hex(key); g.expiresAt = Date.now() + 90 * 86_400_000;
    return key;
  }
  expireGraceNow(id: string) { const g = this.gateways.get(id) as GatewayRow; g.prevExp = Date.now() - 1; }
  revoke(id: string) { const g = this.gateways.get(id) as GatewayRow; g.status = "REVOKED"; g.prevHash = undefined; }
  expire(id: string) { (this.gateways.get(id) as GatewayRow).expiresAt = Date.now() - 1000; }

  start(): Promise<void> {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        if (this.down) { req.socket.destroy(); return; }
        const body = Buffer.concat(chunks).toString("utf8");
        const url = new URL(req.url ?? "/", "http://x");
        const p0 = url.pathname.replace(/^\/api\/v1/, "");
        const send = (status: number, obj: unknown, headers: Record<string, string> = {}) => { if (this.dropResponses > 0 && p0 === "/analyzers/gateway/ingest") { this.dropResponses--; req.socket.destroy(); return; } this.requests.push({ path: url.pathname, status }); res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(obj)); };
        if (this.failNext > 0) { this.failNext--; send(503, { code: "UNAVAILABLE" }); return; }
        const h = (n: string) => (req.headers[n] as string | undefined);
        const p = url.pathname.replace(/^\/api\/v1/, "");
        try {
          if (req.method === "POST" && p === "/analyzers/gateway/enrol") return this.enrol(body, send);
          const auth = this.authenticate(h("x-gateway-id"), h("x-gateway-key"));
          if ("fail" in auth) return send(401, { code: auth.fail });
          if (this.requireSignature) {
            const r = this.verifier.verify(sha256Hex(h("x-gateway-key") as string), req.method ?? "GET", url.pathname, body, { "x-gateway-timestamp": h("x-gateway-timestamp"), "x-gateway-nonce": h("x-gateway-nonce"), "x-gateway-signature": h("x-gateway-signature") });
            if (!r.ok) return send(401, { code: "GATEWAY_AUTH_FAILED", signature: r.code });
          }
          if (req.method === "POST" && p === "/analyzers/gateway/heartbeat") return send(200, { ok: true, gatewayId: auth.g.id, usedPreviousKey: auth.usedPrevious, serverTime: new Date().toISOString() });
          if (req.method === "GET" && p === "/analyzers/gateway/worklist") return send(200, { items: this.worklist });
          if (req.method === "POST" && p === "/analyzers/gateway/ingest") return this.ingest(auth.g, auth.usedPrevious, body, send);
          send(404, { code: "NOT_FOUND" });
        } catch { send(500, { code: "INTERNAL" }); }
      });
    });
    return new Promise((r) => this.server!.listen(0, "127.0.0.1", () => r()));
  }
  stop(): Promise<void> { return new Promise((r) => (this.server ? this.server.close(() => r()) : r())); }

  private enrol(body: string, send: (s: number, o: unknown) => void) {
    const { code } = JSON.parse(body || "{}") as { code?: string };
    const e = code ? this.enrolCodes.get(code) : undefined;
    if (!e || e.used) return send(401, { code: "ENROL_CODE_INVALID" });
    e.used = true; // one time
    send(200, { gatewayId: e.gatewayId, key: e.key, expiresAt: new Date(this.gateways.get(e.gatewayId)!.expiresAt).toISOString(), instruments: [...this.instruments.values()].map((i) => ({ id: i.id })) });
  }

  private authenticate(id?: string, key?: string): { g: GatewayRow; usedPrevious: boolean } | { fail: string } {
    const fail = { fail: "GATEWAY_AUTH_FAILED" };
    if (!id || !key) return fail;
    const g = this.gateways.get(id);
    if (!g || g.status !== "ACTIVE") return fail;
    const h = sha256Hex(key);
    const cur = h === g.keyHash;
    const prev = !cur && g.prevHash === h && (g.prevExp ?? 0) > Date.now();
    if (!cur && !prev) return fail;
    if (g.expiresAt < Date.now()) return { fail: "GATEWAY_KEY_EXPIRED" };
    return { g, usedPrevious: prev };
  }

  private ingest(g: GatewayRow, usedPreviousKey: boolean, body: string, send: (s: number, o: unknown) => void) {
    const b = JSON.parse(body) as { instrumentId?: string; protocol?: "ASTM_E1394" | "HL7_V2"; payload?: string; idempotencyKey?: string };
    if (typeof b.instrumentId !== "string" || typeof b.payload !== "string" || b.payload.length === 0 || b.payload.length > 200_000) return send(400, { code: "VALIDATION" });
    const inst = this.instruments.get(b.instrumentId);
    if (!inst) return send(404, { code: "INSTRUMENT_NOT_FOUND" });
    if (inst.labId !== g.labId) return send(400, { code: "INSTRUMENT_NOT_AT_GATEWAY_SITE" });
    if (this.planRequired) return send(402, { code: "PLAN_REQUIRED", capability: "analyzer_interfaces" });
    const rawHash = sha256Hex(b.payload);
    const prior = this.messages.get(`${inst.id}:${rawHash}`) ?? (b.idempotencyKey ? this.messages.get(this.idem.get(`${g.id}:${b.idempotencyKey}`) ?? "") : undefined);
    if (prior) { prior.duplicateCount++; return send(200, { messageId: prior.id, status: prior.status, accepted: 0, duplicates: prior.resultCount, errors: [], qcRuns: [], duplicateMessage: true, ack: "", usedPreviousKey }); }
    const id = `msg-${this.messages.size + 1}`;
    const row = { id, status: "PARSED", resultCount: 0, duplicateCount: 0 };
    this.messages.set(`${inst.id}:${rawHash}`, row);
    if (b.idempotencyKey) this.idem.set(`${g.id}:${b.idempotencyKey}`, `${inst.id}:${rawHash}`);
    const outcome = { messageId: id, status: "PARSED", accepted: 0, duplicates: 0, errors: [] as { specimen?: string; test?: string; code: string }[], qcRuns: [] as unknown[], unmatched: 0, ack: "", usedPreviousKey };
    let parsed;
    try { parsed = this.parse(b.protocol ?? "HL7_V2", b.payload); } catch { row.status = "FAILED"; outcome.status = "FAILED"; outcome.errors.push({ code: "PARSE_ERROR" }); return send(200, outcome); }
    for (const grp of parsed.groups) {
      if (grp.isQc) { for (const o of grp.observations) { if (inst.analytes.has(o.testCode)) { this.qc.push({ test: o.testCode, value: o.value }); outcome.accepted++; } else outcome.errors.push({ test: o.testCode, code: "UNKNOWN_ANALYTE" }); } continue; }
      if (!inst.specimens.has(grp.specimenId)) {
        outcome.errors.push({ specimen: grp.specimenId || "(none)", code: "UNKNOWN_SPECIMEN" });
        for (const o of grp.observations) { this.unmatched.push({ specimen: grp.specimenId, test: o.testCode, unit: o.unit }); outcome.unmatched++; }
        continue;
      }
      for (const o of grp.observations) {
        if (!inst.analytes.has(o.testCode)) { outcome.errors.push({ specimen: grp.specimenId, test: o.testCode, code: "UNKNOWN_ANALYTE" }); continue; }
        this.accepted.push({ instrumentId: inst.id, test: o.testCode, value: o.value, unit: o.unit }); // the unit is stored as sent, like the real API
        outcome.accepted++;
      }
    }
    outcome.status = outcome.errors.length === 0 ? "PARSED" : outcome.accepted > 0 ? "PARTIAL" : "FAILED";
    row.status = outcome.status; row.resultCount = outcome.accepted;
    send(200, outcome);
  }
}
