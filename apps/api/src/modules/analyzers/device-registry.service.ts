import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AnalyzerProtocol, DeviceValidationStatus } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";

const RANK: Record<DeviceValidationStatus, number> = { SIMULATED: 0, PROTOCOL_TESTED: 1, HARDWARE_VALIDATED: 2 };
/** Wording the UI and reports may use for each status. Never "certified" or "approved". */
export const VALIDATION_LABEL: Record<DeviceValidationStatus, string> = {
  SIMULATED: "Simulated only: not tested with this instrument",
  PROTOCOL_TESTED: "Protocol tested with recorded sample messages: no instrument was connected",
  HARDWARE_VALIDATED: "Validated on the physical instrument (see evidence reference)",
};

/** ADR-067 device compatibility registry. A model starts SIMULATED; raising the status needs evidence and a named person; the database refuses HARDWARE_VALIDATED without them. */
@Injectable()
export class DeviceRegistryService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  private view<T extends { validationStatus: DeviceValidationStatus }>(m: T) { return { ...m, statusLabel: VALIDATION_LABEL[m.validationStatus] }; }

  async list(orgId: string) { return (await this.prisma.deviceModel.findMany({ where: { orgId }, orderBy: [{ manufacturer: "asc" }, { model: "asc" }] })).map((m) => this.view(m)); }

  async create(u: AuthUser, b: { manufacturer: string; model: string; protocol: AnalyzerProtocol; notes?: string }) {
    try {
      const m = await this.prisma.deviceModel.create({ data: { orgId: u.orgId, manufacturer: b.manufacturer.trim(), model: b.model.trim(), protocol: b.protocol, notes: b.notes, createdBy: u.staffId } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "device_model.create", entityType: "DeviceModel", entityId: m.id, meta: { protocol: b.protocol } });
      return this.view(m);
    } catch (e) { if ((e as { code?: string }).code === "P2002") throw new ConflictException({ code: "DEVICE_MODEL_EXISTS" }); throw e; }
  }

  /** Raising needs an evidence reference (what was tested, where it is recorded); the validator is the signed-in person, never a typed name. Lowering is always allowed and needs a note. */
  async setStatus(u: AuthUser, id: string, b: { status: DeviceValidationStatus; evidenceRef?: string; note?: string }) {
    const m = await this.prisma.deviceModel.findFirst({ where: { id, orgId: u.orgId } });
    if (!m) throw new NotFoundException({ code: "DEVICE_MODEL_NOT_FOUND" });
    const up = RANK[b.status] > RANK[m.validationStatus];
    if (up && b.status !== "SIMULATED" && !b.evidenceRef?.trim()) throw new BadRequestException({ code: "EVIDENCE_REQUIRED", message: "name the test record that supports this status" });
    if (b.status === "HARDWARE_VALIDATED" && !["OWNER", "LAB_DIRECTOR"].includes(u.role)) throw new ForbiddenException({ code: "DIRECTOR_REQUIRED" });
    if (!up && b.status !== m.validationStatus && !b.note?.trim()) throw new BadRequestException({ code: "NOTE_REQUIRED", message: "say why the status is lowered" });
    const keep = b.status === "SIMULATED" ? { evidenceRef: null, validatedBy: null, validatedAt: null } : { evidenceRef: b.evidenceRef?.trim() ?? m.evidenceRef, validatedBy: u.staffId, validatedAt: new Date() };
    const upd = await this.prisma.deviceModel.update({ where: { id }, data: { validationStatus: b.status, ...keep } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "device_model.status", entityType: "DeviceModel", entityId: id, meta: { from: m.validationStatus, to: b.status, evidence: Boolean(b.evidenceRef) } });
    return this.view(upd);
  }

  async assign(u: AuthUser, instrumentId: string, deviceModelId: string | null) {
    const inst = await this.prisma.instrument.findFirst({ where: { id: instrumentId, orgId: u.orgId } });
    if (!inst) throw new NotFoundException({ code: "INSTRUMENT_NOT_FOUND" });
    if (deviceModelId && !(await this.prisma.deviceModel.findFirst({ where: { id: deviceModelId, orgId: u.orgId } }))) throw new NotFoundException({ code: "DEVICE_MODEL_NOT_FOUND" });
    await this.prisma.instrument.update({ where: { id: instrumentId }, data: { deviceModelId } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "instrument.device_model", entityType: "Instrument", entityId: instrumentId, meta: { deviceModelId } });
    return this.instrumentStatus(u.orgId, instrumentId);
  }

  /** Validation status shown next to an instrument. An instrument with no registry entry is reported as unregistered, never as validated. */
  async instrumentStatus(orgId: string, instrumentId: string) {
    const inst = await this.prisma.instrument.findFirst({ where: { id: instrumentId, orgId } });
    if (!inst) throw new NotFoundException({ code: "INSTRUMENT_NOT_FOUND" });
    const m = inst.deviceModelId ? await this.prisma.deviceModel.findUnique({ where: { id: inst.deviceModelId } }) : null;
    return { instrumentId, simulated: inst.simulated, deviceModelId: inst.deviceModelId, validationStatus: m?.validationStatus ?? (inst.simulated ? "SIMULATED" : "UNREGISTERED"), statusLabel: m ? VALIDATION_LABEL[m.validationStatus] : inst.simulated ? VALIDATION_LABEL.SIMULATED : "Not registered: no validation claimed" };
  }
}
