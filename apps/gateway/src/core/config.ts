import type { Protocol } from "./types.ts";

export class ConfigError extends Error {
  constructor(message: string) { super(message); this.name = "ConfigError"; }
}

export type ListenerConfig =
  | { kind: "hl7-mllp"; instrumentId: string; host: string; port: number; allowPeers?: string[]; hostQuery?: boolean }
  | { kind: "astm-tcp"; instrumentId: string; host: string; port: number; allowPeers?: string[]; framing?: "lowlevel" | "raw"; rawAck?: boolean; hostQuery?: boolean }
  /** Optional POCT1-A (fixture-tested only). */
  | { kind: "poct1a-tcp"; instrumentId: string; host: string; port: number; allowPeers?: string[] }
  | { kind: "serial"; instrumentId: string; protocol: Protocol; path: string; baudRate: number }
  | { kind: "folder"; instrumentId: string; protocol: Protocol; dir: string; afterSuccess?: "delete" | "archive" };

export interface GatewayConfig {
  cloud: { baseUrl: string };
  dataDir: string;
  keySource: "env" | "keychain" | "auto";
  status: { host: string; port: number };
  logLevel: "debug" | "info" | "warn" | "error";
  queue: { maxItems: number; maxBytes: number };
  heartbeatMs: number;
  listeners: ListenerConfig[];
  /** Host query: how often the worklist of every host-query instrument is refreshed, and the oldest cache still served (default 60 s and 12 h). */
  worklist?: { refreshMs: number; maxAgeMs: number };
  update: { trustedKeys: Record<string, string>; revokedKeyIds: string[] };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Strict, fail-closed validation. Secrets (queue key, gateway credential) never come from this file. */
export function parseConfig(raw: unknown): GatewayConfig {
  if (!isObj(raw)) throw new ConfigError("config must be an object");
  const cloud = raw.cloud;
  if (!isObj(cloud) || typeof cloud.baseUrl !== "string") throw new ConfigError("cloud.baseUrl is required");
  let url: URL;
  try { url = new URL(cloud.baseUrl); } catch { throw new ConfigError("cloud.baseUrl is not a URL"); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new ConfigError("cloud.baseUrl must be https (http only for localhost)");
  if (typeof raw.dataDir !== "string" || !raw.dataDir) throw new ConfigError("dataDir is required");
  const st = isObj(raw.status) ? raw.status : {};
  const host = typeof st.host === "string" ? st.host : "127.0.0.1";
  if (!["127.0.0.1", "::1", "localhost"].includes(host)) throw new ConfigError("status.host must be loopback");
  const keySource = raw.keySource === "env" || raw.keySource === "keychain" || raw.keySource === "auto" ? raw.keySource : "auto";
  const q = isObj(raw.queue) ? raw.queue : {};
  const listeners: ListenerConfig[] = [];
  const seenPorts = new Set<string>();
  for (const l of Array.isArray(raw.listeners) ? raw.listeners : []) {
    if (!isObj(l) || typeof l.instrumentId !== "string" || !l.instrumentId) throw new ConfigError("every listener needs an instrumentId");
    if (l.kind === "hl7-mllp" || l.kind === "astm-tcp" || l.kind === "poct1a-tcp") {
      if (typeof l.host !== "string" || typeof l.port !== "number" || l.port < 1 || l.port > 65535) throw new ConfigError(`listener for ${l.instrumentId}: host and port required`);
      if (l.host === "0.0.0.0" || l.host === "::") throw new ConfigError(`listener for ${l.instrumentId}: bind to the analyzer-network interface address, not a wildcard`);
      const k = `${l.host}:${l.port}`;
      if (seenPorts.has(k)) throw new ConfigError(`duplicate listener address ${k}`);
      seenPorts.add(k);
    } else if (l.kind === "serial") {
      if (typeof l.path !== "string" || typeof l.baudRate !== "number" || (l.protocol !== "HL7_V2" && l.protocol !== "ASTM_E1394")) throw new ConfigError(`serial listener for ${l.instrumentId}: path, baudRate, protocol required`);
    } else if (l.kind === "folder") {
      if (typeof l.dir !== "string" || !["HL7_V2", "ASTM_E1394", "FILE_CSV", "FILE_XML"].includes(l.protocol as string)) throw new ConfigError(`folder listener for ${l.instrumentId}: dir and protocol (HL7_V2, ASTM_E1394, FILE_CSV, FILE_XML) required`);
    } else throw new ConfigError(`unknown listener kind ${String(l.kind)}`);
    listeners.push(l as ListenerConfig);
  }
  const up = isObj(raw.update) ? raw.update : {};
  return {
    cloud: { baseUrl: cloud.baseUrl },
    dataDir: raw.dataDir,
    keySource,
    status: { host, port: typeof st.port === "number" ? st.port : 8787 },
    logLevel: raw.logLevel === "debug" || raw.logLevel === "warn" || raw.logLevel === "error" ? raw.logLevel : "info",
    queue: { maxItems: typeof q.maxItems === "number" ? q.maxItems : 50_000, maxBytes: typeof q.maxBytes === "number" ? q.maxBytes : 512 * 1024 * 1024 },
    heartbeatMs: typeof raw.heartbeatMs === "number" ? raw.heartbeatMs : 60_000,
    listeners,
    worklist: { refreshMs: isObj(raw.worklist) && typeof raw.worklist.refreshMs === "number" ? Math.max(5_000, raw.worklist.refreshMs) : 60_000, maxAgeMs: isObj(raw.worklist) && typeof raw.worklist.maxAgeMs === "number" ? raw.worklist.maxAgeMs : 12 * 3_600_000 },
    update: { trustedKeys: isObj(up.trustedKeys) ? (up.trustedKeys as Record<string, string>) : {}, revokedKeyIds: Array.isArray(up.revokedKeyIds) ? (up.revokedKeyIds as string[]) : [] },
  };
}
