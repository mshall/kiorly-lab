-- Appeals against a payer's answer. One open appeal per claim. Additive.
CREATE TABLE "ClaimAppeal" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "claimId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "filedBy" TEXT NOT NULL,
  "filedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "outcome" TEXT CHECK ("outcome" IN ('UPHELD', 'OVERTURNED', 'WITHDRAWN')),
  "outcomeNote" TEXT,
  "decidedBy" TEXT,
  "decidedAt" TIMESTAMP(3),
  CONSTRAINT "ClaimAppeal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ClaimAppeal_orgId_claimId_idx" ON "ClaimAppeal"("orgId", "claimId");
CREATE UNIQUE INDEX "ClaimAppeal_one_open" ON "ClaimAppeal"("orgId", "claimId") WHERE "outcome" IS NULL;
