import { Inject, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { FeatureFlagsService } from "../feature-flags/feature-flags.service";
import { PrismaService } from "../prisma/prisma.service";
import { KIORLY_PAY_FLAG } from "../providers/kiorly-pay";
import { BILLING_CHARGE, EnvSelectedBillingCharge } from "./billing.port";
import { SubscriptionController } from "./subscription.controller";
import { DevSubscriptionController } from "./dev-subscription.controller";
import { SubscriptionService } from "./subscription.service";

/** SUB-01: idempotent pass every 6 hours (safe to run many times a day, concurrently). Off in tests and when JOBS_ENABLED=false. */
@Injectable()
export class SubscriptionScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(SubscriptionScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  constructor(@Inject(SubscriptionService) private readonly subs: SubscriptionService) {}
  onModuleInit() {
    if (process.env.JOBS_ENABLED === "false" || process.env.NODE_ENV === "test") return;
    this.timer = setInterval(() => void this.subs.runDaily().catch((e) => this.log.warn(String(e))), 6 * 60 * 60_000);
    this.timer.unref();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
}

@Module({
  controllers: [SubscriptionController, DevSubscriptionController],
  providers: [
    { // Kiorly Pay WS5: BILLING_MODE=real charges renewals through Kiorly Pay only while lab.kiorly_pay is on for the organisation
      provide: BILLING_CHARGE, inject: [FeatureFlagsService, PrismaService],
      useFactory: (flags: FeatureFlagsService, prisma: PrismaService) => new EnvSelectedBillingCharge(
        async (orgId) => { const t = await prisma.tenant.findUnique({ where: { id: orgId }, select: { marketCode: true } }); return !!t && flags.evaluate(KIORLY_PAY_FLAG, { orgId, market: t.marketCode }).enabled; },
      ),
    },
    SubscriptionService, SubscriptionScheduler,
  ],
  exports: [SubscriptionService],
})
export class SubscriptionModule {}
