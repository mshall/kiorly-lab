-- E22: versioned, maker-checker approved clinical safety rules (critical-value limits and delta-check limits). Additive: one new table.
CREATE TABLE "SafetyRuleVersion" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "analyteId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'DRAFT',
    "payload" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "approverId" TEXT,
    "approverRole" TEXT,
    "approvedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "baseline" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SafetyRuleVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SafetyRuleVersion_orgId_kind_analyteId_version_key" ON "SafetyRuleVersion"("orgId", "kind", "analyteId", "version");
CREATE INDEX "SafetyRuleVersion_orgId_state_idx" ON "SafetyRuleVersion"("orgId", "state");
-- a given rule has at most one APPROVED version at a time
CREATE UNIQUE INDEX "SafetyRuleVersion_one_approved" ON "SafetyRuleVersion"("orgId", "kind", "analyteId") WHERE "state" = 'APPROVED';
ALTER TABLE "SafetyRuleVersion" ADD CONSTRAINT "SafetyRuleVersion_state_check" CHECK ("state" IN ('DRAFT','APPROVED','RETIRED','REJECTED','WITHDRAWN'));
ALTER TABLE "SafetyRuleVersion" ADD CONSTRAINT "SafetyRuleVersion_kind_check" CHECK ("kind" IN ('CRITICAL_VALUE','DELTA_CHECK'));
