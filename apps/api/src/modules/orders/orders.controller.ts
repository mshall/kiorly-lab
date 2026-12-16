import { Body, Controller, Get, Headers, Inject, Param, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { RequiresFlag } from "../../feature-flags/requires-flag.guard";
import { RequiresEntitlement } from "../../kernel-adapter/entitlement.guard";
import { ZBody, z } from "../../common/zod";
import { HomeCollectionService } from "./home-collection.service";
import { OrdersService } from "./orders.service";
import { PatientIdentityService } from "./patient-identity";
import { PatientsService } from "./patients.service";
import { PassportScanService } from "./passport-scan.service";
import { REGISTRATION_MODES } from "./registration";
import { LOCALES } from "../../common/locale";

const Channels = z.array(z.enum(["PRINTED", "PATIENT_LINK_OTP", "KIORLY_CLINIC_IMPORT", "KIORLY_NURSE_IMPORT", "KIOREX_VAULT", "REFERRER_PORTAL"]));
const PatientBody = z.object({
  fullName: z.string().trim().min(2).max(160), dateOfBirth: z.string().optional(), sex: z.enum(["M", "F", "OTHER", "UNKNOWN"]).optional(), phone: z.string().min(6).max(24).optional(),
  nationalId: z.string().min(5).max(32).optional(), externalId: z.string().optional(), preferredLocale: z.enum(LOCALES).optional(),
  email: z.string().email().optional(), address: z.string().max(300).optional(), city: z.string().max(80).optional(), nationality: z.string().max(60).optional(),
  bloodGroup: z.enum(["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]).optional(), notes: z.string().max(1000).optional(), conditions: z.array(z.string().max(40)).max(10).optional(),
  registration: z.object({
    mode: z.enum(REGISTRATION_MODES), approxAgeYears: z.number().int().min(0).max(120).optional(),
    representative: z.object({ name: z.string().max(160).optional(), relationship: z.string().max(40).optional() }).strict().optional(),
    travelDocument: z.object({ type: z.string().max(20).optional(), number: z.string().max(40).optional(), issuingCountry: z.string().max(3).optional() }).strict().optional(),
  }).strict().optional(),
}).strict();
const IdentityMatchBody = z.object({
  name: z.string().min(1).max(160).optional(), phone: z.string().max(24).optional(), nationalId: z.string().max(32).optional(), dateOfBirth: z.string().optional(),
  sex: z.enum(["M", "F", "OTHER", "UNKNOWN"]).optional(), mrn: z.string().max(40).optional(), externalId: z.string().max(80).optional(), nationality: z.string().max(60).optional(),
  workflow: z.enum(["standard", "emergency"]).optional(),
}).strict();
const PassportRedeemBody = z.object({ token: z.string().min(10).max(4096), requestedFields: z.array(z.string()).max(8).optional() }).strict();
const PassportConfirmBody = z.object({
  action: z.enum(["LINK", "CREATE"]), kiorexPatientRef: z.string().regex(/^kxpr_[A-Za-z0-9_-]{8,64}$/), patientId: z.string().optional(), draft: PatientBody.optional(),
}).strict();
const HomeBody = z.object({ slotId: z.string().optional(), address: z.string().min(5), districtId: z.string().min(2).max(80).optional(), contactPhone: z.string().optional(), geo: z.object({ lat: z.number(), lng: z.number() }).optional() }).strict();
const Geo = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), districtId: z.string().optional() }).strict();
const Depart = z.object({ geostamp: Geo.optional() }).strict();
const Arrive = z.object({ geostamp: Geo }).strict();
export const OrderBody = z.object({
  labId: z.string().optional(), patientId: z.string().optional(), patient: PatientBody.optional(),
  testCodes: z.array(z.string()).optional(), packageCodes: z.array(z.string()).optional(),
  source: z.enum(["WALK_IN", "REFERRING_DOCTOR"]).optional(), referringDoctorName: z.string().optional(), referringDoctorRef: z.string().optional(), referringDoctorPhone: z.string().optional(), referrerId: z.string().optional(), clinicalInfo: z.string().max(1000).optional(), icdCodes: z.array(z.string().regex(/^[A-Z]\d{2}(\.\d{1,4})?$/)).max(10).optional(), fastingConfirmed: z.boolean().optional(),
  priority: z.enum(["ROUTINE", "URGENT", "STAT"]).optional(), collectionType: z.enum(["IN_LAB", "HOME"]).optional(), b2bAccountId: z.string().optional(),
  identifiersChecked: z.array(z.string()).optional(), consentChannels: Channels.optional(), vaultConsentToken: z.string().min(8).max(512).optional(), homeCollection: HomeBody.optional(), accession: z.enum(["AUTO", "DEFER"]).optional(),
}).strict();
const Identity = z.object({ identifiersChecked: z.array(z.string()).min(2) }).strict();
const Consent = z.object({ channels: Channels, vaultConsentToken: z.string().min(8).max(512).optional() }).strict();
const Cancel = z.object({ reason: z.string().max(300).optional() }).strict();
const Assign = z.object({ phlebotomistId: z.string(), routeSequence: z.number().int().min(1).optional() }).strict();
const Route = z.object({ date: z.string(), phlebotomistId: z.string(), start: z.object({ lat: z.number(), lng: z.number() }).optional() }).strict();
const Confirm = z.object({ scannedBarcodes: z.array(z.string()).min(1), identifiersChecked: z.array(z.string()).optional(), labelPhotoKey: z.string().optional(), temperatureC: z.number().optional() }).strict();
const Fail = z.object({ reason: z.string().min(2).max(300) }).strict();
const Photo = z.object({ imageBase64: z.string().min(10), contentType: z.enum(["image/jpeg", "image/png"]) }).strict();

