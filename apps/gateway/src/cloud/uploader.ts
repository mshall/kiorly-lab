import { backoffDelay, type BackoffOptions } from "../core/backoff.ts";
import { CircuitBreaker } from "../core/circuit-breaker.ts";
import { nullLogger, type Logger } from "../core/log.ts";
import { EncryptedQueue } from "../queue/encrypted-queue.ts";
import type { CloudClient } from "./client.ts";
import { CredentialStore, fingerprint, type Credentials } from "./credentials.ts";

const credId = (c: Credentials): string => `${c.key}|${c.nextKey ?? ""}`;

export type UploaderState = "IDLE" | "UPLOADING" | "BACKING_OFF" | "CIRCUIT_OPEN" | "NOT_ENROLLED" | "CREDENTIAL_REJECTED" | "KEY_EXPIRED" | "BLOCKED";

export interface UploaderStats {
  uploaded: number; duplicatesAcknowledgedByCloud: number; deadLettered: number; retries: number; cloudFailedMessages: number; unmatchedReported: number;
  lastSuccessAt?: string; lastFailureReason?: string; previousKeyInUse: boolean; rotations: number; consecutiveAuthFailures: number;
}

export interface UploaderOptions {
  queue: EncryptedQueue; creds: CredentialStore; client: CloudClient; breaker: CircuitBreaker;
  backoff?: BackoffOptions; log?: Logger; rng?: () => number; now?: () => number;
  /** Consecutive 401s (with a failing heartbeat) before the credential is declared rejected. */
  authFailuresBeforeReject?: number;
  /** Retry delay while BLOCKED (plan or flag off in the cloud). */
  blockedRetryMs?: number;
  /** Poll interval when idle (default 1 s) and while stopped on a credential problem (default 5 s). */
  idleMs?: number;
  stoppedMs?: number;
}

/**
 * Ordered, idempotent upload loop. One message at a time from the head of the queue; a retryable failure stops at the head (order is kept),
 * a permanent failure moves that message to the dead-letter store and goes on, a rejected or expired credential stops all uploads and keeps the data.
 */
export class Uploader {
  state: UploaderState = "IDLE";
  stateMessage = "";
  readonly stats: UploaderStats = { uploaded: 0, duplicatesAcknowledgedByCloud: 0, deadLettered: 0, retries: 0, cloudFailedMessages: 0, unmatchedReported: 0, previousKeyInUse: false, rotations: 0, consecutiveAuthFailures: 0 };
  private attempt = 0;
  private nextSkipUntil = 0;
  private credMtime = -1;
  private cred: Credentials | undefined;
  private running = false;
  private wake: (() => void) | undefined;
  private readonly o: UploaderOptions;
  private readonly log: Logger;
  private readonly rng: () => number;

  constructor(o: UploaderOptions) { this.o = o; this.log = o.log ?? nullLogger; this.rng = o.rng ?? Math.random; }

  private async reloadCreds(): Promise<void> {
    const m = await this.o.creds.mtimeMs();
    if (m === this.credMtime) return;
    this.credMtime = m;
    this.cred = await this.o.creds.load();
  }

