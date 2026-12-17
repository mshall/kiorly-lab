import { Body, Controller, ForbiddenException, Get, Header, HttpCode, Inject, NotFoundException, Param, Post, Put, Res } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { CurrentUser, Perm, Public } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { FeatureFlagsService } from "../../feature-flags/feature-flags.service";
import { PASSPORT_PORTAL_FLAG, PassportPortalService } from "./passport-portal.service";

const Svc = z.object({ name: z.string().min(1).max(120), priceMinor: z.number().int().min(0).max(100_000_000).nullable(), currency: z.string().length(3) }).strict();
const Portal = z.object({
  slug: z.string().max(40).optional(), displayName: z.string().min(1).max(120), primaryColor: z.string().max(7).optional(), logoAssetPath: z.string().max(300).nullable().optional(),
  hours: z.string().max(300).nullable().optional(), directions: z.string().max(500).nullable().optional(), publicContact: z.string().max(120).nullable().optional(),
  services: z.array(Svc).max(200).optional(), allowedWidgetOrigins: z.array(z.string().max(200)).max(20).optional(), returnHosts: z.array(z.string().max(200)).max(20).optional(),
}).strict();

/** Staff side of the branded public page. Every action needs lab.passport_portal (OFF => 403 FEATURE_DISABLED). */
@ApiTags("passport-portal")
@Controller("passport-portal")
export class PassportPortalController {
  constructor(@Inject(PassportPortalService) private readonly svc: PassportPortalService, @Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService) {}
  private async gate(u: AuthUser) {
    if (!(await this.svc.enabledFor(u.orgId))) { const d = this.flags.evaluate(PASSPORT_PORTAL_FLAG, { orgId: u.orgId }); throw new ForbiddenException({ code: "FEATURE_DISABLED", key: d.key, scope: d.scope ?? "launch-locked" }); }
  }
  @ApiBearerAuth() @Get() @Perm("dashboard.read") async get(@CurrentUser() u: AuthUser) { await this.gate(u); return this.svc.get(u.orgId); }
  @ApiBearerAuth() @Put() @Perm("settings.manage") @ZBody(Portal) async put(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Portal>) { await this.gate(u); return this.svc.upsert(u, b); }
  @ApiBearerAuth() @Post("publish") @HttpCode(200) @Perm("settings.manage") async publish(@CurrentUser() u: AuthUser) { await this.gate(u); return this.svc.setStatus(u, "PUBLISHED"); }
  @ApiBearerAuth() @Post("unpublish") @HttpCode(200) @Perm("settings.manage") async unpublish(@CurrentUser() u: AuthUser) { await this.gate(u); return this.svc.setStatus(u, "UNPUBLISHED"); }
}

/** Public read of a PUBLISHED page. No auth; draft, unpublished, unknown slug and flag OFF are the same 404 and are never indexable. */
@ApiTags("passport-portal")
@Public()
@Controller("public/portal")
export class PublicPassportPortalController {
  constructor(@Inject(PassportPortalService) private readonly svc: PassportPortalService) {}
  @Get(":slug")
  @Header("Referrer-Policy", "no-referrer")
  async get(@Param("slug") slug: string, @Res({ passthrough: true }) res: Response) {
    const p = await this.svc.publicPortal(String(slug).toLowerCase());
    res.setHeader("X-Robots-Tag", p ? "index, follow" : "noindex, nofollow");
    res.setHeader("Cache-Control", p ? "public, max-age=60" : "no-store");
    if (!p) throw new NotFoundException();
    return p;
  }
}
