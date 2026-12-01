import { Controller, Get, Inject, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../auth/decorators";
import type { AuthUser } from "../auth/auth.types";
import { AuditService } from "./audit.service";
import { AuditIntegrityService } from "./audit-integrity.service";

/** E48 tamper evidence over the append-only audit log: verify (recompute and compare with every seal) and seal (checkpoint the hash chain). Organisation-scoped. */
@ApiTags("audit")
@ApiBearerAuth()
@Controller("audit-logs/integrity")
export class AuditIntegrityController {
  constructor(@Inject(AuditIntegrityService) private readonly svc: AuditIntegrityService, @Inject(AuditService) private readonly audit: AuditService) {}

  @Get() @Perm("audit.verify") verify(@CurrentUser() u: AuthUser) { return this.svc.verify(u.orgId); }

  @Post("seal") @Perm("audit.verify")
  async seal(@CurrentUser() u: AuthUser) {
    const r = await this.svc.seal(u.orgId, u.staffId);
    if (r.sealed) await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "audit.chain_sealed", entityType: "AuditChainSeal", entityId: String(r.seq), meta: { seq: r.seq, newRows: r.newRows, rowCount: r.rowCount } });
    return r;
  }
}
