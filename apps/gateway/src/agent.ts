import { CircuitBreaker } from "./core/circuit-breaker.ts";
import type { GatewayConfig } from "./core/config.ts";
import { createLogger, type Logger } from "./core/log.ts";
import { IngestPipeline } from "./core/pipeline.ts";
import { FolderAdapter } from "./adapters/folder.ts";
import { realSerialFactory, SerialAdapter, type SerialFactory } from "./adapters/serial.ts";
import { TcpDeviceListener } from "./adapters/tcp-listener.ts";
import { AGENT_VERSION, CloudClient, type FetchLike } from "./cloud/client.ts";
import { CredentialStore } from "./cloud/credentials.ts";
import { Uploader } from "./cloud/uploader.ts";
import { WorklistService } from "./cloud/worklist.ts";
import { EncryptedQueue } from "./queue/encrypted-queue.ts";
import { StatusServer } from "./status/status-server.ts";
import { join } from "node:path";

export interface GatewayDeps {
  key: Buffer;
  log?: Logger;
  fetch?: FetchLike;
  serialFactory?: SerialFactory;
  /** Test hooks. */
  uploaderTuning?: { backoff?: { baseMs: number; maxMs: number }; breakerCooldownMs?: number; blockedRetryMs?: number; authFailuresBeforeReject?: number; idleMs?: number; stoppedMs?: number };
}

/** Wires listeners, adapters, queue, uploader and the status page. Start order: queue, uploader, status, then devices (devices are accepted only when storage works). */
export class Gateway {
  readonly queue: EncryptedQueue;
  readonly creds: CredentialStore;
  readonly client: CloudClient;
  readonly uploader: Uploader;
  readonly pipeline: IngestPipeline;
  readonly breaker: CircuitBreaker;
  readonly tcp: TcpDeviceListener[] = [];
  readonly serial: SerialAdapter[] = [];
  readonly folders: FolderAdapter[] = [];
  /** Host query: the encrypted local worklist cache, refreshed from the Lab API; queries are answered from it, even offline (until it is too old). */
  readonly worklists: WorklistService;
  private readonly queryInstruments = new Set<string>();
  private wl: NodeJS.Timeout | undefined;
  worklistRefresh = { ok: 0, failed: 0, lastAt: undefined as string | undefined };
  status: StatusServer | undefined;
  private readonly startedAt = Date.now();
  private hb: NodeJS.Timeout | undefined;
  private lastHeartbeat: { at: string; auth: string } | undefined;
  readonly log: Logger;

  readonly cfg: GatewayConfig;
  private readonly deps: GatewayDeps;
  constructor(cfg: GatewayConfig, deps: GatewayDeps) {
    this.cfg = cfg; this.deps = deps;
    this.log = deps.log ?? createLogger({ level: cfg.logLevel });
    this.queue = new EncryptedQueue({ dir: cfg.dataDir, key: deps.key, maxItems: cfg.queue.maxItems, maxBytes: cfg.queue.maxBytes });
    this.creds = new CredentialStore(cfg.dataDir, deps.key);
    this.client = new CloudClient({ baseUrl: cfg.cloud.baseUrl, fetch: deps.fetch });
    const t = deps.uploaderTuning;
    this.breaker = new CircuitBreaker({ failureThreshold: 5, cooldownMs: t?.breakerCooldownMs ?? 30_000 });
    this.uploader = new Uploader({ queue: this.queue, creds: this.creds, client: this.client, breaker: this.breaker, log: this.log, backoff: t?.backoff, blockedRetryMs: t?.blockedRetryMs, authFailuresBeforeReject: t?.authFailuresBeforeReject, idleMs: t?.idleMs, stoppedMs: t?.stoppedMs });
    this.pipeline = new IngestPipeline(this.queue, this.log);
    this.pipeline.onStored = () => this.uploader.nudge();
    this.worklists = new WorklistService({
      dir: join(cfg.dataDir, "worklists"), key: deps.key, maxAgeMs: cfg.worklist?.maxAgeMs,
      source: { fetch: async (id) => { const c = await this.creds.load(); if (!c || c.state !== "ACTIVE") throw new Error("not enrolled"); return this.client.worklist(c.gatewayId, c.nextKey ?? c.key, id); } },
    });
  }

  /** Refreshes the worklist of every host-query instrument. A failure keeps the previous cache (served until it is older than worklist.maxAgeMs). */
  async refreshWorklists(): Promise<void> {
    for (const id of this.queryInstruments) {
      try { await this.worklists.refresh(id); this.worklistRefresh.ok++; this.worklistRefresh.lastAt = new Date().toISOString(); } catch { this.worklistRefresh.failed++; }
    }
  }

