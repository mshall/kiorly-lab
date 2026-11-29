-- ADR-069 (additive): on-call contacts, manual escalation record, outage fallback record, failed critical delivery issues.
CREATE TYPE "OnCallChannel" AS ENUM ('SMS', 'WHATSAPP', 'PUSH', 'VOICE');
CREATE TYPE "ManualEscalationMethod" AS ENUM ('PHONE_CALL', 'IN_PERSON', 'SMS_MANUAL', 'OTHER');
CREATE TYPE "ManualEscalationOutcome" AS ENUM ('REACHED', 'NOT_REACHED', 'LEFT_MESSAGE');
CREATE TYPE "OutageKind" AS ENUM ('MESSAGING_PROVIDER', 'INTERNET', 'SYSTEM', 'OTHER');
CREATE TYPE "DeliveryIssueStatus" AS ENUM ('OPEN', 'RESOLVED');

CREATE TABLE "OnCallContact" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "name" TEXT NOT NULL, "roleLabel" TEXT NOT NULL, "phone" TEXT, "staffId" TEXT,
  "channels" "OnCallChannel"[], "level" INTEGER NOT NULL DEFAULT 1, "daysOfWeek" INTEGER[] DEFAULT ARRAY[]::INTEGER[], "startHour" INTEGER, "endHour" INTEGER,
  "active" BOOLEAN NOT NULL DEFAULT true, "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OnCallContact_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OnCallContact_level_chk" CHECK ("level" BETWEEN 0 AND 2),
  CONSTRAINT "OnCallContact_hours_chk" CHECK (("startHour" IS NULL AND "endHour" IS NULL) OR ("startHour" BETWEEN 0 AND 23 AND "endHour" BETWEEN 0 AND 24)),
  CONSTRAINT "OnCallContact_reachable_chk" CHECK ("phone" IS NOT NULL OR "staffId" IS NOT NULL)
);
CREATE INDEX "OnCallContact_orgId_active_idx" ON "OnCallContact"("orgId", "active");

CREATE TABLE "CriticalManualEscalation" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "alertId" TEXT NOT NULL, "contactId" TEXT, "method" "ManualEscalationMethod" NOT NULL,
  "outcome" "ManualEscalationOutcome" NOT NULL, "note" TEXT, "by" TEXT NOT NULL, "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CriticalManualEscalation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CriticalManualEscalation_orgId_alertId_idx" ON "CriticalManualEscalation"("orgId", "alertId");
CREATE TRIGGER critical_manual_escalation_append_only BEFORE UPDATE OR DELETE ON "CriticalManualEscalation" FOR EACH ROW EXECUTE FUNCTION kx_forbid_mutation();

CREATE TABLE "CriticalOutage" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "kind" "OutageKind" NOT NULL, "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "endedAt" TIMESTAMP(3),
  "declaredBy" TEXT NOT NULL, "procedure" TEXT NOT NULL, "closedBy" TEXT, "summary" TEXT,
  CONSTRAINT "CriticalOutage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CriticalOutage_orgId_startedAt_idx" ON "CriticalOutage"("orgId", "startedAt");

CREATE TABLE "CriticalDeliveryIssue" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "alertId" TEXT NOT NULL, "attemptId" TEXT NOT NULL, "channel" "NotificationChannel" NOT NULL,
  "recipientMasked" TEXT NOT NULL, "status" "DeliveryIssueStatus" NOT NULL DEFAULT 'OPEN', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3), "resolvedBy" TEXT,
  CONSTRAINT "CriticalDeliveryIssue_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CriticalDeliveryIssue_attemptId_key" ON "CriticalDeliveryIssue"("attemptId");
CREATE INDEX "CriticalDeliveryIssue_orgId_status_idx" ON "CriticalDeliveryIssue"("orgId", "status");
