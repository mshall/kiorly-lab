import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { D } from "../../common/db";
import { INACTIVE_RESULT_STATUSES } from "../../common/result-status";
import { PrismaService } from "../../prisma/prisma.service";
import { FORBIDDEN_WORDING, qcHints, resultHints, suggestMapping, type Hint } from "./ai-assist.logic";

/** Platform kill switch: off unless the deployment sets AI_ASSIST_ENABLED=true. Per-laboratory switch on top. Both default off (D-L08: no AI feature enabled until the founder decides). */
export const aiPlatformEnabled = () => process.env.AI_ASSIST_ENABLED === "true";

/** READ-ONLY by construction: this service imports no write path of any clinical module and only reads. It audits its own use (ids and counts, never terms or values). */
@Injectable()
export class AiAssistService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService) {}

  async status(orgId: string) { const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId }, select: { aiAssistEnabled: true } }); return { platformEnabled: aiPlatformEnabled(), laboratoryEnabled: t.aiAssistEnabled, active: aiPlatformEnabled() && t.aiAssistEnabled, helpers: ["test-mapping", "anomaly-hints"], never: ["release a result or report", "validate or sign", "diagnose or interpret", "change a reference interval, critical limit or QC rule", "write any clinical record"], labelling: "Every output is labelled AI_ASSIST and requires human review." }; }
  async setEnabled(u: AuthUser, enabled: boolean) {
    await this.prisma.tenant.update({ where: { id: u.orgId }, data: { aiAssistEnabled: enabled } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "ai_assist.setting", entityType: "Tenant", entityId: u.orgId, meta: { enabled } });
    return this.status(u.orgId);
  }
  private async gate(orgId: string) {
    const s = await this.status(orgId);
    if (!s.active) throw new ForbiddenException({ code: "AI_ASSIST_DISABLED", platformEnabled: s.platformEnabled, laboratoryEnabled: s.laboratoryEnabled });
  }

  async mapTerms(u: AuthUser, terms: string[]) {
    await this.gate(u.orgId);
    const cat = await this.prisma.testDefinition.findMany({ where: { orgId: u.orgId, active: true, archivedAt: null }, select: { code: true, nameEn: true, nameAr: true, loincCode: true } });
    const results = terms.map((t) => suggestMapping(t, cat));
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "ai_assist.test_mapping", entityType: "Tenant", entityId: u.orgId, meta: { terms: terms.length, matched: results.filter((r) => r.status === "SUGGESTIONS").length } });
    return { results, autonomous: false };
  }

  async anomalyHints(u: AuthUser, orderId: string) {
    await this.gate(u.orgId);
    const order = await this.prisma.labOrder.findFirst({ where: { id: orderId, orgId: u.orgId }, select: { id: true } });
    if (!order) throw new NotFoundException({ code: "ORDER_NOT_FOUND" });
    const rs = await this.prisma.result.findMany({ where: { orgId: u.orgId, orderItem: { orderId }, status: { notIn: INACTIVE_RESULT_STATUSES } } });
    const hints: Hint[] = rs.flatMap((r) => resultHints({ id: r.id, value: r.valueNumeric == null ? null : D(r.valueNumeric), refHigh: r.refHigh == null ? null : D(r.refHigh), deltaPercent: r.deltaPercent == null ? null : D(r.deltaPercent), deltaCheckFailed: r.deltaCheckFailed }));
    const pairs = [...new Set(rs.filter((r) => r.instrumentId).map((r) => `${r.instrumentId}|${r.analyteId}`))];
    for (const p of pairs) {
      const [instrumentId, analyteId] = p.split("|") as [string, string];
      const runs = await this.prisma.qcRun.findMany({ where: { instrumentId, material: { analyteId } }, include: { material: true }, orderBy: { runAt: "desc" }, take: 12 });
      if (runs.length >= 6) hints.push(...qcHints(runs.reverse().map((x) => D(x.value)), D(runs[0]!.material.targetMean), instrumentId));
    }
    if (hints.some((h) => FORBIDDEN_WORDING.test(h.explanation))) throw new Error("AI assist explanation failed the wording guard"); // a bug, never shown
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "ai_assist.anomaly_hints", entityType: "LabOrder", entityId: orderId, meta: { hints: hints.length } });
    return { orderId, hints, autonomous: false, note: "Hints describe patterns for a person to check. They are not results, not interpretations and change nothing." };
  }
}
