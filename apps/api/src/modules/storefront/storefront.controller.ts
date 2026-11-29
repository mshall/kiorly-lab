import { Body, Controller, Get, Header, Inject, Param, Post, Put, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm, Public } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { StorefrontService } from "./storefront.service";

const Store = z.object({ slug: z.string().min(3).max(40), displayName: z.string().min(2).max(120), displayNameAr: z.string().max(120).optional(), brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), welcomeText: z.string().max(500).optional(), terms: z.string().max(4000).optional(), enabled: z.boolean().optional(), bookingEnabled: z.boolean().optional(), homeCollectionEnabled: z.boolean().optional(), testCodes: z.array(z.string().min(1).max(64)).max(300).optional() }).strict();
const Book = z.object({ fullName: z.string().min(2).max(120), phone: z.string().min(6).max(24), dateOfBirth: z.string().max(10).optional(), sex: z.enum(["M", "F", "OTHER", "UNKNOWN"]).optional(), testCodes: z.array(z.string().min(1).max(64)).min(1).max(30), preferredAt: z.string().datetime().optional(), collectionType: z.enum(["IN_LAB", "HOME"]).optional(), address: z.string().max(300).optional(), consentGiven: z.boolean(), note: z.string().max(300).optional() }).strict();
const Confirm = z.object({ labId: z.string().optional(), confirmedTestCodes: z.array(z.string()).max(30).optional() }).strict();
const Decline = z.object({ reason: z.string().min(3).max(300) }).strict();

@ApiTags("storefront")
@Controller()
export class StorefrontController {
  constructor(@Inject(StorefrontService) private readonly svc: StorefrontService) {}
  @ApiBearerAuth() @Get("storefront") @Perm("dashboard.read") get(@CurrentUser() u: AuthUser) { return this.svc.get(u.orgId); }
  @ApiBearerAuth() @Put("storefront") @Perm("settings.manage") @ZBody(Store) put(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Store>) { return this.svc.upsert(u, b); }
  @ApiBearerAuth() @Get("storefront/bookings") @Perm("appointments.manage") bookings(@CurrentUser() u: AuthUser, @Query("status") s?: string) { return this.svc.bookings(u, s); }
  @ApiBearerAuth() @Post("storefront/bookings/:id/confirm") @Perm("orders.create") @ZBody(Confirm) confirm(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Confirm>) { return this.svc.confirm(u, id, b); }
  @ApiBearerAuth() @Post("storefront/bookings/:id/decline") @Perm("appointments.manage") @ZBody(Decline) decline(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Decline>) { return this.svc.decline(u, id, b.reason); }
  @Public() @Get("public/storefront/:slug") @Header("Cache-Control", "no-store") info(@Req() req: Request, @Param("slug") slug: string) { return this.svc.publicInfo(req.ip ?? "anon", slug); }
  @Public() @Post("public/storefront/:slug/bookings") @Header("Cache-Control", "no-store") @ZBody(Book) book(@Req() req: Request, @Param("slug") slug: string, @Body() b: z.infer<typeof Book>) { return this.svc.publicBook(req.ip ?? "anon", slug, b); }
  @Public() @Get("public/storefront/:slug/bookings/:ref") @Header("Cache-Control", "no-store") status(@Req() req: Request, @Param("slug") slug: string, @Param("ref") ref: string) { return this.svc.publicStatus(req.ip ?? "anon", slug, ref); }
}