@ApiTags("orders")
@ApiBearerAuth()
@Controller()
export class OrdersController {
  constructor(
    @Inject(OrdersService) private readonly orders: OrdersService,
    @Inject(PatientsService) private readonly patients: PatientsService,
    @Inject(PatientIdentityService) private readonly identity: PatientIdentityService,
    @Inject(HomeCollectionService) private readonly home: HomeCollectionService,
    @Inject(PassportScanService) private readonly passport: PassportScanService,
  ) {}

  @Get("patients") @Perm("patients.read") listPatients(@CurrentUser() u: AuthUser, @Query() q: { search?: string; limit?: string; offset?: string }) { return this.patients.list(u, q); }
  @Post("patients") @Perm("patients.write") @RequiresFlag("lab.module") @ZBody(PatientBody) createPatient(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof PatientBody>) { return this.patients.create(u, b); }
  /** Possible existing patients for a registration form: org scoped, indexed, ranked by @kiorly/patient-identity, identifiers masked. */
  @Post("patients/identity/match") @Perm("patients.read") @RequiresFlag("lab.module") @ZBody(IdentityMatchBody) matchPatients(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof IdentityMatchBody>) { return this.identity.match(u, b); }
  // Kiorly Digital Health Passport scan (provider side): redeem a scanned code, poll the patient's approval, then (staff decision) link or create. Mode mock|real (KIORLY_PASSPORT_MODE).
  @Post("patients/identity/passport/redeem") @Perm("patients.write") @RequiresFlag("lab.module") @ZBody(PassportRedeemBody) passportRedeem(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof PassportRedeemBody>) { return this.passport.redeem(u, b.token, b.requestedFields); }
  @Get("patients/identity/passport/approvals/:id") @Perm("patients.write") @RequiresFlag("lab.module") passportApproval(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.passport.approval(u, id); }
  @Post("patients/identity/passport/confirm") @Perm("patients.write") @RequiresFlag("lab.module") @ZBody(PassportConfirmBody) passportConfirm(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof PassportConfirmBody>) { return this.passport.confirm(u, b); }
  @Get("patients/:id") @Perm("patients.read") getPatient(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.patients.get(u, id); }

