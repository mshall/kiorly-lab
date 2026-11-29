-- ADR-082 (additive; one index loosened): ENTERED_IN_ERROR result state, analytical measurement range, method/equipment dimension on reference intervals.
ALTER TYPE "ResultStatus" ADD VALUE IF NOT EXISTS 'ENTERED_IN_ERROR';
CREATE TYPE "AmrFlag" AS ENUM ('BELOW_AMR', 'ABOVE_AMR');
CREATE TYPE "EntryErrorCode" AS ENUM ('WRONG_PATIENT', 'WRONG_SPECIMEN', 'WRONG_TEST', 'DEVICE_ERROR', 'OTHER');

ALTER TABLE "Result" ADD COLUMN "amrFlag" "AmrFlag", ADD COLUMN "enteredInErrorCode" "EntryErrorCode", ADD COLUMN "enteredInErrorBy" TEXT, ADD COLUMN "enteredInErrorAt" TIMESTAMP(3), ADD COLUMN "enteredInErrorNote" TEXT;

ALTER TABLE "ReferenceInterval" ADD COLUMN "instrumentId" TEXT, ADD COLUMN "method" TEXT;
-- the uniqueness now includes the instrument (strictly more permissive; every previous row still satisfies it)
DROP INDEX "ReferenceInterval_analyteId_sex_ageMinDays_condition_versio_key";
CREATE UNIQUE INDEX "ReferenceInterval_interval_uq" ON "ReferenceInterval"("analyteId", "sex", "ageMinDays", "condition", "version", "instrumentId");

CREATE TABLE "AnalyticalRange" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "analyteId" TEXT NOT NULL, "instrumentId" TEXT, "low" DECIMAL(14,5), "high" DECIMAL(14,5), "unit" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1, "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "effectiveTo" TIMESTAMP(3), "source" TEXT,
  "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AnalyticalRange_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AnalyticalRange_bounds_chk" CHECK (("low" IS NOT NULL OR "high" IS NOT NULL) AND ("low" IS NULL OR "high" IS NULL OR "low" < "high"))
);
CREATE INDEX "AnalyticalRange_orgId_analyteId_idx" ON "AnalyticalRange"("orgId", "analyteId");
