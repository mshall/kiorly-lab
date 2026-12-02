-- G-P0-01: Lab report events to Kiorex and the ordering Clinic. Additive only: new enum value, nullable or defaulted columns, one index.
ALTER TYPE "OutboxStatus" ADD VALUE IF NOT EXISTS 'SUPPRESSED';

ALTER TABLE "OutboxEvent" ADD COLUMN "seq" BIGSERIAL NOT NULL;
ALTER TABLE "OutboxEvent" ADD COLUMN "eventId" TEXT;
ALTER TABLE "OutboxEvent" ADD COLUMN "orderingKey" TEXT;
ALTER TABLE "OutboxEvent" ADD COLUMN "sequence" INTEGER;
ALTER TABLE "OutboxEvent" ADD COLUMN "deadLetteredAt" TIMESTAMP(3);
ALTER TABLE "OutboxEvent" ADD COLUMN "replayCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "OutboxEvent" ADD COLUMN "lastReplayedAt" TIMESTAMP(3);
ALTER TABLE "OutboxEvent" ADD COLUMN "lastReplayedBy" TEXT;
CREATE INDEX "OutboxEvent_orderingKey_target_seq_idx" ON "OutboxEvent"("orderingKey", "target", "seq");

ALTER TABLE "IntegrationClient" ADD COLUMN "callbackUrl" TEXT;
ALTER TABLE "IntegrationClient" ADD COLUMN "callbackKey" TEXT;
ALTER TABLE "IntegrationClient" ADD COLUMN "callbackSecretEnc" TEXT;

ALTER TABLE "LabOrder" ADD COLUMN "sourceClientId" TEXT;
