import { BadRequestException, Inject, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit, Logger } from "@nestjs/common";
import { automationPolicy, workflowRuntime } from "@kiorex/engines";
import { PrismaService } from "../../prisma/prisma.service";
import { FeatureFlagsService } from "../../feature-flags/feature-flags.service";
import { ProcurementService } from "../central-procurement/procurement.service";
import type { AuthUser } from "../../auth/auth.types";
import { DbExecutionStore, type ExecutionDb } from "./execution-store";
import { ACTIONS, REORDER_WORKFLOW } from "./actions";

export const WORKFLOW_FLAG = "lab.reagent_reorder_drafts";
const sys = (orgId: string): AuthUser => ({ staffId: "workflow-runtime", orgId, role: "OWNER", displayName: "Workflow runtime", labIds: [], marketCode: "EG", edition: "PRO", signatoryLicenceNo: null });

/** The shared V5.1 workflow runtime inside the lab, database-persisted, behind the launch-locked flag lab.reagent_reorder_drafts (OFF). Tenant = organisation. */
@Injectable()
export class WorkflowAutomationService implements OnModuleInit, OnModuleDestroy {
  private store: DbExecutionStore; private rt!: workflowRuntime.WorkflowRuntime; private ready: Promise<void> | null = null; private chain: Promise<unknown> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null; private readonly log = new Logger("workflow-automation");
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService, @Inject(ProcurementService) private readonly procurement: ProcurementService) {
    this.store = new DbExecutionStore(prisma as unknown as ExecutionDb);
  }
  onModuleInit() { if (process.env.JOBS_ENABLED === "false") return; this.timer = setInterval(() => void this.tick().catch((e) => this.log.warn(`tick failed: ${(e as Error).message}`)), 60_000); this.timer.unref(); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  private on(orgId: string) { return this.flags.evaluate(WORKFLOW_FLAG, { orgId, market: "EG" }).enabled; }

  private init(): Promise<void> {
    return (this.ready ??= (async () => {
      const reg = new automationPolicy.DomainActionRegistry(); ACTIONS.forEach((a) => reg.register(a));
      const handlers = new Map<string, workflowRuntime.ActionHandler>([
        ["lab.reagent.request_draft", {
          execute: async (c) => {
            const note = `workflow:${c.idempotencyKey}`;
            const prior = await this.prisma.procurementRequest.findFirst({ where: { orgId: c.tenant, note } }); if (prior) return { effectRef: prior.id };
            const p = c.params as { labId: string; itemId: string; qty: number };
            const r = await this.procurement.create(sys(c.tenant), { labId: p.labId, note, lines: [{ itemId: p.itemId, qty: Number(p.qty) }] });
            return { effectRef: (r as unknown as { id: string }).id };
          },
          reconcile: async (c) => ((await this.prisma.procurementRequest.findFirst({ where: { orgId: c.tenant, note: `workflow:${c.idempotencyKey}` } })) ? "APPLIED" : "NOT_APPLIED"),
          compensate: async (c) => { await this.procurement.cancel(sys(c.tenant), c.effectRef); },
        }],
        ["lab.reagent.request_cancel", { execute: async (c) => { await this.procurement.cancel(sys(c.tenant), String(c.params.requestId)); return { effectRef: String(c.params.requestId) }; } }],
      ]);
      this.rt = new workflowRuntime.WorkflowRuntime({
        actions: reg, handlers, store: this.store, authorize: ({ tenant, action }) => this.on(tenant) && ACTIONS.some((a) => a.id === action.id),
        audit: (e) => this.store.audit(e), now: () => new Date().toISOString(), stepTimeoutMs: 8000,
      });
      this.rt.register(REORDER_WORKFLOW as unknown as workflowRuntime.WorkflowDefinition);
    })());
  }
  private exclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = async () => { await this.init(); await this.store.refresh(); try { return await fn(); } finally { await this.store.flush(); } };
    const p = this.chain.then(run, run); this.chain = p.catch(() => undefined); return p;
  }

  status(u: AuthUser) { return { enabled: this.on(u.orgId), flag: WORKFLOW_FLAG, actions: ACTIONS.map((a) => ({ id: a.id, risk: a.risk, maxAuthority: a.maxAuthority, requiresApproval: a.requiresApproval })), taxBoundary: "PROHIBITED_BY_FOUNDER_POLICY", valueResults: "NOT_MEASURED" }; }
  executions(u: AuthUser) { return this.exclusive(() => this.rt.all(u.orgId).map((e) => ({ id: e.id, workflowId: e.workflowId, status: e.status, dryRun: e.dryRun, startedBy: e.startedBy, startedAt: e.startedAt, failure: e.failure, approval: e.approval, effects: e.effects, wouldHave: e.wouldHave }))); }
  center(u: AuthUser) { return this.exclusive(async () => { const { automationStudio } = await import("@kiorex/engines"); return automationStudio.orgCenter(u.orgId, this.rt.all(u.orgId)); }); }

  start(u: AuthUser, b: { eventId: string; labId: string; itemId: string; qty: number; dryRun?: boolean }) {
    return this.exclusive(async () => {
      const dup = await this.prisma.workflowExecution.findFirst({ where: { tenantId: u.orgId, workflowId: REORDER_WORKFLOW.id, triggerKey: b.eventId } });
      if (dup) return { ok: false as const, code: "DUPLICATE_TRIGGER", detail: b.eventId };
      const s = this.rt.start(REORDER_WORKFLOW.id, { eventId: b.eventId, tenant: u.orgId, actorId: u.staffId, input: { labId: b.labId, itemId: b.itemId, qty: b.qty }, dryRun: !!b.dryRun });
      if (!s.ok) return s;
      this.store.setTriggerKey(s.exec.id, b.eventId);
      const e = await this.rt.advance(s.exec.id, u.orgId); return { ok: true as const, id: e.id, status: e.status };
    });
  }
  approve(u: AuthUser, id: string) {
    return this.exclusive(async () => {
      const e = this.rt.get(id, u.orgId); if (!e?.approval) throw new NotFoundException("NOT_WAITING_FOR_APPROVAL");
      const r = this.rt.approve(id, u.orgId, { id: u.staffId, tenant: u.orgId, permissions: ["automation.approve"], active: true }, e.approval.paramsHash);
      if (!r.ok) return r; const after = await this.rt.advance(id, u.orgId); return { ok: true as const, status: after.status };
    });
  }
  cancel(u: AuthUser, id: string) { return this.exclusive(async () => { if (!this.rt.get(id, u.orgId)) throw new BadRequestException("UNKNOWN_EXECUTION"); const e = await this.rt.cancel(id, u.orgId, u.staffId); return { ok: true as const, status: e.status }; }); }
  async tick() { return this.exclusive(async () => { const w = this.rt.tick(); const r = await this.rt.recover(); return { woken: w.length, recovered: r.length }; }); }
}
