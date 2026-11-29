import { Body, Controller, Get, Inject, Param, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { CatalogueService } from "../catalogue/catalogue.service";
import { CriticalService } from "./critical.service";
import { OnCallService } from "./on-call.service";

const Ack = z.object({ note: z.string().trim().max(500).optional() }).strict();
const Channels = z.array(z.enum(["SMS", "WHATSAPP", "PUSH", "VOICE"])).min(1).max(4);
const Contact = z.object({ name: z.string().min(2).max(120), roleLabel: z.string().min(2).max(80), phone: z.string().min(6).max(24).optional(), staffId: z.string().optional(), channels: Channels, level: z.number().int().min(0).max(2), daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).optional(), startHour: z.number().int().min(0).max(23).nullable().optional(), endHour: z.number().int().min(0).max(24).nullable().optional() }).strict();
const Active = z.object({ active: z.boolean() }).strict();
const Manual = z.object({ method: z.enum(["PHONE_CALL", "IN_PERSON", "SMS_MANUAL", "OTHER"]), outcome: z.enum(["REACHED", "NOT_REACHED", "LEFT_MESSAGE"]), contactId: z.string().optional(), note: z.string().max(300).optional() }).strict();
const Outage = z.object({ kind: z.enum(["MESSAGING_PROVIDER", "INTERNET", "SYSTEM", "OTHER"]), procedure: z.string().min(10).max(1000) }).strict();
const CloseOutage = z.object({ summary: z.string().min(5).max(1000) }).strict();
const CriticalBody = z.object({ criticalLow: z.coerce.number().nullable().optional(), criticalHigh: z.coerce.number().nullable().optional(), ackWithinMinutes: z.number().int().min(1).max(1440) }).strict();

/** Safety path (ADR-025): not flag-gated, no switch. */
@ApiTags("critical")
@ApiBearerAuth()
@Controller()
export class CriticalController {
  constructor(
    @Inject(CriticalService) private readonly svc: CriticalService,
    @Inject(CatalogueService) private readonly catalogue: CatalogueService,
    @Inject(OnCallService) private readonly oncall: OnCallService,
  ) {}

  @Get("critical-alerts") @Perm("critical.read") list(@CurrentUser() u: AuthUser, @Query("status") status?: string) { return this.svc.list(u.orgId, status); }
  @Post("critical-alerts/:id/ack") @Perm("critical.ack") @ZBody(Ack) ack(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Ack>) { return this.svc.acknowledge(u, id, b.note); }
  @Get("critical-rules") @Perm("critical.read") rules(@CurrentUser() u: AuthUser) { return this.catalogue.listCriticalRules(u.orgId); }
  @Put("analytes/:id/critical-rule") @Perm("critical.configure") @ZBody(CriticalBody) setRule(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof CriticalBody>) { return this.catalogue.setCriticalRule(u, id, b); }

  // ---- ADR-083 fallback: on-call contacts, manual escalation, outage record, failed deliveries. Safety path: no plan, flag, payment or AI dependency.
  @Get("critical/on-call") @Perm("critical.read") onCallList(@CurrentUser() u: AuthUser) { return this.oncall.list(u.orgId, ["OWNER", "LAB_DIRECTOR", "SUPERVISOR"].includes(u.role)); }
  @Post("critical/on-call") @Perm("critical.configure") @ZBody(Contact) onCallCreate(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Contact>) { return this.oncall.create(u, b); }
  @Put("critical/on-call/:id/active") @Perm("critical.configure") @ZBody(Active) onCallActive(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Active>) { return this.oncall.setActive(u, id, b.active); }
  @Post("critical-alerts/:id/manual-escalation") @Perm("critical.ack") @ZBody(Manual) manual(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Manual>) { return this.oncall.recordManual(u, id, b); }
  @Get("critical-alerts/:id/manual-escalation") @Perm("critical.read") manualList(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.oncall.listManual(u.orgId, id); }
  @Post("critical-alerts/:id/escalate-now") @Perm("critical.configure") escalateNow(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.escalateNow(u, id); }
  @Get("critical/delivery-issues") @Perm("critical.read") issues(@CurrentUser() u: AuthUser, @Query("status") status?: string) { return this.oncall.issues(u.orgId, status === "RESOLVED" ? "RESOLVED" : "OPEN"); }
  @Get("critical/outages") @Perm("critical.read") outages(@CurrentUser() u: AuthUser) { return this.oncall.outages(u.orgId); }
  @Get("critical/outages/current") @Perm("critical.read") async outage(@CurrentUser() u: AuthUser) { return { outage: await this.oncall.currentOutage(u.orgId) }; }
  @Post("critical/outages") @Perm("critical.ack") @ZBody(Outage) declare(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Outage>) { return this.oncall.declareOutage(u, b); }
  @Post("critical/outages/:id/close") @Perm("critical.ack") @ZBody(CloseOutage) closeOutage(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof CloseOutage>) { return this.oncall.closeOutage(u, id, b.summary); }
}
