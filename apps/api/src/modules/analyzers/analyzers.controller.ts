import { Body, Controller, Get, Headers, Inject, Param, Post, Put, Query, Req, type RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm, Public } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { PrismaService } from "../../prisma/prisma.service";
import { RequiresFlag } from "../../feature-flags/requires-flag.guard";
import { FeatureFlagsService } from "../../feature-flags/feature-flags.service";
import { assertFlagOn } from "../../feature-flags/flag-gate";
import { RequiresEntitlement } from "../../kernel-adapter/entitlement.guard";
import { KERNEL_ENTITLEMENTS, type EntitlementsPort } from "../../kernel-adapter/ports";
import { HttpException } from "@nestjs/common";
import { ZBody, z } from "../../common/zod";
import { AnalyzerIngestService } from "./analyzer-ingest.service";
import { AnalyzerSimulatorService } from "./analyzer-simulator.service";
import { DeviceRegistryService } from "./device-registry.service";
import { GatewayService } from "./gateway.service";
import { GatewayWorklistService } from "./gateway-worklist.service";
import { DeviceConfigService } from "./device-config.service";

const PROTOCOLS = ["ASTM_E1394", "HL7_V2", "FILE_CSV", "FILE_XML", "POCT1A"] as const;
export const DEVICE_GATEWAY_FLAG = "lab.device_gateway";

const Ingest = z.object({ instrumentId: z.string(), protocol: z.enum(["ASTM_E1394", "HL7_V2"]).optional(), payload: z.string().min(1).max(200_000) }).strict();
const GatewayIngest = z.object({ instrumentId: z.string(), protocol: z.enum(PROTOCOLS).optional(), payload: z.string().min(1).max(2_000_000), idempotencyKey: z.string().min(8).max(120).optional() }).strict();
const GatewayCreate = z.object({ labId: z.string(), name: z.string().min(2).max(80), validDays: z.number().int().min(1).max(365).optional() }).strict();
const Enrol = z.object({ code: z.string().min(8).max(200), agentVersion: z.string().max(40).optional() }).strict();
const EnrolCode = z.object({ minutes: z.number().int().min(5).max(10_080).optional() }).strict();
const Rotate = z.object({ graceMinutes: z.number().int().min(0).max(1440).optional() }).strict();
const DeviceModelBody = z.object({ manufacturer: z.string().min(2).max(80), model: z.string().min(1).max(80), protocol: z.enum(PROTOCOLS), notes: z.string().max(500).optional() }).strict();
const DeviceStatus = z.object({ status: z.enum(["SIMULATED", "PROTOCOL_TESTED", "HARDWARE_VALIDATED"]), evidenceRef: z.string().min(3).max(300).optional(), note: z.string().max(300).optional() }).strict();
const Assign = z.object({ specimenId: z.string(), analyteId: z.string().optional() }).strict();
const Mapping = z.object({ deviceCode: z.string().trim().min(1).max(40), analyteId: z.string(), expectedUnit: z.string().trim().max(40).nullable().optional(), measuringLow: z.number().finite().nullable().optional(), measuringHigh: z.number().finite().nullable().optional(), active: z.boolean().optional() }).strict();
const Connection = z.object({
  connection: z.object({
    transport: z.enum(["TCP_LISTEN", "TCP_CONNECT", "SERIAL", "FOLDER"]), host: z.string().max(253).optional(), port: z.number().int().min(1).max(65535).optional(),
    serialPath: z.string().max(200).optional(), baudRate: z.number().int().min(300).max(921_600).optional(), folder: z.string().max(400).optional(),
    framing: z.enum(["lowlevel", "raw"]).optional(), hostQuery: z.enum(["NONE", "QUERY", "PUSH_OML"]).optional(),
  }).strict().nullable(),
  credentialRef: z.string().max(220).nullable().optional(),
  protocol: z.enum(PROTOCOLS).optional(),
}).strict();
const Dismiss = z.object({ reason: z.string().min(5).max(300) }).strict();
const DeviceAssign = z.object({ deviceModelId: z.string().nullable() }).strict();
const Simulate = z.object({ instrumentId: z.string(), specimenId: z.string().optional(), qc: z.object({ materialId: z.string(), z: z.number().min(-8).max(8) }).optional(), mode: z.enum(["normal", "abnormal", "critical"]).optional() }).strict();

