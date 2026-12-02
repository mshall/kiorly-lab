import { Body, Controller, Get, Inject, Param, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../auth/decorators";
import type { AuthUser } from "../auth/auth.types";
import { ZBody, z } from "../common/zod";
import { ProviderSettingsService } from "./provider-settings.service";

const Set = z.object({ mode: z.enum(["simulated", "sandbox", "live"]), adapter: z.string().max(60).optional(), settings: z.record(z.string(), z.string().max(300)).optional(), reason: z.string().max(500).optional() }).strict();

/** Same shape as Radiology's ops pages: GET /providers lists the families, PUT /providers/:family changes one. Owner and lab director only. */
@ApiTags("ops")
@ApiBearerAuth()
@Controller("providers")
export class ProviderSettingsController {
  constructor(@Inject(ProviderSettingsService) private readonly svc: ProviderSettingsService) {}
  @Get() @Perm("providers.manage") list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Get("requests") @Perm("providers.manage") requests(@CurrentUser() u: AuthUser, @Query() q: { state?: string; family?: string }) { return this.svc.requests(u, q); }
  @Put(":family") @Perm("providers.manage") @ZBody(Set) set(@CurrentUser() u: AuthUser, @Param("family") family: string, @Body() b: z.infer<typeof Set>) { return this.svc.set(u, family, b); }
  @Post(":family/requests/:id/approve") @Perm("providers.manage") approve(@CurrentUser() u: AuthUser, @Param("family") family: string, @Param("id") id: string) { return this.svc.approve(u, family, id); }
  @Post(":family/requests/:id/reject") @Perm("providers.manage") reject(@CurrentUser() u: AuthUser, @Param("family") family: string, @Param("id") id: string) { return this.svc.reject(u, family, id); }
}
