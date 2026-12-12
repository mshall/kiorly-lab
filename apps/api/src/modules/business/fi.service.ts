import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { accountingCutover } from "./cutover";
import { checkCutover, type FiThresholds, parseThresholds } from "./fi-settings";
import { randomUUID } from "node:crypto";
import { fiActionCenter, fiActionStore, fiCommandCenter, fiDetectors, type providers } from "@kiorly/engines";
import type { AuthUser } from "../../auth/auth.types";
import { hasPermission } from "../../auth/rbac";
import { localDay, marketTimeZone } from "../../common/business-time";
import { appConfig } from "../../config/app-config";
import { FeatureFlagsService } from "../../feature-flags/feature-flags.service";
import { PrismaService } from "../../prisma/prisma.service";
import { type FiOrg, labFiAdapter } from "./fi.adapter";
import { FinanceService } from "./finance.service";
import { assertSources } from "./fi.evidence";
import { alreadyCounted, briefingPeriod, briefingPreview, monthsBefore, projectMonths, simulateFromRecords, unitsOf } from "./fi.planning";

export const FI_FLAG = "lab.financial_intelligence";
const FI_PERMISSIONS: fiActionCenter.Permission[] = ["fi.view", "fi.action.investigate", "fi.action.approve", "fi.action.assign", "fi.action.execute", "fi.action.verify"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The engine's TenantSql over Prisma, with the tenant set for row level security and the casts Prisma's text binding needs. */
const tenantSql = (prisma: PrismaService): providers.TenantSql => (orgId, fn) => prisma.$transaction(async (tx) => {
  await tx.$executeRawUnsafe("select set_config('app.org_id', $1, true)", orgId);
  return fn(async (text, params = []) => {
    let sql = text;
    if (sql.startsWith("insert into fi_action_event")) sql = sql.replace("$6,$7,$8,$9)", "$6::timestamptz,$7,$8,$9::jsonb)");
    else if (sql.startsWith("insert into fi_action(")) sql = sql.replace("$8,$9)", "$8,$9::jsonb)");
    else sql = sql.replace("body=$8", "body=$8::jsonb");
    if (/^\s*(select|with)\b/i.test(sql)) { const rows = (await tx.$queryRawUnsafe(sql, ...params)) as any[]; return { rows, rowCount: rows.length }; }
    return { rows: [], rowCount: await tx.$executeRawUnsafe(sql, ...params) };
  });
});

@Injectable()
export class FiService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(FiService.name);
  private timer: NodeJS.Timeout | null = null;
  private readonly store: fiActionStore.PgActionStore;
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(FinanceService) private readonly finance: FinanceService, @Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService) {
    this.store = new fiActionStore.PgActionStore(tenantSql(prisma));
  }

  onModuleInit() {
    if (!appConfig.timersEnabled()) return;
    this.timer = setInterval(() => void this.runDaily().catch((e) => this.log.warn(`financial intelligence daily run failed: ${(e as Error).message}`)), 24 * 3_600_000);
    this.timer.unref();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  /** The viewer and actor come from the authenticated session only. */
  private actor(u: AuthUser): fiActionCenter.Actor {
    return { id: u.staffId, orgRef: u.orgId, permissions: FI_PERMISSIONS.filter((p) => hasPermission(u.role, p)), ...(u.labIds.length ? { branchRefs: u.labIds } : {}) };
  }
  private mine(u: AuthUser, item: fiActionCenter.ActionItem) { return !u.labIds.length || (item.branchRef !== null && u.labIds.includes(item.branchRef)); }

  private orgOf(tenant: { currency: string; marketCode: string }): FiOrg {
    const timeZone = marketTimeZone(tenant.marketCode);
    if (!timeZone) throw new BadRequestException({ code: "TIMEZONE_UNKNOWN" });
    if (!/^[A-Z]{3}$/.test(tenant.currency)) throw new BadRequestException({ code: "CURRENCY_UNKNOWN" });
    return { currency: tenant.currency, timeZone };
  }
  private async scope(u: AuthUser, q: { from?: string; to?: string; branch?: string; currency?: string }, now = new Date()): Promise<{ scope: { orgRef: string; currency: string; from: string; to: string; branchRef?: string }; org: FiOrg }> {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.orgId } });
    const org = this.orgOf(tenant);
    // there is no exchange rate source, so amounts are only ever reported in the currency they were recorded in
    if (q.currency && q.currency !== org.currency) throw new BadRequestException({ code: "CURRENCY_UNSUPPORTED" });
    const to = q.to || localDay(now, org.timeZone), from = q.from || `${to.slice(0, 8)}01`;
    if (!DAY.test(from) || !DAY.test(to) || from > to || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) throw new BadRequestException({ code: "PERIOD_INVALID" });
    // a person limited to branches always looks at one of them
    const branchRef = q.branch || (u.labIds.length ? u.labIds[0] : undefined);
    if (branchRef && ((u.labIds.length && !u.labIds.includes(branchRef)) || !(await this.prisma.lab.findFirst({ where: { id: branchRef, orgId: u.orgId } })))) throw new ForbiddenException({ code: "LAB_NOT_ALLOWED" });
    return { scope: { orgRef: u.orgId, currency: org.currency, from, to, ...(branchRef ? { branchRef } : {}) }, org };
  }
  private adapter(u: AuthUser, org: FiOrg, branchRef?: string) {
    return labFiAdapter(this.prisma, this.finance, u, async () => (await this.store.list(u.orgId)).filter((a) => this.mine(u, a) && (!branchRef || a.branchRef === branchRef)), org);
  }

  private async thresholds(orgId: string) {
    return ((await this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId }, select: { fiThresholds: true } })).fiThresholds ?? {}) as FiThresholds;
  }

  async settings(u: AuthUser) {
    return { thresholds: await this.thresholds(u.orgId), cutover: await accountingCutover(this.prisma, u.orgId) };
  }

  /** Both are reversible; every change is audited. */
  async saveSettings(u: AuthUser, body: { thresholds?: unknown; cutover?: unknown }) {
    try {
      if (body.thresholds !== undefined) await this.prisma.tenant.update({ where: { id: u.orgId }, data: { fiThresholds: parseThresholds(body.thresholds) as object } });
      if (body.cutover !== undefined) {
        const next = checkCutover(await accountingCutover(this.prisma, u.orgId), body.cutover, new Date().toISOString().slice(0, 10));
        if (next) await this.prisma.$executeRaw`insert into accounting_cutover(org_id, starts_on, set_by) values (${u.orgId}, ${next}::date, ${u.staffId}) on conflict (org_id) do update set starts_on = excluded.starts_on, set_by = excluded.set_by, set_at = now()`;
        else await this.prisma.$executeRaw`delete from accounting_cutover where org_id = ${u.orgId}`;
      }
    } catch (e) {
      if (e instanceof RangeError) throw new BadRequestException({ code: "SETTING_INVALID", reason: e.message });
      throw e;
    }
    const saved = await this.settings(u);
    await this.prisma.auditLog.create({ data: { orgId: u.orgId, actorId: u.staffId, action: "finance.settings", entityType: "Tenant", entityId: u.orgId, meta: saved as object } });
    return saved;
  }

  async commandCenter(u: AuthUser, q: { from?: string; to?: string; branch?: string; locale?: string; currency?: string }) {
    const { scope, org } = await this.scope(u, q);
    return fiCommandCenter.buildCommandCenter(this.adapter(u, org, scope.branchRef), this.actor(u), scope, q.locale === "ar" ? "ar" : "en", await this.thresholds(u.orgId));
  }

  /** The briefing as it would read, for the person asking. Nothing is sent from here. */
  async briefing(u: AuthUser, q: { cadence?: string; branch?: string; locale?: string }, now = new Date()) {
    const cadence = q.cadence === "weekly" ? "weekly" : "daily";
    const { org } = await this.scope(u, { branch: q.branch }, now);
    return briefingPreview(await this.commandCenter(u, { ...briefingPeriod(cadence, localDay(now, org.timeZone)), branch: q.branch, locale: q.locale }), cadence);
  }

  /** An estimate over the period's records. It changes nothing. */
  async simulate(u: AuthUser, q: { from?: string; to?: string; branch?: string }, body: { change?: unknown; assumptions?: unknown; variationBps?: unknown; periods?: number }) {
    const { scope, org } = await this.scope(u, q);
    const adapter = this.adapter(u, org, scope.branchRef);
    const records = await adapter.facts(scope);
    try {
      const result = simulateFromRecords(records, scope, body);
      if (body.periods === undefined) return result;
      const history = [];
      for (const m of monthsBefore(scope.to)) history.push({ month: m.month, units: unitsOf(await adapter.facts({ ...scope, from: m.from, to: m.to }), scope.currency) });
      return { ...result, projection: projectMonths(history, result, body.change, body.periods as number) };
    } catch (e) {
      if (e instanceof RangeError) throw new BadRequestException({ code: "SCENARIO_INVALID", message: e.message });
      throw e;
    }
  }

  /** Runs the rules and files one action per finding (idempotent), then records escalations. */
  async refresh(u: AuthUser, q: { from?: string; to?: string; branch?: string }, now = new Date()) {
    const { scope, org } = await this.scope(u, q, now);
    const found = fiDetectors.runDetectors({ orgRef: scope.orgRef, currency: scope.currency, asOf: scope.to }, await this.adapter(u, org).detectorInput(scope), await this.thresholds(u.orgId));
    let created = 0;
    for (const f of found.findings) if ((await this.store.detect(u.orgId, f, { id: randomUUID(), now: now.toISOString() })).created) created++;
    const escalated = await this.store.escalateOverdue(u.orgId, now.toISOString());
    return { findings: found.findings.length, created, escalated, notChecked: found.notChecked };
  }

  async runDaily(now = new Date()) {
    for (const t of await this.prisma.tenant.findMany({ select: { id: true, marketCode: true } })) {
      if (!this.flags.evaluate(FI_FLAG, { orgId: t.id, market: t.marketCode }).enabled) continue;
      const timeZone = marketTimeZone(t.marketCode);
      if (!timeZone) { this.log.warn(`financial intelligence daily run skipped for ${t.id}: no time zone for ${t.marketCode}`); continue; }
      const to = localDay(now, timeZone), from = localDay(new Date(now.getTime() - 30 * 86_400_000), timeZone);
      await this.refresh({ orgId: t.id, labIds: [], staffId: "system:fi", role: "OWNER" } as unknown as AuthUser, { from, to }, now);
    }
  }

  async list(u: AuthUser) { return { items: (await this.store.list(u.orgId)).filter((a) => this.mine(u, a)) }; }
  private async item(u: AuthUser, id: string) {
    const item = await this.store.get(u.orgId, id);
    if (!item || !this.mine(u, item)) throw new NotFoundException({ code: "NOT_FOUND" });
    return item;
  }
  async events(u: AuthUser, id: string) { await this.item(u, id); return { events: await this.store.events(u.orgId, id) }; }

  async command(u: AuthUser, id: string, body: { command: fiActionCenter.Command; expectedVersion: number }) {
    await this.item(u, id);
    if (body.command.type === "complete") await assertSources(this.prisma, u.orgId, body.command.evidence);
    if (body.command.type === "measure") await assertSources(this.prisma, u.orgId, body.command.measurement.sources);
    if (body.command.type === "assign" && !(await this.prisma.staffUser.findFirst({ where: { id: body.command.assigneeId, orgId: u.orgId, active: true } }))) throw new BadRequestException({ code: "ASSIGNEE_UNKNOWN" });
    const run = () => this.store.run(u.orgId, id, body.command, this.actor(u), new Date().toISOString(), body.expectedVersion);
    try {
      if (body.command.type !== "verify") return await run();
      // one recorded result counts once: verifications of an organisation are serialised (the second is told to retry, never queued), then the sources are checked
      return await this.prisma.$transaction(async (tx) => {
        const [lock] = await tx.$queryRaw<Array<{ ok: boolean }>>`select pg_try_advisory_xact_lock(hashtext(${`fi-verify:${u.orgId}`})) as ok`;
        if (!lock?.ok) throw new ConflictException({ code: "VERIFY_BUSY" });
        if (alreadyCounted(await this.item(u, id), await this.store.list(u.orgId))) throw new ConflictException({ code: "DOUBLE_COUNT" });
        return run();
      }, { timeout: 20_000 });
    } catch (e) {
      if (!(e instanceof fiActionCenter.ActionError)) throw e;
      const payload = { code: e.code };
      if (e.code === "NOT_FOUND") throw new NotFoundException(payload);
      if (["FORBIDDEN", "WRONG_ORGANISATION", "WRONG_BRANCH", "MAKER_CANNOT_CHECK", "NOT_ASSIGNEE", "EXECUTOR_CANNOT_VERIFY"].includes(e.code)) throw new ForbiddenException(payload);
      if (["VERSION_CONFLICT", "ILLEGAL_TRANSITION"].includes(e.code)) throw new ConflictException(payload);
      throw new BadRequestException(payload);
    }
  }
}
