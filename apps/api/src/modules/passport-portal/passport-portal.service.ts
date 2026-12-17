import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { FeatureFlagsService } from "../../feature-flags/feature-flags.service";
import { PrismaService } from "../../prisma/prisma.service";
import { isHexColor, isHttpsOrigin, publicProjection, validateSlug, type PortalRow, type PortalService } from "./portal-profile.core";

export const PASSPORT_PORTAL_FLAG = "lab.passport_portal";

export interface PortalInput { slug?: string; displayName: string; primaryColor?: string; logoAssetPath?: string | null; hours?: string | null; directions?: string | null; publicContact?: string | null; services?: PortalService[]; allowedWidgetOrigins?: string[]; returnHosts?: string[] }

/**
 * PASSPORT_SCALE_01 ps-09 (Laboratory). Same contract as the Clinic portal. The public path segment is Storefront.slug (the one existing slug store);
 * this service never keeps a slug of its own. A first save creates an unpublished DRAFT. Everything is behind lab.passport_portal (launch-locked, OFF).
 */
@Injectable()
export class PassportPortalService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService, @Inject(AuditService) private readonly audit: AuditService) {}

  async enabledFor(orgId: string): Promise<boolean> {
    const t = await this.prisma.tenant.findUnique({ where: { id: orgId }, select: { marketCode: true } });
    return !!t && this.flags.evaluate(PASSPORT_PORTAL_FLAG, { orgId, market: t.marketCode }).enabled;
  }

  async get(orgId: string) {
    const [profile, sf] = await Promise.all([this.prisma.passportPortalProfile.findUnique({ where: { orgId } }), this.prisma.storefront.findUnique({ where: { orgId }, select: { slug: true } })]);
    return profile ? { ...profile, slug: sf?.slug ?? null } : null;
  }

  async upsert(u: AuthUser, input: PortalInput) {
    const orgId = u.orgId;
    const sf = await this.prisma.storefront.findUnique({ where: { orgId } });
    const slug = (input.slug ?? sf?.slug ?? "").toLowerCase();
    if (sf && input.slug && slug !== sf.slug) throw new ConflictException({ code: "PORTAL_SLUG_FIXED", message: "The path is the storefront path; change it in the storefront settings" });
    const v = validateSlug(slug);
    if (!v.ok) throw new BadRequestException({ code: `PORTAL_SLUG_${v.reason}`, message: "Invalid slug" });
    if (input.primaryColor && !isHexColor(input.primaryColor)) throw new BadRequestException({ code: "PORTAL_COLOR_INVALID", message: "Invalid colour" });
    if (input.logoAssetPath && !(input.logoAssetPath.startsWith("/") && !input.logoAssetPath.startsWith("//") && !input.logoAssetPath.includes("\\"))) throw new BadRequestException({ code: "PORTAL_LOGO_INVALID", message: "Logo must be an uploaded asset path" });
    for (const o of input.allowedWidgetOrigins ?? []) if (!isHttpsOrigin(o)) throw new BadRequestException({ code: "PORTAL_ORIGIN_INVALID", message: "Origins must be https origins" });
    if (!sf) {
      // The one slug store: a disabled Storefront holds the path (no booking page is live: enabled=false).
      const taken = await this.prisma.storefront.findUnique({ where: { slug }, select: { id: true } });
      if (taken) throw new ConflictException({ code: "PORTAL_SLUG_TAKEN", message: "Slug unavailable" });
      await this.prisma.storefront.create({ data: { orgId, slug, displayName: input.displayName, enabled: false, bookingEnabled: false } });
    }
    const data = {
      displayName: input.displayName, primaryColor: input.primaryColor ?? "#4338CA", logoAssetPath: input.logoAssetPath ?? null, hours: input.hours ?? null,
      directions: input.directions ?? null, publicContact: input.publicContact ?? null, services: (input.services ?? []) as object, allowedWidgetOrigins: input.allowedWidgetOrigins ?? [], returnHosts: input.returnHosts ?? [],
    };
    const row = await this.prisma.passportPortalProfile.upsert({ where: { orgId }, create: { orgId, ...data }, update: data });
    await this.audit.record({ orgId, actorId: u.staffId, action: "passport_portal.upsert", entityType: "PassportPortalProfile", entityId: row.id, meta: { status: row.status } });
    return { ...row, slug };
  }

  async setStatus(u: AuthUser, status: "PUBLISHED" | "UNPUBLISHED", now = new Date()) {
    const p = await this.prisma.passportPortalProfile.findUnique({ where: { orgId: u.orgId } });
    if (!p) throw new NotFoundException("No portal draft");
    if (status === "PUBLISHED" && (!p.displayName || (p.services as unknown[]).length === 0)) throw new BadRequestException({ code: "PORTAL_NOT_READY", message: "Add a name and at least one public service before publishing" });
    const row = await this.prisma.passportPortalProfile.update({ where: { orgId: u.orgId }, data: { status, publishedAt: status === "PUBLISHED" ? now : p.publishedAt } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: `passport_portal.${status.toLowerCase()}`, entityType: "PassportPortalProfile", entityId: row.id, meta: {} });
    return row;
  }

  /** Public read by slug. Null (the caller answers 404) for unknown slug, draft, unpublished and flag OFF alike, so nothing can be discovered. */
  async publicPortal(slug: string) {
    const sf = await this.prisma.storefront.findUnique({ where: { slug }, select: { orgId: true, slug: true } });
    if (!sf) return null;
    const p = await this.prisma.passportPortalProfile.findUnique({ where: { orgId: sf.orgId } });
    if (!p || p.status !== "PUBLISHED") return null;
    if (!(await this.enabledFor(sf.orgId))) return null;
    return publicProjection({ ...p, slug: sf.slug, services: p.services as unknown as PortalRow["services"], status: p.status });
  }
}
