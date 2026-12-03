import { BadRequestException, Body, Controller, HttpCode, Inject, NotFoundException, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../auth/decorators";
import type { AuthUser } from "../auth/auth.types";
import { devToolsEnabled } from "../providers/provider-env";
import { SubscriptionService } from "./subscription.service";

/**
 * DEV ONLY (404 in production or with PROVIDER_DEV_TOOLS=false), for the cross-product harness (close-e2e, Kiorly Pay WS5 model C): run the subscription
 * daily pass now, for the CALLER's organisation only (renewal, dunning, reminders, downgrade), optionally "as of" a given instant. The scheduler is
 * unchanged (every 6 hours, everyone). Never another organisation.
 */
@ApiTags("dev-subscription")
@ApiBearerAuth()
@Controller("dev/subscription")
export class DevSubscriptionController {
  constructor(@Inject(SubscriptionService) private readonly svc: SubscriptionService) {}

  @Post("run-daily") @HttpCode(200) @Perm("settings.manage")
  async runDaily(@CurrentUser() u: AuthUser, @Body() b: { now?: string } = {}) {
    if (!devToolsEnabled()) throw new NotFoundException();
    const now = b?.now ? new Date(b.now) : new Date();
    if (Number.isNaN(now.getTime())) throw new BadRequestException({ code: "INVALID_NOW", message: "now must be an ISO 8601 instant" });
    const result = await this.svc.runDaily(now, { orgIds: [u.orgId] });
    return { orgId: u.orgId, asOf: now.toISOString(), ...result };
  }
}
