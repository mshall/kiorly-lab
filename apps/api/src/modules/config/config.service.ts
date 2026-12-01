import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { configStore } from "@kiorex/engines";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../../audit/audit.service";
import type { AuthUser } from "../../auth/auth.types";
import { CONFIG_KEYS } from "./config-keys";

/** Prisma adapter for the engine's `ConfigStore` port. Storage only: key registry rules, locks and resolution are @kiorex/engines configStore.ConfigRunner. */
class PrismaConfigStore implements configStore.ConfigStore {
  constructor(private readonly prisma: PrismaService) {}
  entries(orgId: string, key?: string) { return this.prisma.configEntry.findMany({ where: { orgId, ...(key ? { key } : {}) }, select: { key: true, level: true, scope: true, value: true, lock: true } }); }
  async upsert(e: configStore.StoredEntry & { actorId: string }) {
    const r = await this.prisma.configEntry.upsert({ where: { orgId_key_level_scope: { orgId: e.orgId, key: e.key, level: e.level, scope: e.scope } }, create: { orgId: e.orgId, key: e.key, level: e.level, scope: e.scope, value: e.value as never, lock: e.lock, updatedBy: e.actorId }, update: { value: e.value as never, lock: e.lock, updatedBy: e.actorId } });
    return { id: r.id, lock: r.lock };
  }
  async remove(orgId: string, key: string, level: "org" | "branch", scope: string) { return (await this.prisma.configEntry.deleteMany({ where: { orgId, key, level, scope } })).count; }
  async scopeExists(orgId: string, level: "org" | "branch", scope: string) { return level === "org" ? scope === orgId : !!(await this.prisma.lab.findFirst({ where: { id: scope, orgId }, select: { id: true } })); }
}

@Injectable()
export class ConfigService {
  private readonly runner: configStore.ConfigRunner;
  constructor(@Inject(PrismaService) prisma: PrismaService, @Inject(AuditService) audit: AuditService) {
    this.runner = new configStore.ConfigRunner(new PrismaConfigStore(prisma), CONFIG_KEYS, (r) => audit.record({ orgId: r.orgId, actorId: r.actorId, action: r.action, entityType: r.entityType, entityId: r.entityId, meta: r.meta }));
  }
  keys() { return this.runner.keys(); }
  private async map<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (e) {
      if (!(e instanceof configStore.ConfigError)) throw e;
      const body = { code: e.kind, message: e.message };
      if (e.kind === "UNKNOWN_KEY" || e.kind === "SCOPE_NOT_FOUND") throw new NotFoundException(body);
      if (e.kind === "LOCKED") throw new ConflictException(body);
      throw new BadRequestException(body);
    }
  }
  resolve(orgId: string, key: string, labId?: string) { return this.map(() => this.runner.resolve(orgId, key, { branchId: labId })); }
  set(u: AuthUser, input: { key: string; level: "org" | "branch"; labId?: string; value: unknown; lock?: boolean }) { return this.map(() => this.runner.set({ orgId: u.orgId, userId: u.staffId }, { key: input.key, level: input.level, branchId: input.labId, value: input.value, lock: input.lock })); }
  unset(u: AuthUser, key: string, level: "org" | "branch", labId?: string) { return this.map(() => this.runner.unset({ orgId: u.orgId, userId: u.staffId }, key, level, labId)); }
}
