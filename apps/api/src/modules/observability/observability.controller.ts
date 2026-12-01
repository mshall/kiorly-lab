import { Controller, Get, Header, Inject, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { SliService } from "./sli.service";
import { apiStats } from "./api-stats";
import { evaluate } from "./slo";

@ApiTags("observability")
@ApiBearerAuth()
@Controller("ops")
export class ObservabilityController {
  constructor(@Inject(SliService) private readonly sli: SliService) {}
  @Get("sli/definitions") @Perm("analytics.read") definitions() { return { definitions: this.sli.definitions(), note: "Targets are proposals; none has been validated by a load or soak test." }; }
  @Get("slo") @Perm("analytics.read") slo() {
    const w = (min: number) => { const r = apiStats.summary(() => true, min); return { good: r.requests - r.serverErrors, total: r.requests }; };
    const slo = { name: "lab-api-availability", target: 0.999 };
    return { slo, scope: "this process only, last hour (ADR-085); fleet availability needs the load balancer", alert: evaluate(slo, { m5: w(5), m30: w(30), h1: w(60) }), samples: { m5: w(5).total, m30: w(30).total, h1: w(60).total } };
  }
  @Get("sli") @Perm("analytics.read") get(@CurrentUser() u: AuthUser, @Query("windowHours") w?: string) { return this.sli.compute(u.orgId, Math.min(24 * 30, Math.max(1, Number(w) || 24))); }
  @Get("metrics") @Perm("analytics.read") @Header("Content-Type", "text/plain; version=0.0.4") async prom(@CurrentUser() u: AuthUser, @Query("windowHours") w?: string) { return this.sli.toPrometheus(await this.sli.compute(u.orgId, Math.min(24 * 30, Math.max(1, Number(w) || 24)))); }
}
