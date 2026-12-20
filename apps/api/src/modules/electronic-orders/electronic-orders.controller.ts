import { fromWire } from "../../common/contract-wire";
import { Body, Controller, Get, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { ElectronicOrdersService } from "./electronic-orders.service";
import { LOCALES } from "../../common/locale";

const Accept = z.object({
  patient: z.object({ fullName: z.string().min(2), dateOfBirth: z.string().optional(), sex: z.enum(["M", "F", "OTHER", "UNKNOWN"]).optional(), phone: z.string().optional(), preferredLocale: z.enum(LOCALES).optional() }).strict(),
  identifiersChecked: z.array(z.string()).min(2), labId: z.string().optional(), testMap: z.record(z.string(), z.string()).optional(), confirmNotDuplicate: z.boolean().optional(),
  consentChannels: z.array(z.preprocess((v) => (typeof v === "string" ? fromWire(v) : v), z.enum(["PRINTED", "PATIENT_LINK_OTP", "KIORLY_CLINIC_IMPORT", "KIORLY_VAULT"]))).optional(), vaultConsentToken: z.string().min(8).max(512).optional(),
}).strict();
const Reflex = z.object({ testCode: z.string().min(1).max(64), reason: z.string().min(10).max(300), patientInformedOfCharge: z.boolean() }).strict();

/** Staff side of the electronic lab order intake (ADR-088). A patient self-booking never appears here. */
@ApiTags("electronic-orders")
@ApiBearerAuth()
@Controller()
export class ElectronicOrdersController {
  constructor(@Inject(ElectronicOrdersService) private readonly svc: ElectronicOrdersService) {}
  @Get("electronic-orders") @Perm("orders.read") list(@CurrentUser() u: AuthUser, @Query() q: { status?: string; patientRef?: string }) { return this.svc.list(u.orgId, q); }
  @Get("electronic-orders/:id") @Perm("orders.read") get(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.get(u.orgId, id); }
  @Post("electronic-orders/:id/accept") @Perm("orders.create") @ZBody(Accept) accept(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Accept>) { return this.svc.accept(u, id, b); }
  @Post("electronic-orders/:id/apply-amendment") @Perm("orders.edit") applyAmendment(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.applyAmendment(u, id); }
  @Get("orders/:orderId/reflex-authorisations") @Perm("orders.read") reflexList(@CurrentUser() u: AuthUser, @Param("orderId") id: string) { return this.svc.reflexList(u.orgId, id); }
  @Post("orders/:orderId/reflex-authorisations") @Perm("orders.edit") @ZBody(Reflex) reflex(@CurrentUser() u: AuthUser, @Param("orderId") id: string, @Body() b: z.infer<typeof Reflex>) { return this.svc.requestReflex(u, id, b); }
  @Post("reflex-authorisations/:id/approve") @Perm("results.medical_validate") approve(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.approveReflex(u, id); }
  @Post("reflex-authorisations/:id/reject") @Perm("results.medical_validate") reject(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.svc.rejectReflex(u, id); }
}
