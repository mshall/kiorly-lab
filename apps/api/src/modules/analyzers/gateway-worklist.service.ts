import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { INACTIVE_RESULT_STATUSES } from "../../common/result-status";
import { PrismaService } from "../../prisma/prisma.service";

export interface WorklistItem { specimenBarcode: string; tests: string[]; patientRef: string; priority: "ROUTINE" | "URGENT" | "STAT" }
export const WORKLIST_LIMIT = 500;

/** Opaque, stable per patient and organisation, not reversible without the database. No name, MRN, date of birth or phone ever leaves the cloud in a worklist. */
export const opaquePatientRef = (orgId: string, patientId: string): string => `pt_${createHash("sha256").update(`worklist\0${orgId}\0${patientId}`).digest("hex").slice(0, 20)}`;
export const worklistPriority = (p: string | null | undefined): WorklistItem["priority"] => (p === "STAT" ? "STAT" : p === "URGENT" ? "URGENT" : "ROUTINE");

/**
 * Pending orders an analyzer may be asked about, for the gateway's site (the agent answers a host query from its encrypted local copy).
 * Only specimens already RECEIVED or PROCESSING at the gateway's lab, only in-house tests (not send-outs) that still have no current result, only sections the instrument serves.
 * Read-only: it creates nothing and changes nothing.
 */
@Injectable()
export class GatewayWorklistService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async forInstrument(inst: { id: string; orgId: string; labId: string; sections: string[] }): Promise<{ instrumentId: string; generatedAt: string; truncated: boolean; items: WorklistItem[] }> {
    const specimens = await this.prisma.specimen.findMany({
      where: { orgId: inst.orgId, labId: inst.labId, status: { in: ["RECEIVED", "PROCESSING"] }, order: { status: { notIn: ["CANCELLED", "DRAFT"] } } },
      orderBy: { createdAt: "asc" },
      take: WORKLIST_LIMIT + 1,
      select: { id: true, barcode: true, order: { select: { patientId: true, priority: true } } },
    });
    const truncated = specimens.length > WORKLIST_LIMIT;
    const page = specimens.slice(0, WORKLIST_LIMIT);
    const items = await this.prisma.orderItem.findMany({
      where: {
        specimenId: { in: page.map((s) => s.id) }, status: { in: ["PENDING", "IN_PROGRESS"] },
        test: { sendOut: false, active: true, ...(inst.sections.length ? { section: { in: inst.sections as never[] } } : {}) },
        NOT: { results: { some: { status: { notIn: INACTIVE_RESULT_STATUSES } } } },
      },
      select: { specimenId: true, test: { select: { code: true, analytes: { orderBy: { position: "asc" }, select: { analyte: { select: { id: true, code: true, analyzerCodes: true } } } } } } },
    });
    // Lab Device Gateway: an instrument with per-device mappings is sent ITS codes (the code it will report back); others keep the analyte-wide code
    const maps = await this.prisma.instrumentTestMapping.findMany({ where: { orgId: inst.orgId, instrumentId: inst.id, active: true }, select: { deviceCode: true, analyteId: true } });
    const bySpecimen = new Map<string, Set<string>>();
    for (const it of items) {
      const set = bySpecimen.get(it.specimenId!) ?? new Set<string>();
      const codes = maps.length
        ? it.test.analytes.map((a) => maps.find((m) => m.analyteId === a.analyte.id)?.deviceCode).filter((c): c is string => !!c)
        : it.test.analytes.map((a) => a.analyte.analyzerCodes[0] ?? a.analyte.code);
      if (maps.length && !codes.length) continue; // this instrument runs none of the test's analytes
      for (const c of codes.length ? codes : [it.test.code]) set.add(c);
      bySpecimen.set(it.specimenId!, set);
    }
    const out: WorklistItem[] = [];
    for (const s of page) {
      const tests = bySpecimen.get(s.id);
      if (!tests?.size) continue;
      out.push({ specimenBarcode: s.barcode, tests: [...tests], patientRef: opaquePatientRef(inst.orgId, s.order.patientId), priority: worklistPriority(s.order.priority) });
    }
    return { instrumentId: inst.id, generatedAt: new Date().toISOString(), truncated, items: out };
  }
}