  @Get("orders") @Perm("orders.read") @ApiOperation({ summary: "Orders worklist" }) list(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) { return this.orders.list(u, q); }
  @Post("orders") @Perm("orders.create") @RequiresFlag("lab.module") @ApiOperation({ summary: "KLORD02 create an order (walk-in / referring doctor; home collection needs lab.home_collection)" })
  @ZBody(OrderBody) async create(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof OrderBody>) { const { order } = await this.orders.create(u, b); return this.orders.get(u.orgId, order.id, u); }
  @Get("orders/:id") @Perm("orders.read") get(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.orders.get(u.orgId, id, u); }
  @Post("orders/:id/verify-identity") @Perm("orders.create") @ZBody(Identity) verify(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Identity>) { return this.orders.verifyIdentity(u, id, b.identifiersChecked); }
  @Put("orders/:id/consent") @Perm("orders.create") @ZBody(Consent) consent(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Consent>) { return this.orders.setConsent(u, id, b.channels, b.vaultConsentToken); }
  @Post("orders/:id/cancel") @Perm("orders.cancel") @ZBody(Cancel) cancel(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Cancel>) { return this.orders.cancel(u, id, b.reason); }

  // ---- home collection (flag lab.home_collection + PRO plan)
  @Get("home-collection/slots") @Perm("orders.read") @RequiresFlag("lab.home_collection") @RequiresEntitlement("home_collection") slots(@CurrentUser() u: AuthUser, @Query() q: { date: string; labId?: string }) { return this.home.slots(u, q.date, q.labId); }
  @Get("home-collections") @Perm("collection.manage") @RequiresFlag("lab.home_collection") @RequiresEntitlement("home_collection") listHome(@CurrentUser() u: AuthUser, @Query() q: { date?: string; status?: string; phlebotomistId?: string; late?: string }) { return this.home.list(u, q); }
  @Get("home-collections/my-route") @Perm("collection.perform") @RequiresFlag("lab.home_collection") @RequiresEntitlement("home_collection") myRoute(@CurrentUser() u: AuthUser, @Query() q: { date: string }) { return this.home.myRoute(u, q.date); }
  @Post("home-collections/route/optimise") @Perm("collection.manage") @RequiresFlag("lab.home_collection") @RequiresEntitlement("home_collection") @ZBody(Route) route(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Route>) { return this.home.optimiseRoute(u, b.date, b.phlebotomistId, b.start); }
  @Post("home-collections/:id/assign") @Perm("collection.manage") @RequiresFlag("lab.home_collection") @RequiresEntitlement("home_collection") @ZBody(Assign) assign(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Assign>) { return this.home.assign(u, id, b.phlebotomistId, b.routeSequence); }
  @Post("home-collections/:id/start") @Perm("collection.perform") @RequiresFlag("lab.home_collection") @RequiresEntitlement("home_collection") @ZBody(Depart) start(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Depart>) { return this.home.start(u, id, b.geostamp); }
  @Post("home-collections/:id/arrive") @Perm("collection.perform") @RequiresFlag("lab.home_collection") @RequiresEntitlement("home_collection") @ZBody(Arrive) arrive(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Arrive>) { return this.home.arrive(u, id, b.geostamp); }
  @Post("home-collections/:id/fail") @Perm("collection.perform") @RequiresFlag("lab.home_collection") @RequiresEntitlement("home_collection") @ZBody(Fail) fail(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Fail>) { return this.home.fail(u, id, b.reason); }
  @Post("home-collections/:id/label-photo") @Perm("collection.perform") @RequiresFlag("lab.home_collection") @RequiresEntitlement("home_collection") @ZBody(Photo) photo(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Photo>) { return this.home.uploadLabelPhoto(u, id, b.imageBase64, b.contentType); }
  @Post("home-collections/:id/confirm") @Perm("collection.perform") @RequiresFlag("lab.home_collection") @RequiresEntitlement("home_collection") @ZBody(Confirm)
  confirm(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Confirm>, @Headers("idempotency-key") key?: string) { return this.home.confirm(u, id, b, key); }
}
