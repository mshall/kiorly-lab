import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { SpecimenExceptionReason } from "../../generated/prisma/client";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { CustodyService } from "./custody.service";

const BARCODE = /^[\x21-\x7e]{3,40}$/;
const WITNESS_ROLES = ["OWNER", "LAB_DIRECTOR", "AUTHORIZED_SIGNATORY", "TECHNOLOGIST", "SUPERVISOR", "BRANCH_MANAGER"];
/** A specimen in one of these states can still be relabelled; disposed and rejected ones are history. */
const RELABEL_STATES = ["COLLECTED", "IN_TRANSIT", "RECEIVED", "PROCESSING", "STORED"] as const;

/**
 * ADR-084 (L-P0-7): the ONLY way to change a specimen's barcode or order after creation. It is an exception, so it needs an authorised person (`specimens.exception`),
 * a closed reason, a note and a DIFFERENT active staff member as witness (also a database CHECK). Appended to the specimen's chain of custody and to an append-only table.
 * Never crosses patients: a specimen that belongs to the wrong patient is rejected (MISLABELLED) and recollected, not moved.
 */
@Injectable()
export class SpecimenExceptionService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService, @Inject(CustodyService) private readonly custody: CustodyService) {}

  private async witness(u: AuthUser, witnessId: string) {
    if (witnessId === u.staffId) throw new ForbiddenException({ code: "WITNESS_MUST_BE_ANOTHER_PERSON" });
    const w = await this.prisma.staffUser.findFirst({ where: { id: witnessId, orgId: u.orgId, active: true, role: { in: WITNESS_ROLES as never } } });
    if (!w) throw new BadRequestException({ code: "WITNESS_INVALID", message: "the witness must be another active staff member who handles specimens" });
  }

  async relabel(u: AuthUser, id: string, b: { newBarcode: string; reason: SpecimenExceptionReason; note: string; witnessId: string }) {
    if (!BARCODE.test(b.newBarcode)) throw new BadRequestException({ code: "BARCODE_INVALID" });
    if (b.note.trim().length < 10) throw new BadRequestException({ code: "NOTE_REQUIRED", message: "a note of at least 10 characters" });
    await this.witness(u, b.witnessId);
    return this.prisma.$transaction(async (tx) => {
      const sp = await tx.specimen.findFirst({ where: { id, orgId: u.orgId } });
      if (!sp) throw new NotFoundException({ code: "SPECIMEN_NOT_FOUND" });
      if (u.labIds.length && !u.labIds.includes(sp.labId)) throw new BadRequestException({ code: "LAB_NOT_ALLOWED" });
      if (!(RELABEL_STATES as readonly string[]).includes(sp.status)) throw new ConflictException({ code: "SPECIMEN_NOT_RELABELLABLE", status: sp.status });
      if (sp.barcode === b.newBarcode) throw new ConflictException({ code: "BARCODE_UNCHANGED" });
      if (await tx.specimen.findFirst({ where: { labId: sp.labId, barcode: b.newBarcode }, select: { id: true } })) throw new ConflictException({ code: "BARCODE_IN_USE" });
      await tx.specimen.update({ where: { id }, data: { barcode: b.newBarcode, labelsPrinted: 0 } });
      const row = await tx.specimenException.create({ data: { orgId: u.orgId, specimenId: id, kind: "RELABEL", reason: b.reason, note: b.note.trim(), actorId: u.staffId, witnessId: b.witnessId, fromBarcode: sp.barcode, toBarcode: b.newBarcode } });
      await this.custody.append(tx, { orgId: u.orgId, specimenId: id, type: "RELABELED", actorId: u.staffId, note: `relabelled (${b.reason}); witness ${b.witnessId}; ${sp.barcode} -> ${b.newBarcode}` });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "specimen.relabel", entityType: "Specimen", entityId: id, meta: { reason: b.reason, witnessId: b.witnessId, exceptionId: row.id } }, tx);
      return { exception: row, specimen: await tx.specimen.findUniqueOrThrow({ where: { id } }) };
    });
  }

  /**
   * Moves a specimen to another order of the SAME patient and lab. Only a specimen that has no order items and no results (e.g. a pre-printed or deferred-accession tube);
   * a specimen already tied to tests is never moved, because invoices and results point at it.
   */
  async reassign(u: AuthUser, id: string, b: { toOrderId: string; reason: SpecimenExceptionReason; note: string; witnessId: string }) {
    if (b.note.trim().length < 10) throw new BadRequestException({ code: "NOTE_REQUIRED", message: "a note of at least 10 characters" });
    await this.witness(u, b.witnessId);
    return this.prisma.$transaction(async (tx) => {
      const sp = await tx.specimen.findFirst({ where: { id, orgId: u.orgId }, include: { order: true } });
      if (!sp) throw new NotFoundException({ code: "SPECIMEN_NOT_FOUND" });
      if (u.labIds.length && !u.labIds.includes(sp.labId)) throw new BadRequestException({ code: "LAB_NOT_ALLOWED" });
      if (!(["PENDING_COLLECTION", "COLLECTED", "IN_TRANSIT", "RECEIVED"] as string[]).includes(sp.status)) throw new ConflictException({ code: "SPECIMEN_NOT_REASSIGNABLE", status: sp.status });
      const target = await tx.labOrder.findFirst({ where: { id: b.toOrderId, orgId: u.orgId } });
      if (!target) throw new NotFoundException({ code: "ORDER_NOT_FOUND" });
      if (target.id === sp.orderId) throw new ConflictException({ code: "SAME_ORDER" });
      if (target.patientId !== sp.order.patientId) throw new ForbiddenException({ code: "DIFFERENT_PATIENT", message: "a specimen is never moved to another patient: reject it as mislabelled and recollect" });
      if (target.labId !== sp.labId || ["CANCELLED"].includes(target.status)) throw new ConflictException({ code: "TARGET_ORDER_NOT_ELIGIBLE" });
      if ((await tx.orderItem.count({ where: { specimenId: id } })) > 0) throw new ConflictException({ code: "SPECIMEN_HAS_ORDER_ITEMS", message: "tests are tied to this specimen" });
      if ((await tx.result.count({ where: { specimenId: id } })) > 0) throw new ConflictException({ code: "SPECIMEN_HAS_RESULTS" });
      await tx.specimen.update({ where: { id }, data: { orderId: target.id } });
      const row = await tx.specimenException.create({ data: { orgId: u.orgId, specimenId: id, kind: "REASSIGN_ORDER", reason: b.reason, note: b.note.trim(), actorId: u.staffId, witnessId: b.witnessId, fromOrderId: sp.orderId, toOrderId: target.id } });
      await this.custody.append(tx, { orgId: u.orgId, specimenId: id, type: "REASSIGNED", actorId: u.staffId, note: `moved to another order of the same patient (${b.reason}); witness ${b.witnessId}` });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "specimen.reassign", entityType: "Specimen", entityId: id, meta: { reason: b.reason, witnessId: b.witnessId, fromOrderId: sp.orderId, toOrderId: target.id, exceptionId: row.id } }, tx);
      return { exception: row, specimen: await tx.specimen.findUniqueOrThrow({ where: { id } }) };
    });
  }

  list(orgId: string, specimenId: string) { return this.prisma.specimenException.findMany({ where: { orgId, specimenId }, orderBy: { at: "asc" } }); }
  async byGlobalId(orgId: string, globalId: string) {
    const sp = await this.prisma.specimen.findFirst({ where: { orgId, globalId }, select: { id: true, globalId: true, accessionNumber: true, barcode: true, status: true, specimenType: true, labId: true, orderId: true } });
    if (!sp) throw new NotFoundException({ code: "SPECIMEN_NOT_FOUND" });
    return sp;
  }
}
