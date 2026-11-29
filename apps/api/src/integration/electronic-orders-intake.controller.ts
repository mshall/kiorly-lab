import { Controller, HttpCode, Inject, NotFoundException, Post, Req } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Public } from "../auth/decorators";
import type { AuthedRequest } from "../auth/auth.types";
import { ElectronicOrdersService } from "../modules/electronic-orders/electronic-orders.service";
import { IntegrationAuthService } from "./integration-auth.service";

/**
 * Signed intake of LabOrderIssued / LabOrderCancelled / LabOrderSuperseded (contracts 1.17.0). Issuers: Kiorly Clinic, and Kiorex for telemedicine and external doctors.
 * The body is the event envelope. Verified, deduplicated by event id, stored immutably per version. Creates no lab order and nothing chargeable.
 */
@ApiTags("integration")
@Controller("integration/v1/lab-order-events")
export class ElectronicOrdersIntakeController {
  constructor(@Inject(IntegrationAuthService) private readonly auth: IntegrationAuthService, @Inject(ElectronicOrdersService) private readonly svc: ElectronicOrdersService) {}
  @Public() @Post() @HttpCode(200)
  async intake(@Req() req: AuthedRequest & { body: any }) {
    const c = await this.auth.authenticate(req);
    if (c.source !== "KIORLY_CLINIC" && c.source !== "KIOREX_BOOKING") throw new NotFoundException({ code: "NOT_AVAILABLE_FOR_CLIENT" });
    return this.svc.receive(c.orgId, `${c.source}:${c.id}`, req.body);
  }
}
