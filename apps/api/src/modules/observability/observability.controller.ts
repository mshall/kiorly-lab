import { Controller, Get, Header, Inject, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { SliService } from "./sli.service";
import { SloStateService } from "./slo-state.service";
import { LATENCY_TARGET, LATENCY_THRESHOLD_MS, RELEASE_TAT, ROUTE_CLASSES } from "./slo-definitions";
import { apiStats } from "./process-stats";
import { evaluate } from "./slo";

@ApiTags("observability")
@ApiBearerAuth()
@Controller("ops")
export class ObservabilityController {
  constructor(@Inject(SliService) private readonly sli: SliService, @Inject(SloStateService) private readonly sloState: SloStateService) {}
  @Get("sli/definitions") @Perm("analytics.read") definitions() { return { definitions: this.sli.definitions(), note: "Targets are proposals; none has been validated by a load or soak test." }; }
  @Get("slo") @Perm("analytics.read")
  async slo(@CurrentUser() u: AuthUser, @Query("windowHours") wh?: string) {
    const w = (min: number) => { const r = apiStats.summary(() => true, min); return { good: r.requests - r.serverErrors, total: r.requests }; };
    const slo = { name: "lab-api-availability", target: 0.999 };
    const releaseTat = await this.sloState.releaseTat(u.orgId, Math.min(168, Math.max(1, Number(wh) || RELEASE_TAT.defaultWindowHours)));
    return {
      // unchanged since the first E50 adoption
      slo, scope: "this process only, last hour (ADR-085); fleet availability needs the load balancer", alert: evaluate(slo, { m5: w(5), m30: w(30), h1: w(60) }), samples: { m5: w(5).total, m30: w(30).total, h1: w(60).total },
      // per route class: availability, latency P95 under 500 ms; plus the release-of-results turnaround from the database
      objectives: { latencyP95: { thresholdMs: LATENCY_THRESHOLD_MS, shareWithin: LATENCY_TARGET }, releaseTat: { withinMinutes: RELEASE_TAT.minutes, share: RELEASE_TAT.target } },
      routeClasses: ROUTE_CLASSES.map((c) => ({ id: c.id, title: c.title, availabilityTarget: c.availabilityTarget })),
      state: [...this.sloState.httpState(), releaseTat],
      honesty: "Every target is an engineering proposal and has not been validated by a load or soak test. HTTP indicators describe this process's last hour (latency is sampled: the first 500 requests per route per minute); release_tat is computed from the database for your organisation.",
    };
  }
  @Get("slo/metrics") @Perm("analytics.read") @Header("Content-Type", "text/plain; version=0.0.4")
  async sloMetrics(@CurrentUser() u: AuthUser, @Query("windowHours") wh?: string) {
    return this.sloState.toPrometheus([...this.sloState.httpState(), await this.sloState.releaseTat(u.orgId, Math.min(168, Math.max(1, Number(wh) || RELEASE_TAT.defaultWindowHours)))]);
  }
  @Get("sli") @Perm("analytics.read") get(@CurrentUser() u: AuthUser, @Query("windowHours") w?: string) { return this.sli.compute(u.orgId, Math.min(24 * 30, Math.max(1, Number(w) || 24))); }
  @Get("metrics") @Perm("analytics.read") @Header("Content-Type", "text/plain; version=0.0.4") async prom(@CurrentUser() u: AuthUser, @Query("windowHours") w?: string) { return this.sli.toPrometheus(await this.sli.compute(u.orgId, Math.min(24 * 30, Math.max(1, Number(w) || 24)))); }
}
