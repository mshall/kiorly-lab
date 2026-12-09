-- V4.2: database invariants for results and analyzer messages. Additive.
-- One current result per order item and analyte (two writers can no longer both pass the service check).
CREATE UNIQUE INDEX "Result_one_current_key" ON "Result" ("orderItemId", "analyteId") WHERE "status" NOT IN ('CORRECTED', 'REJECTED', 'ENTERED_IN_ERROR');

ALTER TABLE "AnalyzerMessage" ADD COLUMN "processedAt" TIMESTAMP(3), ADD COLUMN "claimedAt" TIMESTAMP(3);
-- everything already stored was processed under the previous code path
UPDATE "AnalyzerMessage" SET "processedAt" = "receivedAt";

ALTER TABLE "QcRun" ADD COLUMN "analyzerMessageId" TEXT;
CREATE INDEX "QcRun_analyzerMessageId_idx" ON "QcRun" ("analyzerMessageId");

-- Auto-verification now needs a second clinical person. Existing rules have no approval and therefore stop auto-verifying until approved.
ALTER TABLE "AutoVerificationRule" ADD COLUMN "requestedBy" TEXT, ADD COLUMN "approvedBy" TEXT, ADD COLUMN "approvedAt" TIMESTAMP(3);