  /** One scheduling step. Returns the milliseconds to wait before the next step (0 = go again at once). */
  async step(): Promise<number> {
    await this.reloadCreds();
    const c = this.cred;
    if (!c) { this.setState("NOT_ENROLLED", "no gateway credential: enrol with a one-time code or set the credential issued in the Lab app"); return this.stopped(); }
    if (c.state !== "ACTIVE") {
      const resumes = !c.rejectedFingerprint || fingerprint(credId(c)) !== c.rejectedFingerprint;
      if (!resumes) { this.setState(c.state, c.state === "KEY_EXPIRED" ? "gateway key expired: rotate it in the Lab web app, then stage the new key here. Uploads are stopped; queued data is kept." : "gateway credential revoked or rejected by the Lab API. Uploads are stopped; queued data is kept. Ask the lab administrator for a new enrolment code or credential."); return this.stopped(); }
    }
    if (!this.o.breaker.allow()) { this.setState("CIRCUIT_OPEN", "cloud unreachable; retrying shortly"); return Math.max(250, this.o.breaker.retryInMs()); }
    const entry = await this.o.queue.peek();
    if (!entry) { if (this.state !== "NOT_ENROLLED") this.setState("IDLE", ""); this.attempt = 0; return this.o.idleMs ?? 1_000; }
    this.setState("UPLOADING", "");
    const tryNext = !!c.nextKey && (this.o.now?.() ?? Date.now()) >= this.nextSkipUntil;
    let usedNext = tryNext;
    let res = await this.o.client.ingest(c.gatewayId, tryNext ? (c.nextKey as string) : c.key, entry);
    if (tryNext && res.kind === "auth_failed") {
      // Staged before the cloud rotated (or mistyped): keep it, fall back to the current key and look again in a minute.
      this.nextSkipUntil = (this.o.now?.() ?? Date.now()) + 60_000;
      usedNext = false;
      res = await this.o.client.ingest(c.gatewayId, c.key, entry);
    }
    const usedKey = usedNext ? (c.nextKey as string) : c.key;

    switch (res.kind) {
      case "ok": {
        if (usedNext) { await this.o.creds.promote(); this.cred = await this.o.creds.load(); this.credMtime = await this.o.creds.mtimeMs(); this.stats.rotations++; this.log.info("credential.rotated"); }
        else if (c.nextKey) this.log.warn("credential.staged_key_not_yet_accepted");
        await this.o.queue.ack(entry.seq);
        this.stats.uploaded++;
        if (res.duplicate) this.stats.duplicatesAcknowledgedByCloud++;
        if (res.status === "FAILED") this.stats.cloudFailedMessages++;
        this.stats.unmatchedReported += res.unmatched;
        this.stats.previousKeyInUse = res.usedPreviousKey;
        this.stats.consecutiveAuthFailures = 0;
        this.stats.lastSuccessAt = new Date().toISOString();
        this.o.breaker.success();
        this.attempt = 0;
        if (res.usedPreviousKey) this.log.warn("credential.previous_key_in_use", { hint: "stage the new key" });
        return 0;
      }
      case "auth_failed": {
        this.stats.consecutiveAuthFailures++;
        const hb = await this.o.client.heartbeat(c.gatewayId, usedKey);
        if (hb.auth === "failed" && this.stats.consecutiveAuthFailures >= (this.o.authFailuresBeforeReject ?? 2)) {
          await this.o.creds.mark("CREDENTIAL_REJECTED", credId(c));
          this.credMtime = -1;
          this.setState("CREDENTIAL_REJECTED", "gateway credential revoked or rejected by the Lab API. Uploads are stopped; queued data is kept.");
          this.log.error("credential.rejected");
          return this.stopped();
        }
        return this.fail("auth_failed", entry);
      }
      case "key_expired":
        await this.o.creds.mark("KEY_EXPIRED", credId(c));
        this.credMtime = -1;
        this.setState("KEY_EXPIRED", "gateway key expired: rotate it in the Lab web app");
        this.log.error("credential.expired");
        return this.stopped();
      case "blocked":
        this.setState("BLOCKED", `Lab API refuses analyzer uploads (${res.code}); check the plan and the analyzer interfaces flag`);
        this.stats.lastFailureReason = `blocked:${res.code}`;
        return this.o.blockedRetryMs ?? 60_000;
      case "permanent":
        await this.o.queue.deadLetter(entry.seq, `${res.httpStatus}:${res.code}`);
        this.stats.deadLettered++;
        this.stats.lastFailureReason = `dead_letter:${res.code}`;
        this.log.warn("upload.dead_letter", { httpStatus: res.httpStatus, reason: res.code, seq: entry.seq });
        this.attempt = 0;
        return 0;
      case "retry":
        return this.fail(res.reason, entry, res.retryAfterMs);
    }
  }

  private async fail(reason: string, entry: Parameters<EncryptedQueue["recordAttempt"]>[0], retryAfterMs?: number): Promise<number> {
    this.stats.retries++;
    this.stats.lastFailureReason = reason;
    this.o.breaker.failure();
    await this.o.queue.recordAttempt(entry).catch(() => undefined);
    const d = Math.max(retryAfterMs ?? 0, backoffDelay(this.attempt++, this.o.backoff ?? { baseMs: 1_000, maxMs: 5 * 60_000 }, this.rng));
    this.setState(this.o.breaker.state === "open" ? "CIRCUIT_OPEN" : "BACKING_OFF", `last failure: ${reason}`);
    this.log.warn("upload.retry", { reason, attempt: this.attempt, delayMs: d });
    return d;
  }

  private stopped(): number { return this.o.stoppedMs ?? 5_000; }

  private setState(s: UploaderState, msg: string) {
    if (this.state !== s) this.log.info("uploader.state", { from: this.state, to: s });
    this.state = s; this.stateMessage = msg;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void (async () => {
      while (this.running) {
        let wait = 1_000;
        try { wait = await this.step(); } catch (e) { this.log.error("uploader.error", { err: e }); wait = this.stopped(); }
        if (wait > 0 && this.running) await new Promise<void>((r) => { const t = setTimeout(r, wait); this.wake = () => { clearTimeout(t); r(); }; });
      }
    })();
  }
  /** Called after a successful enqueue so a idle loop does not wait out its sleep. */
  nudge(): void { this.wake?.(); }
  stop(): void { this.running = false; this.wake?.(); }
}
