-- ADR-067 (additive): message-level dedupe, unmatched-specimen queue, gateway credentials with rotation and expiry, device compatibility registry.
CREATE TYPE "DeviceValidationStatus" AS ENUM ('SIMULATED', 'PROTOCOL_TESTED', 'HARDWARE_VALIDATED');
CREATE TYPE "GatewayStatus" AS ENUM ('ACTIVE', 'REVOKED');
CREATE TYPE "UnmatchedStatus" AS ENUM ('OPEN', 'ASSIGNED', 'DISMISSED');

ALTER TABLE "Instrument" ADD COLUMN "deviceModelId" TEXT;
ALTER TABLE "AnalyzerMessage" ADD COLUMN "rawHash" TEXT, ADD COLUMN "gatewayId" TEXT, ADD COLUMN "idempotencyKey" TEXT, ADD COLUMN "duplicateCount" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "lastDuplicateAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "AnalyzerMessage_instrumentId_rawHash_key" ON "AnalyzerMessage"("instrumentId", "rawHash");
CREATE UNIQUE INDEX "AnalyzerMessage_gatewayId_idempotencyKey_key" ON "AnalyzerMessage"("gatewayId", "idempotencyKey");

CREATE TABLE "DeviceModel" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "manufacturer" TEXT NOT NULL, "model" TEXT NOT NULL, "protocol" "AnalyzerProtocol" NOT NULL,
  "validationStatus" "DeviceValidationStatus" NOT NULL DEFAULT 'SIMULATED', "evidenceRef" TEXT, "validatedBy" TEXT, "validatedAt" TIMESTAMP(3), "notes" TEXT,
  "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeviceModel_pkey" PRIMARY KEY ("id"),
  -- honesty at the database: a hardware-validated model has evidence, a named validator and a date
  CONSTRAINT "DeviceModel_hw_evidence_chk" CHECK ("validationStatus" <> 'HARDWARE_VALIDATED' OR ("evidenceRef" IS NOT NULL AND "validatedBy" IS NOT NULL AND "validatedAt" IS NOT NULL))
);
CREATE UNIQUE INDEX "DeviceModel_orgId_manufacturer_model_key" ON "DeviceModel"("orgId", "manufacturer", "model");
CREATE INDEX "DeviceModel_orgId_idx" ON "DeviceModel"("orgId");

CREATE TABLE "LabGateway" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "labId" TEXT NOT NULL, "name" TEXT NOT NULL, "keyPrefix" TEXT NOT NULL, "keyHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL, "previousKeyHash" TEXT, "previousKeyExpiresAt" TIMESTAMP(3), "status" "GatewayStatus" NOT NULL DEFAULT 'ACTIVE',
  "lastSeenAt" TIMESTAMP(3), "rotatedAt" TIMESTAMP(3), "revokedAt" TIMESTAMP(3), "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LabGateway_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LabGateway_orgId_labId_idx" ON "LabGateway"("orgId", "labId");

CREATE TABLE "UnmatchedResult" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "instrumentId" TEXT NOT NULL, "messageId" TEXT NOT NULL, "specimenBarcode" TEXT NOT NULL, "testCode" TEXT NOT NULL,
  "valueNumeric" DECIMAL(14,5), "valueText" TEXT, "unit" TEXT, "status" "UnmatchedStatus" NOT NULL DEFAULT 'OPEN', "assignedSpecimenId" TEXT,
  "resolvedBy" TEXT, "resolvedAt" TIMESTAMP(3), "resolutionNote" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UnmatchedResult_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "UnmatchedResult_orgId_status_idx" ON "UnmatchedResult"("orgId", "status");
