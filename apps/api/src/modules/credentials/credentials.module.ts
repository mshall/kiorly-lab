import { Global, Inject, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { CredentialsController } from "./credentials.controller";
import { CredentialsService } from "./credentials.service";

/** Credential reminders: an idempotent pass every 6 hours (each reminder is raised once). Off in tests and when JOBS_ENABLED=false. */
@Injectable()
export class CredentialReminderScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(CredentialReminderScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  constructor(@Inject(CredentialsService) private readonly svc: CredentialsService) {}
  onModuleInit() {
    if (process.env.JOBS_ENABLED === "false" || process.env.NODE_ENV === "test") return;
    this.timer = setInterval(() => void this.svc.runDaily().catch((e) => this.log.warn(String(e))), 6 * 60 * 60_000);
    this.timer.unref();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
}

/** OB-27 / OB-28: staff credential register, the capability gate regulated acts call, reminders and credential events. Global so release and results can ask the gate. */
@Global()
@Module({ controllers: [CredentialsController], providers: [CredentialsService, CredentialReminderScheduler], exports: [CredentialsService] })
export class CredentialsModule {}
