import { Body, Controller, Get, Inject, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { AiAssistService } from "./ai-assist.service";

const Terms = z.object({ terms: z.array(z.string().min(1).max(200)).min(1).max(50) }).strict();
const Toggle = z.object({ enabled: z.boolean() }).strict();

@ApiTags("ai-assist")
@ApiBearerAuth()
@Controller("ai-assist")
export class AiAssistController {
  constructor(@Inject(AiAssistService) private readonly svc: AiAssistService) {}
  @Get("status") @Perm("dashboard.read") status(@CurrentUser() u: AuthUser) { return this.svc.status(u.orgId); }
  @Put("settings") @Perm("settings.manage") @ZBody(Toggle) set(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Toggle>) { return this.svc.setEnabled(u, b.enabled); }
  @Post("test-mapping") @Perm("catalogue.read") @ZBody(Terms) map(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Terms>) { return this.svc.mapTerms(u, b.terms); }
  @Get("anomaly-hints") @Perm("results.read") hints(@CurrentUser() u: AuthUser, @Query("orderId") orderId: string) { return this.svc.anomalyHints(u, orderId); }
}
