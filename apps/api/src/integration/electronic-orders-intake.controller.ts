import { Controller, HttpCode, Inject, NotFoundException, Post, Req } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Public } from "../auth/decorators";
import { appConfig } from "../config/app-config";
import type { AuthedRequest } from "../auth/auth.types";
import { CriticalService } from "../modules/critical/critical.service";
import { ElectronicOrdersService } from "../modules/electronic-orders/electronic-orders.service";
import { IntegrationAuthService } from "./integration-auth.service";
import { ResultDeliveryService } from "./result-delivery.service";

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
    const clientRef = `${c.source}:${c.id}`;
    // E46: OFF by default (LAB_INBOX_ELECTRONIC_ORDERS=on turns on retry, dead-letter and replay for this intake)
    return appConfig.inboxElectronicOrders() ? this.svc.receiveViaInbox(c.orgId, clientRef, req.body) : this.svc.receive(c.orgId, clientRef, req.body);
  }
}

/** Contracts 1.18.0: Kiorex relays the ordering doctor's acknowledgement of a critical result (LabCriticalAcknowledged). Same client rules as the order intake. */
@ApiTags("integration")
@Controller("integration/v1/critical-acknowledgements")
export class CriticalAcknowledgementIntakeController {
  constructor(@Inject(IntegrationAuthService) private readonly auth: IntegrationAuthService, @Inject(CriticalService) private readonly critical: CriticalService) {}
  @Public() @Post() @HttpCode(200)
  async intake(@Req() req: AuthedRequest & { body: any }) {
    const c = await this.auth.authenticate(req);
    if (c.source !== "KIORLY_CLINIC" && c.source !== "KIOREX_BOOKING") throw new NotFoundException({ code: "NOT_AVAILABLE_FOR_CLIENT" });
    return this.critical.acknowledgeFromIssuer(c.orgId, req.body);
  }
}

/** Contracts 1.42.0: Kiorex reports a held lab result (LabResultDeliveryHeld) and its resolution (LabResultDeliveryResolved). Kiorex client only; ids and codes only. */
@ApiTags("integration")
@Controller("integration/v1/result-delivery-events")
export class ResultDeliveryIntakeController {
  constructor(@Inject(IntegrationAuthService) private readonly auth: IntegrationAuthService, @Inject(ResultDeliveryService) private readonly svc: ResultDeliveryService) {}
  @Public() @Post() @HttpCode(200)
  async intake(@Req() req: AuthedRequest & { body: any }) {
    const c = await this.auth.authenticate(req);
    if (c.source !== "KIOREX_BOOKING") throw new NotFoundException({ code: "NOT_AVAILABLE_FOR_CLIENT" });
    return this.svc.receive(c.orgId, req.body);
  }
}
