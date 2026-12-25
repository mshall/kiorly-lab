-- D-FIN-PERIOD-CLOSE-1 U7 (Pharmacy): accounting period engine tables. Additive only.
CREATE TABLE "AccountingPolicy" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "ledgerId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "materialityMinorByCurrency" JSONB,
    "exceptableChecks" JSONB,
    "reopenMaxHours" INTEGER,
    "requireSecondApproverKinds" JSONB,
    "autoSoftClose" BOOLEAN NOT NULL DEFAULT false,
    "schedule" JSONB,
    "countryPolicyRef" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AccountingPolicy_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AccountingPolicy_orgId_ledgerId_version_key" ON "AccountingPolicy"("orgId","ledgerId","version");
CREATE TABLE "FiscalCalendar" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "ledgerId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "timezone" TEXT NOT NULL,
    "yearStartMonth" INTEGER NOT NULL,
    "yearStartDay" INTEGER NOT NULL,
    "pattern" TEXT NOT NULL,
    "quarterGrouping" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FiscalCalendar_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FiscalCalendar_orgId_ledgerId_version_key" ON "FiscalCalendar"("orgId","ledgerId","version");
CREATE TABLE "AccountingPeriod" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "ledgerId" TEXT NOT NULL,
    "branchId" TEXT,
    "kind" TEXT NOT NULL,
    "calendarVersion" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "localStart" TIMESTAMP(3) NOT NULL,
    "localEnd" TIMESTAMP(3) NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "parentPeriodId" TEXT,
    "state" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "reopenCount" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AccountingPeriod_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AccountingPeriod_ledgerId_branchId_kind_localStart_key" ON "AccountingPeriod"("ledgerId","branchId","kind","localStart");
CREATE INDEX "AccountingPeriod_orgId_ledgerId_state_idx" ON "AccountingPeriod"("orgId","ledgerId","state");
CREATE TABLE "PeriodTransition" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "fromState" TEXT,
    "toState" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "reason" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "readinessRunId" TEXT,
    "approvalId" TEXT,
    "requestId" TEXT,
    "hashPrev" TEXT,
    "hash" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PeriodTransition_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PeriodTransition_orgId_idempotencyKey_key" ON "PeriodTransition"("orgId","idempotencyKey");
CREATE TABLE "PeriodCloseRun" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "checksJson" JSONB NOT NULL,
    "totalsByCurrencyJson" JSONB,
    "inputFingerprint" TEXT NOT NULL,
    "preparedBy" TEXT NOT NULL,
    "preparedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PeriodCloseRun_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "PeriodException" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "closeRunId" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "amountsJson" JSONB,
    "justification" TEXT NOT NULL,
    "acceptedBy" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PeriodException_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "PeriodReopenRequest" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "reasonCode" TEXT NOT NULL,
    "reasonText" TEXT,
    "scopeJson" JSONB,
    "windowStart" TIMESTAMP(3),
    "windowEnd" TIMESTAMP(3),
    "status" TEXT NOT NULL,
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "stepUpEvidence" TEXT,
    "reconcileRunId" TEXT,
    "reclosedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PeriodReopenRequest_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "PeriodAdjustmentLink" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "adjustmentId" TEXT NOT NULL,
    "originalRefType" TEXT NOT NULL,
    "originalRefId" TEXT NOT NULL,
    "originalPeriodId" TEXT,
    "postedPeriodId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PeriodAdjustmentLink_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "PeriodClosedFigures" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "closeVersion" INTEGER NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "figuresJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PeriodClosedFigures_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "CountryAccountingPolicy" (
    "id" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "parameter" TEXT NOT NULL,
    "value" TEXT,
    "status" TEXT NOT NULL DEFAULT 'UNVALIDATED',
    "validatedBy" TEXT,
    "evidenceRef" TEXT,
    "validFrom" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CountryAccountingPolicy_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CountryAccountingPolicy_countryCode_parameter_key" ON "CountryAccountingPolicy"("countryCode","parameter");
create function period_transition_append_only_pharmacy() returns trigger language plpgsql as $$ begin raise exception 'period rows are append-only'; end $$;
create trigger "PeriodTransition_no_change" before update or delete on "PeriodTransition" for each row execute function period_transition_append_only_pharmacy();
create trigger "PeriodCloseRun_no_change" before update or delete on "PeriodCloseRun" for each row execute function period_transition_append_only_pharmacy();
create trigger "PeriodClosedFigures_no_change" before update or delete on "PeriodClosedFigures" for each row execute function period_transition_append_only_pharmacy();
alter table "AccountingPolicy" enable row level security;
create policy tenant_isolation on "AccountingPolicy" using ("orgId" = current_setting('app.org_id', true)) with check ("orgId" = current_setting('app.org_id', true));
alter table "FiscalCalendar" enable row level security;
create policy tenant_isolation on "FiscalCalendar" using ("orgId" = current_setting('app.org_id', true)) with check ("orgId" = current_setting('app.org_id', true));
alter table "AccountingPeriod" enable row level security;
create policy tenant_isolation on "AccountingPeriod" using ("orgId" = current_setting('app.org_id', true)) with check ("orgId" = current_setting('app.org_id', true));
alter table "PeriodTransition" enable row level security;
create policy tenant_isolation on "PeriodTransition" using ("orgId" = current_setting('app.org_id', true)) with check ("orgId" = current_setting('app.org_id', true));
alter table "PeriodCloseRun" enable row level security;
create policy tenant_isolation on "PeriodCloseRun" using ("orgId" = current_setting('app.org_id', true)) with check ("orgId" = current_setting('app.org_id', true));
alter table "PeriodException" enable row level security;
create policy tenant_isolation on "PeriodException" using ("orgId" = current_setting('app.org_id', true)) with check ("orgId" = current_setting('app.org_id', true));
alter table "PeriodReopenRequest" enable row level security;
create policy tenant_isolation on "PeriodReopenRequest" using ("orgId" = current_setting('app.org_id', true)) with check ("orgId" = current_setting('app.org_id', true));
alter table "PeriodAdjustmentLink" enable row level security;
create policy tenant_isolation on "PeriodAdjustmentLink" using ("orgId" = current_setting('app.org_id', true)) with check ("orgId" = current_setting('app.org_id', true));
alter table "PeriodClosedFigures" enable row level security;
create policy tenant_isolation on "PeriodClosedFigures" using ("orgId" = current_setting('app.org_id', true)) with check ("orgId" = current_setting('app.org_id', true));
