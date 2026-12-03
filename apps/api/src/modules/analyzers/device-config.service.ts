import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { D } from "../../common/db";
import { PrismaService } from "../../prisma/prisma.service";

/** A device-side credential is only ever a REFERENCE the gateway resolves on the lab PC; the database CHECK enforces the same pattern. */
export const CREDENTIAL_REF = /^(env|file|keychain|vault):\/\/[A-Za-z0-9._/-]{1,200}$/;

export interface DeviceConnection {
  /** TCP_LISTEN: the analyzer connects to the gateway. TCP_CONNECT: the gateway connects to the analyzer. SERIAL: RS-232. FOLDER: result files. */
  transport: "TCP_LISTEN" | "TCP_CONNECT" | "SERIAL" | "FOLDER";
  host?: string; port?: number; serialPath?: string; baudRate?: number; folder?: string;
  /** ASTM only: E1381 low-level framing (ENQ/STX/ETX/EOT) or bare records. */
  framing?: "lowlevel" | "raw";
  /** The analyzer asks the gateway for its orders by specimen barcode (ASTM Q record, HL7 QBP^Q11), or the gateway pushes OML^O21. */
  hostQuery?: "NONE" | "QUERY" | "PUSH_OML";
}

export interface MappingInput { deviceCode: string; analyteId: string; expectedUnit?: string | null; measuringLow?: number | null; measuringHigh?: number | null; active?: boolean }

const view = (m: { id: string; deviceCode: string; analyteId: string; expectedUnit: string | null; measuringLow: unknown; measuringHigh: unknown; active: boolean; updatedAt: Date }) => ({
  id: m.id, deviceCode: m.deviceCode, analyteId: m.analyteId, expectedUnit: m.expectedUnit, measuringLow: m.measuringLow == null ? null : Number(String(m.measuringLow)), measuringHigh: m.measuringHigh == null ? null : Number(String(m.measuringHigh)), active: m.active, updatedAt: m.updatedAt,
});

/**
 * Lab Device Gateway configuration, done by a person in the Lab admin: how the gateway reaches each analyzer (no secrets, references only) and the per-device
 * test-code mapping with the unit and measuring range the device must respect. Every change is audited with its before and after.
 * Configuration is allowed while lab.device_gateway is OFF (preparing a pilot); only the gateway runtime endpoints are gated.
 */
