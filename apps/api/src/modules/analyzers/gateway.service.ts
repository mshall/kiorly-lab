import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
export const GATEWAY_KEY_DAYS = 90;
export const GATEWAY_GRACE_MINUTES = 60;
export const ENROL_CODE_MINUTES = 60;
export const ENROL_CODE_MAX_MINUTES = 7 * 24 * 60;
/** Signed gateway requests (ADR-091 item 7, verified since the Lab Device Gateway): freshness window and nonce retention. */
export const SIGNATURE_SKEW_MS = 5 * 60_000;
export const SIG_VERSION = "v1";
/** Canonical string, identical to apps/gateway/src/cloud/signing.ts: v1 \n METHOD \n path \n timestamp(ms) \n nonce \n sha256(body). */
export const signatureCanonical = (method: string, path: string, ts: string, nonce: string, body: string): string => [SIG_VERSION, method.toUpperCase(), path, ts, nonce, sha(body)].join("\n");

/**
 * ADR-081: credentials for the outbound-only Lab Gateway agent (one per site). The agent posts raw analyzer messages with `x-gateway-id` and `x-gateway-key`.
 * Only a hash is stored; the key is shown once. Keys expire (90 days), rotate with a short grace window for the old key, and can be revoked at once.
 */
@Injectable()
export class GatewayService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  private newKey() { const key = `kxg_${randomBytes(32).toString("base64url")}`; return { key, prefix: key.slice(0, 8), hash: sha(key) }; }
  private view(g: { id: string; labId: string; name: string; keyPrefix: string; expiresAt: Date; status: string; lastSeenAt: Date | null; rotatedAt: Date | null; revokedAt: Date | null; previousKeyExpiresAt: Date | null; createdAt: Date }) {
    const now = Date.now();
    return { id: g.id, labId: g.labId, name: g.name, keyPrefix: g.keyPrefix, status: g.status, expiresAt: g.expiresAt, expired: g.expiresAt.getTime() < now, expiresInDays: Math.ceil((g.expiresAt.getTime() - now) / 86_400_000), lastSeenAt: g.lastSeenAt, rotatedAt: g.rotatedAt, revokedAt: g.revokedAt, previousKeyValidUntil: g.previousKeyExpiresAt && g.previousKeyExpiresAt.getTime() > now ? g.previousKeyExpiresAt : null, createdAt: g.createdAt };
  }

  async create(u: AuthUser, b: { labId: string; name: string; validDays?: number }) {
    if (!(await this.prisma.lab.findFirst({ where: { id: b.labId, orgId: u.orgId }, select: { id: true } }))) throw new NotFoundException({ code: "LAB_NOT_FOUND" });
    const k = this.newKey();
    const g = await this.prisma.labGateway.create({ data: { orgId: u.orgId, labId: b.labId, name: b.name, keyPrefix: k.prefix, keyHash: k.hash, expiresAt: new Date(Date.now() + (b.validDays ?? GATEWAY_KEY_DAYS) * 86_400_000), createdBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "gateway.create", entityType: "LabGateway", entityId: g.id, meta: { labId: b.labId } });
    return { ...this.view(g), key: k.key, keyShownOnce: true };
  }

  async list(orgId: string) { return (await this.prisma.labGateway.findMany({ where: { orgId }, orderBy: { createdAt: "desc" } })).map((g) => this.view(g)); }

  /** New key now; the old one keeps working for `graceMinutes` so the agent can be reconfigured without losing messages. */
  async rotate(u: AuthUser, id: string, graceMinutes = GATEWAY_GRACE_MINUTES) {
    const g = await this.prisma.labGateway.findFirst({ where: { id, orgId: u.orgId } });
    if (!g) throw new NotFoundException({ code: "GATEWAY_NOT_FOUND" });
    if (g.status === "REVOKED") throw new ConflictException({ code: "GATEWAY_REVOKED" });
    const k = this.newKey();
    const now = new Date();
    const upd = await this.prisma.labGateway.update({ where: { id }, data: { keyPrefix: k.prefix, keyHash: k.hash, previousKeyHash: g.keyHash, previousKeyExpiresAt: new Date(now.getTime() + graceMinutes * 60_000), expiresAt: new Date(now.getTime() + GATEWAY_KEY_DAYS * 86_400_000), rotatedAt: now } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "gateway.rotate", entityType: "LabGateway", entityId: id, meta: { graceMinutes } });
    return { ...this.view(upd), key: k.key, keyShownOnce: true };
  }

  async revoke(u: AuthUser, id: string) {
    const g = await this.prisma.labGateway.findFirst({ where: { id, orgId: u.orgId } });
    if (!g) throw new NotFoundException({ code: "GATEWAY_NOT_FOUND" });
    const upd = await this.prisma.labGateway.update({ where: { id }, data: { status: "REVOKED", revokedAt: g.revokedAt ?? new Date(), previousKeyHash: null, previousKeyExpiresAt: null } });
    await this.prisma.gatewayEnrolmentCode.updateMany({ where: { orgId: u.orgId, gatewayId: id, usedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "gateway.revoke", entityType: "LabGateway", entityId: id });
    return this.view(upd);
  }

  // ---- one-time enrolment (the agent exchanges a code for its credential, so no key is ever copied by hand)
  /** A new single-use code for a gateway. Shown once; only its hash is stored. Any earlier unused code of the same gateway stays valid until it expires or is revoked. */
  async createEnrolmentCode(u: AuthUser, id: string, minutes = ENROL_CODE_MINUTES) {
    const g = await this.prisma.labGateway.findFirst({ where: { id, orgId: u.orgId } });
    if (!g) throw new NotFoundException({ code: "GATEWAY_NOT_FOUND" });
    if (g.status === "REVOKED") throw new ConflictException({ code: "GATEWAY_REVOKED" });
    const code = `kxe_${randomBytes(24).toString("base64url")}`;
    const row = await this.prisma.gatewayEnrolmentCode.create({ data: { orgId: u.orgId, gatewayId: id, codeHash: sha(code), codePrefix: code.slice(0, 8), expiresAt: new Date(Date.now() + minutes * 60_000), createdBy: u.staffId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "gateway.enrol_code_create", entityType: "LabGateway", entityId: id, meta: { codeId: row.id, minutes } });
    return { id: row.id, gatewayId: id, code, codeShownOnce: true, expiresAt: row.expiresAt };
  }

  private codeView(c: { id: string; gatewayId: string; codePrefix: string; expiresAt: Date; usedAt: Date | null; revokedAt: Date | null; createdAt: Date }) {
    const status = c.usedAt ? "USED" : c.revokedAt ? "REVOKED" : c.expiresAt.getTime() < Date.now() ? "EXPIRED" : "PENDING";
    return { id: c.id, gatewayId: c.gatewayId, codePrefix: c.codePrefix, status, expiresAt: c.expiresAt, usedAt: c.usedAt, revokedAt: c.revokedAt, createdAt: c.createdAt };
  }
  async listEnrolmentCodes(orgId: string, gatewayId: string) {
    return (await this.prisma.gatewayEnrolmentCode.findMany({ where: { orgId, gatewayId }, orderBy: { createdAt: "desc" }, take: 50 })).map((c) => this.codeView(c));
  }
  async revokeEnrolmentCode(u: AuthUser, gatewayId: string, codeId: string) {
    const c = await this.prisma.gatewayEnrolmentCode.findFirst({ where: { id: codeId, gatewayId, orgId: u.orgId } });
    if (!c) throw new NotFoundException({ code: "ENROL_CODE_NOT_FOUND" });
    if (c.usedAt) throw new ConflictException({ code: "ENROL_CODE_USED" });
    const upd = c.revokedAt ? c : await this.prisma.gatewayEnrolmentCode.update({ where: { id: c.id }, data: { revokedAt: new Date() } });
    if (!c.revokedAt) await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "gateway.enrol_code_revoke", entityType: "LabGateway", entityId: gatewayId, meta: { codeId } });
    return this.codeView(upd);
  }

  /**
   * Redeems a code: the single conditional UPDATE makes use atomic (two racing agents cannot both win). Issues a fresh key and retires the old one at once (re-enrolling is the recovery path
   * for a lost credential). Every failure is the same 401 so a guess learns nothing. Returns what the agent needs to start: id, key, expiry and the instruments of its site.
   */
  async redeemEnrolmentCode(code: string | undefined, gate?: (orgId: string) => Promise<void> | void) {
    const fail = () => new UnauthorizedException({ code: "ENROL_CODE_INVALID" });
    if (!code || code.length < 8 || code.length > 200) throw fail();
    const now = new Date();
    const row = await this.prisma.gatewayEnrolmentCode.findUnique({ where: { codeHash: sha(code) } });
    if (!row) throw fail();
    const g = await this.prisma.labGateway.findUnique({ where: { id: row.gatewayId } });
    if (!g || g.status !== "ACTIVE") throw fail();
    if (gate) await gate(g.orgId); // a refusal here (flag off) leaves the code unused
    const claimed = await this.prisma.gatewayEnrolmentCode.updateMany({ where: { id: row.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
    if (claimed.count !== 1) throw fail();
    const k = this.newKey();
    const upd = await this.prisma.labGateway.update({ where: { id: g.id }, data: { keyPrefix: k.prefix, keyHash: k.hash, previousKeyHash: null, previousKeyExpiresAt: null, expiresAt: new Date(now.getTime() + GATEWAY_KEY_DAYS * 86_400_000), rotatedAt: now } });
    const instruments = await this.prisma.instrument.findMany({ where: { orgId: g.orgId, labId: g.labId, active: true }, select: { id: true, name: true, protocol: true }, orderBy: { name: "asc" } });
    await this.audit.record({ orgId: g.orgId, actorId: null, action: "gateway.enrol", entityType: "LabGateway", entityId: g.id, meta: { codeId: row.id } });
    return { gatewayId: g.id, key: k.key, expiresAt: upd.expiresAt.toISOString(), instruments: instruments.map((i) => ({ id: i.id, name: i.name, ...(i.protocol ? { protocol: i.protocol } : {}) })) };
  }

  /** Authenticates the agent. One generic failure for unknown id, wrong key, revoked and expired keys, so nothing about the account leaks; the reason code differs only for an EXPIRED key the right holder must renew. */
  async authenticate(gatewayId: string | undefined, key: string | undefined) {
    const fail = () => new UnauthorizedException({ code: "GATEWAY_AUTH_FAILED" });
    if (!gatewayId || !key) throw fail();
    const g = await this.prisma.labGateway.findUnique({ where: { id: gatewayId } });
    if (!g || g.status !== "ACTIVE") throw fail();
    const h = sha(key);
    const now = Date.now();
    const current = same(h, g.keyHash);
    const previous = !current && g.previousKeyHash != null && g.previousKeyExpiresAt != null && g.previousKeyExpiresAt.getTime() > now && same(h, g.previousKeyHash);
    if (!current && !previous) throw fail();
    if (g.expiresAt.getTime() < now) throw new UnauthorizedException({ code: "GATEWAY_KEY_EXPIRED", message: "rotate the gateway key" });
    await this.prisma.labGateway.update({ where: { id: g.id }, data: { lastSeenAt: new Date() } });
    return { id: g.id, orgId: g.orgId, labId: g.labId, usedPreviousKey: previous, signingSecret: previous ? g.previousKeyHash! : g.keyHash };
  }

  /**
   * Lab Device Gateway: every request must carry a valid signature (HMAC-SHA256 keyed with the stored key hash, so nothing new is stored), be fresh (5 minutes)
   * and use a nonce once. `path` is the request path without the query string, as the agent signs it. Every failure is a 401 with a stable code.
   */
  async verifySignature(gw: { id: string; orgId: string; signingSecret: string }, req: { method: string; path: string; body: string; headers: Record<string, string | string[] | undefined> }, now = Date.now()): Promise<void> {
    const h = (k: string) => { const v = req.headers[k]; return Array.isArray(v) ? v[0] : v; };
    const ts = h("x-gateway-timestamp"), nonce = h("x-gateway-nonce"), sig = h("x-gateway-signature");
    const fail = (code: string) => new UnauthorizedException({ code });
    if (!ts || !nonce || !sig || !/^\d{10,16}$/.test(ts) || nonce.length < 16 || nonce.length > 64 || !/^[A-Za-z0-9_-]+$/.test(nonce) || !sig.startsWith(`${SIG_VERSION}=`)) throw fail("GATEWAY_SIGNATURE_REQUIRED");
    if (Math.abs(now - Number(ts)) > SIGNATURE_SKEW_MS) throw fail("GATEWAY_SIGNATURE_STALE");
    const want = createHmac("sha256", gw.signingSecret).update(signatureCanonical(req.method, req.path, ts, nonce, req.body)).digest("hex");
    if (!same(want, sig.slice(SIG_VERSION.length + 1))) throw fail("GATEWAY_SIGNATURE_INVALID");
    try {
      await this.prisma.gatewayRequestNonce.create({ data: { orgId: gw.orgId, gatewayId: gw.id, nonce } });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") throw fail("GATEWAY_NONCE_REPLAY");
      throw e;
    }
    // nonces older than the window can never be accepted again (the timestamp check refuses them), so they are dropped
    await this.prisma.gatewayRequestNonce.deleteMany({ where: { seenAt: { lt: new Date(now - 2 * SIGNATURE_SKEW_MS) } } });
  }

  assertInstrumentOfLab(inst: { labId: string }, gw: { labId: string }) {
    if (inst.labId !== gw.labId) throw new BadRequestException({ code: "INSTRUMENT_NOT_AT_GATEWAY_SITE" });
  }
}
