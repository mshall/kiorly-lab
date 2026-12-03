import { Controller, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Public } from "../auth/decorators";
import type { AuthedRequest } from "../auth/auth.types";
import { KiorlyPayEventsService } from "./kiorly-pay-events.service";

/**
 * Kiorly Pay product callbacks (WS5): POST /api/v1/integration/v1/kiorly-pay/events. Public route authenticated by the signature only
 * (X-Kiorly-Timestamp, X-Kiorly-Signature = signWebhook with KIORLY_PAY_CALLBACK_SECRET over the raw body). Accepted whatever the flag, so
 * payments already made through Kiorly Pay stay serviceable after lab.kiorly_pay is switched off.
 */
@ApiTags("provider-webhooks")
@Controller("integration/v1/kiorly-pay/events")
export class KiorlyPayEventsController {
  constructor(@Inject(KiorlyPayEventsService) private readonly events: KiorlyPayEventsService) {}
  @Public() @Post() @HttpCode(200)
  receive(@Req() req: AuthedRequest) {
    return this.events.ingest(req.rawBody?.toString("utf8") ?? "", req.headers as Record<string, unknown>);
  }
}