  async start(): Promise<void> {
    await this.queue.init();
    this.uploader.start();
    this.status = new StatusServer({ host: this.cfg.status.host, port: this.cfg.status.port, provider: () => this.snapshot() });
    await this.status.start();
    for (const l of this.cfg.listeners) {
      if (l.kind === "hl7-mllp" || l.kind === "astm-tcp" || l.kind === "poct1a-tcp") {
        const hq = l.kind !== "poct1a-tcp" && l.hostQuery;
        if (hq) this.queryInstruments.add(l.instrumentId);
        const instrumentId = l.instrumentId;
        const x = new TcpDeviceListener({
          protocol: l.kind === "hl7-mllp" ? "HL7_V2" : l.kind === "poct1a-tcp" ? "POCT1A" : "ASTM_E1394", instrumentId, host: l.host, port: l.port, pipeline: this.pipeline, log: this.log, allowPeers: l.allowPeers,
          astmFraming: l.kind === "astm-tcp" ? l.framing : undefined, astmRawAck: l.kind === "astm-tcp" ? l.rawAck : undefined,
          hostQuery: hq ? (bc) => this.worklists.lookup(instrumentId, bc) : undefined,
        });
        await x.start();
        this.tcp.push(x);
      } else if (l.kind === "serial") {
        const s = new SerialAdapter({ protocol: l.protocol, instrumentId: l.instrumentId, settings: { path: l.path, baudRate: l.baudRate }, pipeline: this.pipeline, factory: this.deps.serialFactory ?? realSerialFactory, log: this.log });
        await s.start();
        this.serial.push(s);
      } else {
        const f = new FolderAdapter({ dir: l.dir, instrumentId: l.instrumentId, protocol: l.protocol, pipeline: this.pipeline, log: this.log, afterSuccess: l.afterSuccess });
        await f.start();
        this.folders.push(f);
      }
    }
    this.hb = setInterval(() => { void this.beat(); }, this.cfg.heartbeatMs);
    this.hb.unref();
    if (this.queryInstruments.size) {
      void this.refreshWorklists();
      this.wl = setInterval(() => { void this.refreshWorklists(); }, this.cfg.worklist?.refreshMs ?? 60_000);
      this.wl.unref();
    }
    this.log.info("gateway.started", { version: AGENT_VERSION, listeners: this.cfg.listeners.length });
  }

  private async beat() {
    const c = await this.creds.load().catch(() => undefined);
    if (!c || c.state !== "ACTIVE") return;
    const r = await this.client.heartbeat(c.gatewayId, c.nextKey ?? c.key);
    this.lastHeartbeat = { at: new Date().toISOString(), auth: r.auth };
  }

  /** Counts and states only. Never patient data, specimen ids, payloads or credentials. */
  snapshot(): Record<string, unknown> {
    const u = this.uploader;
    const attention = ["CREDENTIAL_REJECTED", "KEY_EXPIRED", "BLOCKED", "NOT_ENROLLED"].includes(u.state) ? u.stateMessage : this.queue.pressure() !== "ok" ? "local queue is nearly full; the devices will be told to retry" : u.stats.previousKeyInUse ? "the cloud accepted the previous key: stage the new key" : "";
    return {
      attention,
      agentVersion: AGENT_VERSION,
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      uploader: u.state,
      uploaderMessage: u.stateMessage,
      circuitBreaker: this.breaker.state,
      queueDepth: this.queue.depth(),
      queueBytes: this.queue.sizeBytes(),
      queuePressure: this.queue.pressure(),
      deadLetters: this.queue.deadLetterCount(),
      corruptedFiles: this.queue.corruptedCount(),
      received: this.pipeline.stats.received,
      stored: this.pipeline.stats.stored,
      duplicatesLocal: this.pipeline.stats.duplicates,
      malformed: this.pipeline.stats.malformed,
      backpressureRefusals: this.pipeline.stats.backpressure,
      uploaded: u.stats.uploaded,
      uploadRetries: u.stats.retries,
      lastUploadAt: u.stats.lastSuccessAt ?? null,
      lastFailure: u.stats.lastFailureReason ?? null,
      previousKeyInUse: u.stats.previousKeyInUse,
      keyRotations: u.stats.rotations,
      lastHeartbeat: this.lastHeartbeat ?? null,
      hostQuery: { instruments: this.queryInstruments.size, worklistRefreshOk: this.worklistRefresh.ok, worklistRefreshFailed: this.worklistRefresh.failed, lastWorklistAt: this.worklistRefresh.lastAt ?? null, answered: this.tcp.reduce((n, t) => n + t.queriesAnswered, 0) },
      listeners: [...this.tcp.map((t) => ({ kind: t.kind, port: t.port, activeConnections: t.active, rejectedPeers: t.rejectedPeers })), ...this.serial.map(() => ({ kind: "serial" })), ...this.folders.map((f) => ({ kind: "folder", processed: f.processed, rejected: f.rejected }))],
    };
  }

  async stop(): Promise<void> {
    if (this.hb) clearInterval(this.hb);
    if (this.wl) clearInterval(this.wl);
    for (const t of this.tcp) await t.stop();
    for (const s of this.serial) await s.stop();
    for (const f of this.folders) f.stop();
    this.uploader.stop();
    await this.status?.stop();
  }
}