/**
 * Analyzer bridge endpoints. Gated by flag `lab.analyzer_interfaces` (OFF => manual entry with dual control) and the PRO plan.
 * Deliberately outside the safety-path directories: these only create ENTERED results; QC, validation and release stay in analysis-qc/release.
 */
@ApiTags("analyzers")
@Controller("analyzers")
export class AnalyzersController {
  constructor(
    @Inject(AnalyzerIngestService) private readonly ingest: AnalyzerIngestService,
    @Inject(AnalyzerSimulatorService) private readonly sim: AnalyzerSimulatorService,
    @Inject(GatewayService) private readonly gateways: GatewayService,
    @Inject(GatewayWorklistService) private readonly worklists: GatewayWorklistService,
    @Inject(DeviceRegistryService) private readonly devices: DeviceRegistryService,
    @Inject(DeviceConfigService) private readonly config: DeviceConfigService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService,
    @Inject(KERNEL_ENTITLEMENTS) private readonly ent: EntitlementsPort,
  ) {}

  /**
   * Lab Device Gateway runtime guard: the gateway credential, the organisation's flags (lab.analyzer_interfaces and the launch-locked lab.device_gateway, OFF by
   * default), the plan, then a valid fresh signature with a single-use nonce over the exact request (method, path without query, raw body).
   */
  private async gatewayGuard(gid: string | undefined, key: string | undefined, req: RawBodyRequest<Request>) {
    const gw = await this.gateways.authenticate(gid, key);
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: gw.orgId } });
    assertFlagOn(this.flags, "lab.analyzer_interfaces", { orgId: gw.orgId, market: tenant.marketCode });
    assertFlagOn(this.flags, DEVICE_GATEWAY_FLAG, { orgId: gw.orgId, market: tenant.marketCode });
    if (!(await this.ent.has(gw.orgId, "analyzer_interfaces"))) throw new HttpException({ code: "PLAN_REQUIRED", capability: "analyzer_interfaces" }, 402);
    await this.gateways.verifySignature(gw, { method: req.method, path: (req.originalUrl ?? req.url).split("?")[0]!, body: req.rawBody?.toString("utf8") ?? "", headers: req.headers });
    return gw;
  }

  /** Bridge endpoint: authenticated by instrument id + API key (not a staff login). */
  @Public()
  @Post("ingest")
  @ApiOperation({ summary: "Post an ASTM E1394 / HL7 v2 message from an instrument bridge" })
  @ZBody(Ingest)
  async post(@Body() b: z.infer<typeof Ingest>, @Headers("x-instrument-key") key?: string) {
    const inst = await this.ingest.authenticateInstrument(b.instrumentId, key);
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: inst.orgId } });
    assertFlagOn(this.flags, "lab.analyzer_interfaces", { orgId: inst.orgId, market: tenant.marketCode });
    if (!(await this.ent.has(inst.orgId, "analyzer_interfaces"))) throw new HttpException({ code: "PLAN_REQUIRED", capability: "analyzer_interfaces" }, 402);
    return this.ingest.ingest(inst.orgId, inst.id, b.payload, b.protocol);
  }

  /** ADR-081: the Lab Gateway agent posts with its own credential (`x-gateway-id`, `x-gateway-key`), never a staff login. The instrument must belong to the gateway's site. */
  @Public()
  @Post("gateway/ingest")
  @ApiOperation({ summary: "Post a raw analyzer message from a Lab Gateway (per-gateway credential, idempotency key)" })
  @ZBody(GatewayIngest)
  async gatewayIngest(@Body() b: z.infer<typeof GatewayIngest>, @Req() req: RawBodyRequest<Request>, @Headers("x-gateway-id") gid?: string, @Headers("x-gateway-key") key?: string) {
    const gw = await this.gatewayGuard(gid, key, req);
    const inst = await this.prisma.instrument.findFirst({ where: { id: b.instrumentId, orgId: gw.orgId } });
    if (!inst) throw new HttpException({ code: "INSTRUMENT_NOT_FOUND" }, 404);
    this.gateways.assertInstrumentOfLab(inst, gw);
    return { ...(await this.ingest.ingest(gw.orgId, inst.id, b.payload, b.protocol, { gatewayId: gw.id, idempotencyKey: b.idempotencyKey })), usedPreviousKey: gw.usedPreviousKey };
  }

  @Public()
  @Post("gateway/heartbeat")
  async heartbeat(@Req() req: RawBodyRequest<Request>, @Headers("x-gateway-id") gid?: string, @Headers("x-gateway-key") key?: string) {
    const gw = await this.gatewayGuard(gid, key, req);
    return { ok: true, gatewayId: gw.id, usedPreviousKey: gw.usedPreviousKey, serverTime: new Date().toISOString() };
  }

  /** One-time enrolment: the agent trades a short-lived code (issued by staff, shown once) for its credential. Not authenticated by a key because it has none yet; every failure is the same 401. */
  @Public()
  @Post("gateway/enrol")
  @ApiOperation({ summary: "Exchange a one-time enrolment code for the gateway credential" })
  @ZBody(Enrol)
  async enrol(@Body() b: z.infer<typeof Enrol>) {
    return this.gateways.redeemEnrolmentCode(b.code, async (orgId) => {
      const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId } });
      assertFlagOn(this.flags, "lab.analyzer_interfaces", { orgId, market: tenant.marketCode });
      assertFlagOn(this.flags, DEVICE_GATEWAY_FLAG, { orgId, market: tenant.marketCode });
    });
  }

  /** Pending orders for one instrument of the gateway's site, so a host query can be answered locally. Opaque patient reference only. */
  @Public()
  @Get("gateway/worklist")
  @ApiOperation({ summary: "Pending orders for an instrument (Lab Gateway)" })
  async gatewayWorklist(@Req() req: RawBodyRequest<Request>, @Query("instrumentId") instrumentId?: string, @Headers("x-gateway-id") gid?: string, @Headers("x-gateway-key") key?: string) {
    const gw = await this.gatewayGuard(gid, key, req);
    if (!instrumentId) throw new HttpException({ code: "INSTRUMENT_REQUIRED" }, 400);
    const inst = await this.prisma.instrument.findFirst({ where: { id: instrumentId, orgId: gw.orgId } });
    if (!inst) throw new HttpException({ code: "INSTRUMENT_NOT_FOUND" }, 404);
    this.gateways.assertInstrumentOfLab(inst, gw);
    return this.worklists.forInstrument(inst);
  }

  /** The analyzers registered for the gateway's site and how to reach them (no secrets: credentialRef is resolved on the lab PC). */
  @Public()
  @Get("gateway/devices")
  @ApiOperation({ summary: "Registered analyzers of the gateway's site (Lab Device Gateway)" })
  async gatewayDevices(@Req() req: RawBodyRequest<Request>, @Headers("x-gateway-id") gid?: string, @Headers("x-gateway-key") key?: string) {
    const gw = await this.gatewayGuard(gid, key, req);
    return this.config.devicesForGateway(gw);
  }

  // ---- Lab admin: device registration and per-device test-code mapping (configuration only; audited; allowed while the gateway flag is off)
  @ApiBearerAuth() @Get("instruments/:id/mappings") @Perm("qc.read") listMappings(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.config.mappings(u.orgId, id); }
  @ApiBearerAuth() @Put("instruments/:id/mappings") @Perm("instruments.manage") @ZBody(Mapping) upsertMapping(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Mapping>) { return this.config.upsertMapping(u, id, b); }
  @ApiBearerAuth() @Put("instruments/:id/connection") @Perm("instruments.manage") @ZBody(Connection) setConnection(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Connection>) { return this.config.setConnection(u, id, b); }

  @ApiBearerAuth() @Get("gateways/:id/enrolment-codes") @Perm("instruments.manage") listEnrolCodes(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.gateways.listEnrolmentCodes(u.orgId, id); }
  @ApiBearerAuth() @Post("gateways/:id/enrolment-codes") @Perm("instruments.manage") @ZBody(EnrolCode) createEnrolCode(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof EnrolCode>) { return this.gateways.createEnrolmentCode(u, id, b.minutes); }
  @ApiBearerAuth() @Post("gateways/:id/enrolment-codes/:codeId/revoke") @Perm("instruments.manage") revokeEnrolCode(@CurrentUser() u: AuthUser, @Param("id") id: string, @Param("codeId") codeId: string) { return this.gateways.revokeEnrolmentCode(u, id, codeId); }

  @ApiBearerAuth() @Get("gateways") @Perm("instruments.manage") listGateways(@CurrentUser() u: AuthUser) { return this.gateways.list(u.orgId); }
  @ApiBearerAuth() @Post("gateways") @Perm("instruments.manage") @ZBody(GatewayCreate) createGateway(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof GatewayCreate>) { return this.gateways.create(u, b); }
  @ApiBearerAuth() @Post("gateways/:id/rotate") @Perm("instruments.manage") @ZBody(Rotate) rotateGateway(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Rotate>) { return this.gateways.rotate(u, id, b.graceMinutes); }
  @ApiBearerAuth() @Post("gateways/:id/revoke") @Perm("instruments.manage") revokeGateway(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.gateways.revoke(u, id); }

  @ApiBearerAuth() @Get("device-models") @Perm("qc.read") listModels(@CurrentUser() u: AuthUser) { return this.devices.list(u.orgId); }
  @ApiBearerAuth() @Post("device-models") @Perm("instruments.manage") @ZBody(DeviceModelBody) createModel(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof DeviceModelBody>) { return this.devices.create(u, b); }
  @ApiBearerAuth() @Put("device-models/:id/status") @Perm("settings.manage") @ZBody(DeviceStatus) setModelStatus(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof DeviceStatus>) { return this.devices.setStatus(u, id, b); }
  @ApiBearerAuth() @Put("instruments/:id/device-model") @Perm("instruments.manage") @ZBody(DeviceAssign) assignModel(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof DeviceAssign>) { return this.devices.assign(u, id, b.deviceModelId); }
  @ApiBearerAuth() @Get("instruments/:id/validation") @Perm("qc.read") instrumentValidation(@CurrentUser() u: AuthUser, @Param("id") id: string) { return this.devices.instrumentStatus(u.orgId, id); }

  @ApiBearerAuth() @Get("unmatched") @Perm("analyzers.ingest") unmatched(@CurrentUser() u: AuthUser, @Query("status") status?: string) { return this.ingest.listUnmatched(u.orgId, status === "ASSIGNED" || status === "DISMISSED" ? status : "OPEN"); }
  @ApiBearerAuth() @Post("unmatched/:id/assign") @Perm("analyzers.ingest") @ZBody(Assign) assignUnmatched(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Assign>) { return this.ingest.assignUnmatched(u, id, b.specimenId, b.analyteId); }
  @ApiBearerAuth() @Post("unmatched/:id/dismiss") @Perm("analyzers.ingest") @ZBody(Dismiss) dismissUnmatched(@CurrentUser() u: AuthUser, @Param("id") id: string, @Body() b: z.infer<typeof Dismiss>) { return this.ingest.dismissUnmatched(u, id, b.reason); }

  @ApiBearerAuth()
  @Post("simulate")
  @Perm("analyzers.ingest")
  @RequiresFlag("lab.analyzer_interfaces")
  @RequiresEntitlement("analyzer_interfaces")
  @ApiOperation({ summary: "Simulated analyzer (ANALYZER_MODE=mock): runs a specimen or a QC level through the bridge" })
  @ZBody(Simulate)
  simulate(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof Simulate>) {
    if (b.qc) return this.sim.runQc(u.orgId, b.instrumentId, b.qc.materialId, b.qc.z);
    if (!b.specimenId) throw new HttpException({ code: "SPECIMEN_OR_QC_REQUIRED" }, 400);
    return this.sim.runSpecimen(u.orgId, b.instrumentId, b.specimenId, b.mode);
  }

  @ApiBearerAuth()
  @Get("messages")
  @Perm("qc.read")
  @RequiresFlag("lab.analyzer_interfaces")
  messages(@CurrentUser() u: AuthUser, @Query("instrumentId") instrumentId?: string) {
    return this.ingest.listMessages(u.orgId, instrumentId);
  }
}
