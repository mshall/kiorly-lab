import { fromWire } from "../common/contract-wire";
import { listingPause } from "./kiorly-listing-pause";
import { BadRequestException, ConflictException, Controller, UnprocessableEntityException, Get, Header, HttpCode, Inject, NotFoundException, Param, Post, Query, Req, StreamableFile } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { OrderSource } from "../generated/prisma/client";
import { Public } from "../auth/decorators";
import type { AuthedRequest } from "../auth/auth.types";
import { z } from "../common/zod";
import { OrdersService, type Actor } from "../modules/orders/orders.service";
import { ReportsService } from "../modules/release/reports.service";
import { PrismaService } from "../prisma/prisma.service";
import { acquisitionColumns, creditLinkOnce, parseAcquisitionBlock } from "../modules/growth/acquisition-fact";
import { ParticipationService } from "../modules/compliance/participation.service";
import { ElectronicOrdersService } from "../modules/electronic-orders/electronic-orders.service";
import { IntegrationAuthService } from "./integration-auth.service";
import { IntegrationCatalogueService } from "./integration-catalogue.service";
import { LOCALES } from "../common/locale";

/** Inbound order shape for Kiorly bookings, Kiorly Clinic lab-order handoff and Kiorly Nurse samples: `InboundLabOrder` of kiorly-lab.v1.openapi.json (kiorly-contracts 1.6.0, strict; the Nurse fields are the ratified optional additions). */
export const InboundOrder = z.object({
  sourceRef: z.string().min(1).max(120),
  labId: z.string().optional(),
  patient: z.object({ fullName: z.string().min(2), dateOfBirth: z.string().optional(), sex: z.enum(["M", "F", "OTHER", "UNKNOWN"]).optional(), phone: z.string().optional(), externalId: z.string().optional(), preferredLocale: z.enum(LOCALES).optional() }).strict(),
  testCodes: z.array(z.string()).optional(),
  packageCodes: z.array(z.string()).optional(),
  priority: z.enum(["ROUTINE", "URGENT", "STAT"]).optional(),
  referringDoctor: z.object({ name: z.string().optional(), ref: z.string().optional(), phone: z.string().optional() }).strict().optional(),
  collection: z.object({ type: z.enum(["IN_LAB", "HOME"]), address: z.string().optional(), districtId: z.string().optional(), windowStart: z.string().optional(), windowEnd: z.string().optional(), geo: z.object({ lat: z.number(), lng: z.number() }).optional(), contactPhone: z.string().optional() }).strict().optional(),
  consentChannels: z.array(z.preprocess((v) => (typeof v === "string" ? fromWire(v) : v), z.enum(["PRINTED", "PATIENT_LINK_OTP", "KIORLY_CLINIC_IMPORT", "KIORLY_NURSE_IMPORT", "KIORLY_VAULT"]))).optional(),
  /** KLORD05 (contracts 1.6.0): kinds of the two identifiers the nurse verified at collection (e.g. DATE_OF_BIRTH + PHONE). Required with `nurseCollection`. */
  identifiersChecked: z.array(z.string()).optional(),
  /** KLORD05 / KNLAB01 (ratified in contracts 1.6.0, schema `NurseCollection`): a sample the nurse already collected. Accepted only from a KIORLY_NURSE client. */
  nurseCollection: z.object({
    visitRef: z.string().min(1).max(120),
    collectorRef: z.string().min(1).max(120),
    collectorName: z.string().max(160).optional(),
    collectedAt: z.string().datetime(),
    handedOverAt: z.string().datetime().optional(),
    temperatureC: z.number().min(-40).max(60).optional(),
    consentToken: z.string().min(8).max(512),
    samples: z.array(z.object({ label: z.string().regex(/^[\x21-\x7e]{3,40}$/), specimenType: z.string().min(2).max(60), container: z.string().max(60).optional() }).strict()).min(1).max(20),
  }).strict().optional(),
  /** Contracts 1.18.0 (additive, KIORLY_BOOKING only): the vault's consent reference. Structured results (values) are sent only for an order that carries it. */
  vaultConsentToken: z.string().min(8).max(512).optional(),
  /** Contracts 1.18.0 (additive): the electronic lab order this request came from. The Lab verifies it before creating anything and fails closed. */
  electronicOrder: z.object({ labOrderId: z.string().min(1).max(120), version: z.number().int().min(1), digestSha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict().optional(),
  /** GRW-P4-B2 optional Kiorly acquisition block (contracts 1.12.0 `ProductAcquisitionBlock`); validated leniently by `parseAcquisitionBlock`: a malformed or foreign block is ignored, never a 400. */
  acquisition: z.record(z.string(), z.unknown()).optional(),
}).strict();

const Quote = z.object({ labId: z.string().optional(), testCodes: z.array(z.string().min(1)).min(1).max(30), collectionType: z.enum(["HOME", "WALK_IN"]).optional() }).strict();

@ApiTags("integration")
@Controller("integration/v1")
export class IntegrationController {
  constructor(
    @Inject(IntegrationAuthService) private readonly auth: IntegrationAuthService,
    @Inject(OrdersService) private readonly orders: OrdersService,
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(IntegrationCatalogueService) private readonly catalogue: IntegrationCatalogueService,
    @Inject(ParticipationService) private readonly participation: ParticipationService,
    @Inject(ElectronicOrdersService) private readonly electronic: ElectronicOrdersService,
  ) {}

  // ---- Kiorly marketplace read side (kiorly-contracts 1.4.0). The client key binds the tenant; KIORLY_BOOKING clients only.
  private async kiorlyClient(req: AuthedRequest) {
    const client = await this.auth.authenticate(req);
    if (client.source !== "KIORLY_BOOKING") throw new NotFoundException({ code: "NOT_AVAILABLE_FOR_CLIENT" });
    // D-L05: a lab that switched the marketplace off, or whose facility is suspended, expired or revoked, is not discoverable
    const gate = await this.participation.marketplaceGate(client.orgId);
    if (!gate.ok) throw new NotFoundException({ code: gate.code });
    return client;
  }

  @Public() @Get("labs")
  async labs(@Req() req: AuthedRequest) { return this.catalogue.labs((await this.kiorlyClient(req)).orgId); }

  @Public() @Get("tests")
  async tests(@Req() req: AuthedRequest, @Query() q: { q?: string; labId?: string }) { return this.catalogue.tests((await this.kiorlyClient(req)).orgId, q); }

  @Public() @Post("tests/quote") @HttpCode(200)
  async quote(@Req() req: AuthedRequest & { body: unknown }) {
    const client = await this.kiorlyClient(req);
    const p = Quote.safeParse(req.body);
    if (!p.success) throw new BadRequestException({ code: "VALIDATION_FAILED", issues: p.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    return this.catalogue.quote(client.orgId, p.data);
  }

  @Public() @Get("labs/:labId/slots")
  async slots(@Req() req: AuthedRequest, @Param("labId") labId: string, @Query() q: { collectionType?: string; from?: string; to?: string }) {
    const client = await this.kiorlyClient(req);
    if (!["HOME", "WALK_IN"].includes(q.collectionType ?? "") || !q.from || !q.to) throw new BadRequestException({ code: "VALIDATION_FAILED", message: "collectionType (HOME|WALK_IN), from and to are required" });
    return this.catalogue.slots(client.orgId, labId, { collectionType: q.collectionType as "HOME" | "WALK_IN", from: q.from, to: q.to });
  }

  @Public()
  @Post("orders")
  @HttpCode(200)
  @ApiOperation({ summary: "HMAC: create (idempotent on sourceRef) a lab order from Kiorly marketplace or Kiorly Clinic" })
  async create(@Req() req: AuthedRequest & { body: unknown }) {
    const client = await this.auth.authenticate(req);
    const parsed = InboundOrder.safeParse(req.body);
    if (!parsed.success) throw new BadRequestException({ code: "VALIDATION_FAILED", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    const b = parsed.data;
    if (client.source === "KIORLY_BOOKING") {
      const gate = await this.participation.marketplaceGate(client.orgId);
      if (!gate.ok) throw new ConflictException({ code: gate.code, message: gate.code === "MARKETPLACE_DISABLED" ? "this lab does not take marketplace bookings now" : "this lab's facility verification is suspended, expired or revoked" });
    }
    if (client.source === "KIORLY_BOOKING" && (await listingPause(this.prisma, client.orgId)).paused) throw new ConflictException({ code: "LISTING_PAUSED", message: "This lab paused its Kiorly listing and is not taking new bookings" });
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: client.orgId } });
    const actor: Actor = { orgId: client.orgId, staffId: `system:${client.source.toLowerCase()}`, labIds: [], marketCode: tenant.marketCode, system: true };
    const home = b.collection?.type === "HOME";
    // a KIORLY_NURSE client submits only nurse-collected orders (and vice versa): the sample provenance is part of the contract
    if (client.source === "KIORLY_NURSE" && !b.nurseCollection) throw new BadRequestException({ code: "NURSE_COLLECTION_REQUIRED" });
    if (client.source === "KIORLY_NURSE" && home) throw new BadRequestException({ code: "NURSE_ORDER_CANNOT_BE_HOME_COLLECTION" });
    // HOME bookings made on a slot the lab offered consume that slot's capacity atomically (SLOT_FULL => 409); other windows are stored as given.
    const slot = home && b.collection?.windowStart ? await this.prisma.collectionSlot.findFirst({ where: { orgId: client.orgId, startsAt: new Date(b.collection.windowStart), ...(b.labId ? { labId: b.labId } : {}) } }) : null;
    if (b.vaultConsentToken && client.source !== "KIORLY_BOOKING") throw new BadRequestException({ code: "VAULT_CONSENT_ONLY_FROM_KIORLY" });
    if (b.vaultConsentToken && !b.consentChannels?.includes("KIORLY_VAULT")) throw new BadRequestException({ code: "VAULT_CONSENT_NEEDS_VAULT_CHANNEL" });
    // contracts 1.18.0: an order that names an electronic order is verified first (digest, version, validity, cancel, supersede); a repeat of the same sourceRef is idempotent and skips it
    let eo: Awaited<ReturnType<ElectronicOrdersService["verifyForIntake"]>> | null = null;
    let testCodes = b.testCodes;
    if (b.electronicOrder) {
      if (client.source !== "KIORLY_CLINIC" && client.source !== "KIORLY_BOOKING") throw new BadRequestException({ code: "ELECTRONIC_ORDER_NOT_ALLOWED_FOR_CLIENT" });
      const existing = await this.prisma.labOrder.findFirst({ where: { orgId: client.orgId, source: client.source as OrderSource, sourceRef: b.sourceRef }, select: { id: true } });
      if (!existing) {
        eo = await this.electronic.verifyForIntake(client.orgId, b.electronicOrder);
        const ordered = await this.electronic.orderedTestCodes(client.orgId, eo);
        if (testCodes?.length && testCodes.some((c) => !ordered.includes(c.toUpperCase()))) throw new UnprocessableEntityException({ code: "TESTS_NOT_ORDERED", message: "only the tests of the electronic order may be created from it" });
        testCodes = testCodes?.length ? testCodes : ordered;
      }
    }
    const { order, created } = await this.orders.create(actor, {
      labId: b.labId, source: client.source as OrderSource, sourceRef: b.sourceRef, sourceClientId: client.id, patient: b.patient, testCodes, packageCodes: b.packageCodes, priority: b.priority,
      referringDoctorName: b.referringDoctor?.name, referringDoctorRef: b.referringDoctor?.ref, referringDoctorPhone: b.referringDoctor?.phone, consentChannels: b.consentChannels, vaultConsentToken: b.vaultConsentToken,
      collectionType: home ? "HOME" : "IN_LAB", identifiersChecked: b.identifiersChecked, nurseCollection: b.nurseCollection,
      homeCollection: home ? { address: b.collection?.address ?? "", districtId: b.collection?.districtId, contactPhone: b.collection?.contactPhone, geo: b.collection?.geo, ...(slot ? { slotId: slot.id } : { slotStart: b.collection?.windowStart, slotEnd: b.collection?.windowEnd }) } : undefined,
    });
    if (eo && created) await this.prisma.$transaction((tx) => this.electronic.linkAccepted(tx, client.orgId, eo.id, order.id, client.source));
    // GRW-P4-B2: only a Kiorly booking can carry the block; stored and counted once, in one transaction, and only when this call created the order
    const block = created && client.source === "KIORLY_BOOKING" ? parseAcquisitionBlock(b.acquisition, "LAB") : null;
    if (block) {
      await this.prisma.$transaction(async (tx) => {
        await tx.labOrder.updateMany({ where: { id: order.id, orgId: client.orgId, acquisitionOrigin: null }, data: await acquisitionColumns(tx, client.orgId, block) });
        await creditLinkOnce(tx, client.orgId, order.id, "orders");
      });
    }
    return { orderId: order.id, orderNumber: order.orderNumber, status: order.status, created };
  }

  @Public()
  @Get("orders/:sourceRef")
  async status(@Req() req: AuthedRequest, @Param("sourceRef") sourceRef: string) {
    const client = await this.auth.authenticate(req);
    const o = await this.prisma.labOrder.findFirst({ where: { orgId: client.orgId, source: client.source as OrderSource, sourceRef }, select: { id: true, orderNumber: true, status: true, collectionType: true } });
    if (!o) throw new NotFoundException({ code: "ORDER_NOT_FOUND" });
    return o;
  }

  @Public()
  @Post("orders/:sourceRef/cancel")
  @HttpCode(200)
  async cancel(@Req() req: AuthedRequest, @Param("sourceRef") sourceRef: string) {
    const client = await this.auth.authenticate(req);
    const o = await this.prisma.labOrder.findFirst({ where: { orgId: client.orgId, source: client.source as OrderSource, sourceRef } });
    if (!o) throw new NotFoundException({ code: "ORDER_NOT_FOUND" });
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: client.orgId } });
    const r = await this.orders.cancel({ orgId: client.orgId, staffId: `system:${client.source.toLowerCase()}`, labIds: [], marketCode: tenant.marketCode } as never, o.id, "external cancellation");
    return { orderId: r.id, status: r.status };
  }

  /**
   * KNLAB01: chain of custody for an order the caller placed, as the nurse sees it: event type, time, temperature and who (NURSE / LAB),
   * never staff names, never PHI. Available to Kiorly Nurse / Kiorly Clinic clients for their own orders.
   */
  @Public()
  @Get("orders/:sourceRef/custody")
  async custody(@Req() req: AuthedRequest, @Param("sourceRef") sourceRef: string) {
    const client = await this.auth.authenticate(req);
    if (client.source !== "KIORLY_NURSE" && client.source !== "KIORLY_CLINIC") throw new NotFoundException({ code: "NOT_AVAILABLE_FOR_CLIENT" });
    const o = await this.prisma.labOrder.findFirst({ where: { orgId: client.orgId, source: client.source as OrderSource, sourceRef }, include: { specimens: { orderBy: { createdAt: "asc" }, include: { custody: { orderBy: { occurredAt: "asc" } } } }, nurseCollection: true } });
    if (!o) throw new NotFoundException({ code: "ORDER_NOT_FOUND" });
    return {
      sourceRef, orderNumber: o.orderNumber, status: o.status, collectedAt: o.nurseCollection?.collectedAt ?? null, receivedAt: o.nurseCollection?.receivedAt ?? null,
      specimens: o.specimens.map((s) => ({
        label: s.barcode, accessionNumber: s.accessionNumber, status: s.status,
        custody: s.custody.map((c) => ({ type: c.type, occurredAt: c.occurredAt, by: c.actorId.startsWith("nurse:") ? "NURSE" : "LAB", temperatureC: c.temperatureC == null ? null : Number(c.temperatureC), location: c.location })),
      })),
    };
  }

  /** Vault / clinic import fetch: allowed only for a report released on that client's channel (consent recorded). */
  @Public()
  @Get("reports/:reportId/pdf")
  @Header("Content-Type", "application/pdf")
  async pdf(@Req() req: AuthedRequest, @Param("reportId") reportId: string) {
    const client = await this.auth.authenticate(req);
    const channel = client.source === "KIORLY_CLINIC" ? "KIORLY_CLINIC_IMPORT" : client.source === "KIORLY_NURSE" ? "KIORLY_NURSE_IMPORT" : "KIORLY_VAULT";
    return new StreamableFile(await this.reports.integrationPdf(client.orgId, reportId, channel, undefined, client.id));
  }
}
