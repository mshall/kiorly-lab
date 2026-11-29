import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
export const GATEWAY_KEY_DAYS = 90;
export const GATEWAY_GRACE_MINUTES = 60;

/**
 * ADR-067: credentials for the outbound-only Lab Gateway agent (one per site). The agent posts raw analyzer messages with `x-gateway-id` and `x-gateway-key`.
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
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "gateway.revoke", entityType: "LabGateway", entityId: id });
    return this.view(upd);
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
    return { id: g.id, orgId: g.orgId, labId: g.labId, usedPreviousKey: previous };
  }

  assertInstrumentOfLab(inst: { labId: string }, gw: { labId: string }) {
    if (inst.labId !== gw.labId) throw new BadRequestException({ code: "INSTRUMENT_NOT_AT_GATEWAY_SITE" });
  }
}
