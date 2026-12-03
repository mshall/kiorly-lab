-- Lab Device Gateway (real analyzer integration, flag lab.device_gateway, launch-locked). Additive only: new enum values, nullable columns, two new tables.
ALTER TYPE "AnalyzerProtocol" ADD VALUE IF NOT EXISTS 'FILE_CSV';
ALTER TYPE "AnalyzerProtocol" ADD VALUE IF NOT EXISTS 'FILE_XML';
ALTER TYPE "AnalyzerProtocol" ADD VALUE IF NOT EXISTS 'POCT1A';
ALTER TYPE "ResultSource" ADD VALUE IF NOT EXISTS 'ANALYZER_FILE';
ALTER TYPE "ResultSource" ADD VALUE IF NOT EXISTS 'ANALYZER_POCT';

ALTER TABLE "Instrument" ADD COLUMN "connection" JSONB;
ALTER TABLE "Instrument" ADD COLUMN "credentialRef" TEXT;
-- a reference, never a value: scheme://name only
ALTER TABLE "Instrument" ADD CONSTRAINT "Instrument_credentialRef_chk" CHECK ("credentialRef" IS NULL OR "credentialRef" ~ '^(env|file|keychain|vault)://[A-Za-z0-9._/-]{1,200}$');

ALTER TABLE "UnmatchedResult" ADD COLUMN "reason" TEXT NOT NULL DEFAULT 'UNKNOWN_SPECIMEN';

CREATE TABLE "InstrumentTestMapping" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "instrumentId" TEXT NOT NULL,
    "deviceCode" TEXT NOT NULL,
    "analyteId" TEXT NOT NULL,
    "expectedUnit" TEXT,
    "measuringLow" DECIMAL(14,5),
    "measuringHigh" DECIMAL(14,5),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InstrumentTestMapping_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InstrumentTestMapping_range_chk" CHECK ("measuringLow" IS NULL OR "measuringHigh" IS NULL OR "measuringLow" < "measuringHigh")
);
CREATE UNIQUE INDEX "InstrumentTestMapping_instrumentId_deviceCode_key" ON "InstrumentTestMapping"("instrumentId", "deviceCode");
CREATE INDEX "InstrumentTestMapping_orgId_idx" ON "InstrumentTestMapping"("orgId");
ALTER TABLE "InstrumentTestMapping" ADD CONSTRAINT "InstrumentTestMapping_instrumentId_fkey" FOREIGN KEY ("instrumentId") REFERENCES "Instrument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "GatewayRequestNonce" (
    "orgId" TEXT NOT NULL,
    "gatewayId" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GatewayRequestNonce_pkey" PRIMARY KEY ("gatewayId", "nonce")
);
CREATE INDEX "GatewayRequestNonce_seenAt_idx" ON "GatewayRequestNonce"("seenAt");
