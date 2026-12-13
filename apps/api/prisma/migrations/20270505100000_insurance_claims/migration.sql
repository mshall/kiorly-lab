-- E34 Insurance and Claims (@kiorly/engines insuranceCore, flag lab.insurance_claims OFF). Additive: four new tables.
CREATE TABLE "InsurancePayer" (
    "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "payerRef" TEXT NOT NULL, "name" TEXT NOT NULL, "mode" TEXT NOT NULL, "currency" TEXT NOT NULL,
    "plans" JSONB NOT NULL, "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InsurancePayer_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InsurancePayer_mode_check" CHECK ("mode" IN ('MANUAL','MOCK'))
);
CREATE UNIQUE INDEX "InsurancePayer_orgId_payerRef_key" ON "InsurancePayer"("orgId", "payerRef");

CREATE TABLE "InsurancePriceList" (
    "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "payerRef" TEXT NOT NULL, "planRef" TEXT NOT NULL DEFAULT '', "currency" TEXT NOT NULL, "entries" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InsurancePriceList_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "InsurancePriceList_orgId_payerRef_planRef_key" ON "InsurancePriceList"("orgId", "payerRef", "planRef");

CREATE TABLE "InsuranceEligibility" (
    "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "checkId" TEXT NOT NULL, "patientId" TEXT NOT NULL, "payerRef" TEXT NOT NULL, "status" TEXT NOT NULL,
    "record" JSONB NOT NULL, "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InsuranceEligibility_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "InsuranceEligibility_orgId_checkId_key" ON "InsuranceEligibility"("orgId", "checkId");
CREATE INDEX "InsuranceEligibility_orgId_patientId_idx" ON "InsuranceEligibility"("orgId", "patientId");

CREATE TABLE "InsuranceClaim" (
    "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "claimId" TEXT NOT NULL, "idempotencyKey" TEXT NOT NULL, "invoiceId" TEXT, "patientId" TEXT NOT NULL,
    "payerRef" TEXT NOT NULL, "status" TEXT NOT NULL, "currency" TEXT NOT NULL, "totalMinor" INTEGER NOT NULL, "approvedMinor" INTEGER, "paidMinor" INTEGER,
    "data" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InsuranceClaim_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InsuranceClaim_amounts_check" CHECK ("totalMinor" >= 0 AND ("approvedMinor" IS NULL OR ("approvedMinor" >= 0 AND "approvedMinor" <= "totalMinor")) AND ("paidMinor" IS NULL OR "paidMinor" >= 0))
);
CREATE UNIQUE INDEX "InsuranceClaim_orgId_claimId_key" ON "InsuranceClaim"("orgId", "claimId");
CREATE UNIQUE INDEX "InsuranceClaim_orgId_idempotencyKey_key" ON "InsuranceClaim"("orgId", "idempotencyKey");
CREATE INDEX "InsuranceClaim_orgId_status_idx" ON "InsuranceClaim"("orgId", "status");
CREATE INDEX "InsuranceClaim_orgId_invoiceId_idx" ON "InsuranceClaim"("orgId", "invoiceId");