@Injectable()
export class DeviceConfigService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  private async instrument(orgId: string, id: string) {
    const i = await this.prisma.instrument.findFirst({ where: { id, orgId } });
    if (!i) throw new NotFoundException({ code: "INSTRUMENT_NOT_FOUND" });
    return i;
  }

  async mappings(orgId: string, instrumentId: string) {
    await this.instrument(orgId, instrumentId);
    return (await this.prisma.instrumentTestMapping.findMany({ where: { orgId, instrumentId }, orderBy: { deviceCode: "asc" } })).map(view);
  }

  async upsertMapping(u: AuthUser, instrumentId: string, b: MappingInput) {
    await this.instrument(u.orgId, instrumentId);
    const analyte = await this.prisma.analyte.findFirst({ where: { id: b.analyteId, orgId: u.orgId }, select: { id: true, valueType: true } });
    if (!analyte) throw new NotFoundException({ code: "ANALYTE_NOT_FOUND" });
    if (b.measuringLow != null && b.measuringHigh != null && !(b.measuringLow < b.measuringHigh)) throw new BadRequestException({ code: "MEASURING_RANGE_INVALID" });
    if ((b.measuringLow != null || b.measuringHigh != null) && analyte.valueType !== "NUMERIC") throw new BadRequestException({ code: "MEASURING_RANGE_NUMERIC_ONLY" });
    const deviceCode = b.deviceCode.trim();
    const data = { analyteId: b.analyteId, expectedUnit: b.expectedUnit?.trim() || null, measuringLow: b.measuringLow == null ? null : D(b.measuringLow), measuringHigh: b.measuringHigh == null ? null : D(b.measuringHigh), active: b.active ?? true };
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.instrumentTestMapping.findUnique({ where: { instrumentId_deviceCode: { instrumentId, deviceCode } } });
      const row = before
        ? await tx.instrumentTestMapping.update({ where: { id: before.id }, data })
        : await tx.instrumentTestMapping.create({ data: { ...data, orgId: u.orgId, instrumentId, deviceCode, createdBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: before ? "device.mapping_updated" : "device.mapping_created", entityType: "InstrumentTestMapping", entityId: row.id, meta: { instrumentId, deviceCode, before: before ? view(before) : null, after: view(row) } }, tx);
      return view(row);
    });
  }

  async setConnection(u: AuthUser, instrumentId: string, b: { connection: DeviceConnection | null; credentialRef?: string | null; protocol?: "ASTM_E1394" | "HL7_V2" | "FILE_CSV" | "FILE_XML" | "POCT1A" }) {
    const inst = await this.instrument(u.orgId, instrumentId);
    if (b.credentialRef != null && !CREDENTIAL_REF.test(b.credentialRef)) throw new BadRequestException({ code: "CREDENTIAL_MUST_BE_REFERENCE", message: "store a reference such as env://LAB_ANALYZER_1_PASSWORD, never the secret itself" });
    const c = b.connection;
    if (c) {
      if ((c.transport === "TCP_LISTEN" || c.transport === "TCP_CONNECT") && !(c.port && c.port > 0 && c.port < 65536)) throw new BadRequestException({ code: "CONNECTION_PORT_REQUIRED" });
      if (c.transport === "TCP_CONNECT" && !c.host) throw new BadRequestException({ code: "CONNECTION_HOST_REQUIRED" });
      if (c.transport === "SERIAL" && !c.serialPath) throw new BadRequestException({ code: "CONNECTION_SERIAL_PATH_REQUIRED" });
      if (c.transport === "FOLDER" && !c.folder) throw new BadRequestException({ code: "CONNECTION_FOLDER_REQUIRED" });
      if (c.host && (c.host === "0.0.0.0" || c.host === "::")) throw new BadRequestException({ code: "CONNECTION_WILDCARD_BIND", message: "bind to the analyzer-network address, not every interface" });
    }
    const protocol = b.protocol ?? inst.protocol;
    if (c?.transport === "FOLDER" && protocol && !["FILE_CSV", "FILE_XML", "ASTM_E1394", "HL7_V2"].includes(protocol)) throw new BadRequestException({ code: "CONNECTION_PROTOCOL_MISMATCH" });
    const before = { connection: inst.connection, credentialRef: inst.credentialRef, protocol: inst.protocol };
    const upd = await this.prisma.instrument.update({ where: { id: inst.id }, data: { connection: (c ?? null) as never, credentialRef: b.credentialRef === undefined ? inst.credentialRef : b.credentialRef, ...(b.protocol ? { protocol: b.protocol } : {}) } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "device.connection_set", entityType: "Instrument", entityId: inst.id, meta: { before, after: { connection: upd.connection, credentialRef: upd.credentialRef, protocol: upd.protocol } } });
    return { id: upd.id, protocol: upd.protocol, connection: upd.connection, credentialRef: upd.credentialRef };
  }

  /** What a gateway needs to configure its adapters for its own site. References only: the gateway resolves credentialRef locally. */
  async devicesForGateway(gw: { orgId: string; labId: string }) {
    const rows = await this.prisma.instrument.findMany({ where: { orgId: gw.orgId, labId: gw.labId, active: true, kind: "ANALYZER" }, select: { id: true, name: true, protocol: true, connection: true, credentialRef: true, sections: true }, orderBy: { name: "asc" } });
    return { generatedAt: new Date().toISOString(), devices: rows };
  }
}
