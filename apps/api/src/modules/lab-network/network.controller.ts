import { Body, Controller, Get, Inject, Param, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { NetworkService } from "./network.service";

const Invite = z.object({ partnerSlug: z.string().min(2).max(60), note: z.string().max(300).optional() }).strict();
const Respond = z.object({ action: z.enum(["ACCEPT", "DECLINE", "SUSPEND", "END"]) }).strict();
const Offer = z.object({ testCode: z.string().min(1).max(64), price: z.number().min(0).max(1_000_000), tatHours: z.number().int().min(1).max(2000).optional(), active: z.boolean().optional() }).strict();
const Quote = z.object({ partnerId: z.string(), lines: z.array(z.object({ senderTestCode: z.string().min(1), partnerTestCode: z.string().min(1) }).strict()).min(1).max(50) }).strict();
const Referral = z.object({ partnerId: z.string(), orderId: z.string(), quotationId: z.string(), specimenIds: z.array(z.string()).min(1).max(20), consentRecorded: z.boolean(), manifestId: z.string().optional(), clinicalInfo: z.string().max(500).optional() }).strict();
const Reason = z.object({ reason: z.string().max(300).optional() }).strict();
const Receive = z.object({ scannedGlobalIds: z.array(z.string()).min(1).max(20), temperatureC: z.number().min(-90).max(60).optional(), unsuitable: z.array(z.object({ globalId: z.string(), reason: z.string().min(3).max(200) }).strict()).max(20).optional() }).strict();
const Pay = z.object({ amount: z.number().positive().max(10_000_000), method: z.string().min(2).max(30), reference: z.string().min(3).max(80) }).strict();
const Dispute = z.object({ reasonCode: z.enum(["WRONG_PRICE", "TEST_NOT_PERFORMED", "DUPLICATE_BILLING", "QUALITY", "OTHER"]), note: z.string().min(5).max(500), disputedAmount: z.number().positive() }).strict();
const Resolve = z.object({ action: z.enum(["CREDIT", "REJECT", "WITHDRAW"]), creditAmount: z.number().positive().optional(), resolution: z.string().min(3).max(500) }).strict();

/** Lab Network (ADR-089), behind the B2B referral switch of both laboratories. */
@ApiTags("lab-network")
@ApiBearerAuth()
@Controller("network")
export class NetworkController {
  constructor(@Inject(NetworkService) private readonly svc: NetworkService) {}
  @Get("partners") @Perm("dashboard.read") partners(@CurrentUser() u: AuthUser) { return this.svc.partners(u.orgId); }
  @Post("partners") @Perm("settings.manage") @ZBody(Invite) invite(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Invite>) { return this.svc.invite(u, b.partnerSlug, b.note); }
  @Post("partners/:id/respond") @Perm("settings.manage") @ZBody(Respond) respond(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Respond>) { return this.svc.respond(u, id, b.action); }
  @Get("offers") @Perm("dashboard.read") offers(@CurrentUser() u: AuthUser) { return this.svc.myOffers(u.orgId); }
  @Put("offers") @Perm("settings.manage") @ZBody(Offer) offer(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Offer>) { return this.svc.setOffer(u, b); }
  @Get("partners/:id/offers") @Perm("orders.create") partnerOffers(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.partnerOffers(u, id); }
  @Post("quotations") @Perm("orders.create") @ZBody(Quote) quote(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Quote>) { return this.svc.quote(u, b); }
  @Get("referrals") @Perm("orders.read") list(@CurrentUser() u: AuthUser, @Query() q: { direction?: string; status?: string }) { return this.svc.list(u.orgId, q); }
  @Get("referrals/:id") @Perm("orders.read") get(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.view(u.orgId, id); }
  @Post("referrals") @Perm("orders.create") @ZBody(Referral) create(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Referral>) { return this.svc.createReferral(u, b); }
  @Post("referrals/:id/send") @Perm("orders.create") send(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.send(u, id); }
  @Post("referrals/:id/cancel") @Perm("orders.cancel") @ZBody(Reason) cancel(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Reason>) { return this.svc.cancel(u, id, b.reason); }
  @Post("referrals/:id/accept") @Perm("specimens.receive") accept(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.answer(u, id, true); }
  @Post("referrals/:id/reject") @Perm("specimens.receive") @ZBody(Reason) reject(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Reason>) { return this.svc.answer(u, id, false, b.reason); }
  @Post("referrals/:id/receive") @Perm("specimens.receive") @ZBody(Receive) receive(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Receive>) { return this.svc.receive(u, id, b); }
  @Post("referrals/:id/fail") @Perm("specimens.receive") @ZBody(Reason) fail(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Reason>) { return this.svc.fail(u, id, b.reason ?? ""); }
  @Post("referrals/:id/recollect") @Perm("specimens.reject") recollect(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.recollect(u, id); }
  @Post("referrals/:id/return-results") @Perm("reports.release") returnResults(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.retryReturn(u, id); }
  @Get("referrals/:id/results") @Perm("results.read") results(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.results(u.orgId, id); }
  @Get("invoices") @Perm("billing.read") invoices(@CurrentUser() u: AuthUser, @Query("role") role?: string) { return this.svc.invoices(u.orgId, role); }
  @Post("invoices/:id/payments") @Perm("billing.payment") @ZBody(Pay) pay(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Pay>) { return this.svc.reportPayment(u, id, b); }
  @Post("payments/:id/confirm") @Perm("billing.invoice") confirm(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.confirmPayment(u, id); }
  @Get("disputes") @Perm("billing.read") disputes(@CurrentUser() u: AuthUser) { return this.svc.disputes(u.orgId); }
  @Post("invoices/:id/disputes") @Perm("billing.payment") @ZBody(Dispute) dispute(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Dispute>) { return this.svc.raiseDispute(u, id, b); }
  @Post("disputes/:id/resolve") @Perm("billing.invoice") @ZBody(Resolve) resolve(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Resolve>) { return this.svc.resolveDispute(u, id, b); }
  @Get("partners/:id/settlement") @Perm("billing.read") settlement(@CurrentUser() u: AuthUser, @Param("id") id: string, @Query() q: { from?: string; to?: string }) { return this.svc.settlement(u, id, q); }
}
