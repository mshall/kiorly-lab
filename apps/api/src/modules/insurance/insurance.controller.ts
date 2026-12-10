import { BadRequestException, Body, Controller, Get, Headers, Inject, Param, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { InsuranceService } from "./insurance.service";

const Cur = z.string().regex(/^[A-Z]{3}$/);
const Minor = z.number().int().min(0).max(1_000_000_000);
const Plan = z.object({
  planRef: z.string().min(1).max(60), name: z.string().min(1).max(120), coverageBps: z.number().int().min(0).max(10_000), copayMinor: Minor.optional(), annualLimitMinor: Minor.optional(),
  preauthRequired: z.array(z.string().max(100)).max(500).optional(), excludedServices: z.array(z.string().max(100)).max(500).optional(),
}).strict();
const Payer = z.object({ name: z.string().trim().min(1).max(120), mode: z.enum(["MANUAL", "MOCK", "REAL"]), currency: Cur, plans: z.array(Plan).max(50), active: z.boolean().optional() }).strict();
const PriceList = z.object({ planRef: z.string().max(60).optional(), currency: Cur, entries: z.array(z.object({ serviceRef: z.string().min(1).max(100), priceMinor: Minor, validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict()).max(5000) }).strict();
const Quote = z.object({ payerRef: z.string().min(1).max(60), planRef: z.string().max(60).optional(), testId: z.string().min(1).max(100), on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
const Eligibility = z.object({
  patientId: z.string().min(1).max(60), payerRef: z.string().min(1).max(60), planRef: z.string().max(60).optional(), memberRef: z.string().trim().min(1).max(60), testIds: z.array(z.string().max(100)).max(200).optional(),
  validUntil: z.string().max(40).optional(), manual: z.object({ status: z.enum(["ELIGIBLE", "NOT_ELIGIBLE", "PARTIAL", "UNKNOWN", "ERROR"]), coveragePercent: z.number().min(0).max(100).optional(), copayMinor: Minor.optional() }).strict().optional(),
}).strict();
const Claim = z.object({ invoiceId: z.string().min(1).max(60), payerRef: z.string().min(1).max(60), planRef: z.string().max(60).optional(), memberRef: z.string().trim().min(1).max(60), eligibilityCheckId: z.string().max(80).optional() }).strict();
const Check = z.object({ eligibilityCheckId: z.string().max(80).optional() }).strict();
const Decision = z.object({ approvedMinor: z.array(Minor).max(500).optional(), rejectionCode: z.string().trim().min(1).max(40).optional(), mock: z.boolean().optional() }).strict();
const Remit = z.object({ paidMinor: Minor, remittanceRef: z.string().trim().min(1).max(80) }).strict();
const Appeal = z.object({ reason: z.string().trim().min(5).max(500) }).strict();
const AppealDecision = z.object({ outcome: z.enum(["UPHELD", "OVERTURNED", "WITHDRAWN"]), note: z.string().trim().max(500).optional() }).strict();
const ListQ = z.object({ status: z.string().max(30).optional(), invoiceId: z.string().max(60).optional() }).strict();
const DenialQ = z.object({ currency: Cur }).strict();
/** Query validation in the handler (ZQuery assigns req.query, which Express 5 makes read-only). */
const q = <T extends z.ZodType>(schema: T, v: unknown): z.infer<T> => { const r = schema.safeParse(v ?? {}); if (!r.success) throw new BadRequestException({ code: "INVALID_INPUT", message: "A value in the request is malformed or out of range" }); return r.data; };

/** E34 insurance and claims (insuranceCore); flag lab.insurance_claims, launch-locked OFF. Payers MANUAL / MOCK only. */
@ApiTags("insurance")
@ApiBearerAuth()
@Controller("insurance")
export class InsuranceController {
  constructor(@Inject(InsuranceService) private readonly svc: InsuranceService) {}
  @Get("payers") @Perm("billing.read") payers(@CurrentUser() u: AuthUser) { return this.svc.listPayers(u); }
  @Put("payers/:payerRef") @Perm("billing.pricing") @ZBody(Payer) payer(@CurrentUser() u: AuthUser, @Param("payerRef") ref: string, @Body() b: z.infer<typeof Payer>) { return this.svc.upsertPayer(u, ref, b); }
  @Put("payers/:payerRef/price-list") @Perm("billing.pricing") @ZBody(PriceList) prices(@CurrentUser() u: AuthUser, @Param("payerRef") ref: string, @Body() b: z.infer<typeof PriceList>) { return this.svc.setPriceList(u, ref, b); }
  @Post("quote") @Perm("billing.invoice") @ZBody(Quote) quote(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Quote>) { return this.svc.quote(u, b); }
  @Post("eligibility") @Perm("billing.invoice") @ZBody(Eligibility) eligibility(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Eligibility>) { return this.svc.checkEligibility(u, b); }
  @Get("queues") @Perm("billing.read") queues(@CurrentUser() u: AuthUser) { return this.svc.queues(u); }
  @Get("claims") @Perm("billing.read") claims(@CurrentUser() u: AuthUser, @Query() query: unknown) { return this.svc.listClaims(u, q(ListQ, query)); }
  @Get("denials") @Perm("billing.read") denials(@CurrentUser() u: AuthUser, @Query() query: unknown) { return this.svc.denials(u, q(DenialQ, query).currency); }
  @Post("claims") @Perm("billing.invoice") @ZBody(Claim) create(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Claim>, @Headers("idempotency-key") key?: string) { return this.svc.createClaim(u, b, key || undefined); }
  @Get("claims/:claimId") @Perm("billing.read") claim(@CurrentUser() u: AuthUser, @Param("claimId") id: string) { return this.svc.getClaim(u, id); }
  @Post("claims/:claimId/check") @Perm("billing.invoice") @ZBody(Check) check(@CurrentUser() u: AuthUser, @Param("claimId") id: string, @Body() b: z.infer<typeof Check>) { return this.svc.checkClaim(u, id, b.eligibilityCheckId); }
  @Post("claims/:claimId/submit") @Perm("billing.invoice") submit(@CurrentUser() u: AuthUser, @Param("claimId") id: string) { return this.svc.submit(u, id); }
  @Post("claims/:claimId/in-review") @Perm("billing.invoice") review(@CurrentUser() u: AuthUser, @Param("claimId") id: string) { return this.svc.inReview(u, id); }
  @Post("claims/:claimId/cancel") @Perm("billing.invoice") cancel(@CurrentUser() u: AuthUser, @Param("claimId") id: string) { return this.svc.cancel(u, id); }
  @Post("claims/:claimId/adjudicate") @Perm("billing.pricing") @ZBody(Decision) adjudicate(@CurrentUser() u: AuthUser, @Param("claimId") id: string, @Body() b: z.infer<typeof Decision>) { return this.svc.adjudicate(u, id, b); }
  @Post("claims/:claimId/remit") @Perm("billing.payment") @ZBody(Remit) remit(@CurrentUser() u: AuthUser, @Param("claimId") id: string, @Body() b: z.infer<typeof Remit>) { return this.svc.remit(u, id, b); }
  @Get("claims/:claimId/appeals") @Perm("billing.read") appeals(@CurrentUser() u: AuthUser, @Param("claimId") id: string) { return this.svc.appeals(u, id); }
  @Post("claims/:claimId/appeals") @Perm("billing.invoice") @ZBody(Appeal) appeal(@CurrentUser() u: AuthUser, @Param("claimId") id: string, @Body() b: z.infer<typeof Appeal>) { return this.svc.fileAppeal(u, id, b.reason); }
  @Post("appeals/:id/decide") @Perm("billing.pricing") @ZBody(AppealDecision) decideAppeal(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof AppealDecision>) { return this.svc.decideAppeal(u, id, b.outcome, b.note); }
  @Post("claims/:claimId/resubmit") @Perm("billing.invoice") resubmit(@CurrentUser() u: AuthUser, @Param("claimId") id: string, @Headers("idempotency-key") key?: string) { return this.svc.resubmit(u, id, key || undefined); }
}
