-- L-P1-1 lab-side intake (additive): electronic lab orders received from contracts 1.17.0 events, reflex authorisations, a distinct order source.
ALTER TYPE "OrderSource" ADD VALUE IF NOT EXISTS 'ELECTRONIC_LAB_ORDER';
ALTER TABLE "LabOrder" ADD COLUMN "electronicOrderId" TEXT;
CREATE TYPE "ElectronicOrderStatus" AS ENUM ('AVAILABLE', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'SUPERSEDED', 'EXPIRED', 'FULFILLED');
CREATE TYPE "ReflexStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'USED');

CREATE TABLE "ElectronicLabOrder" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "labOrderId" TEXT NOT NULL, "version" INTEGER NOT NULL, "rootOrderId" TEXT NOT NULL, "issuerKind" TEXT NOT NULL, "clinicId" TEXT NOT NULL,
  "encounterId" TEXT, "patientRef" TEXT NOT NULL, "priority" TEXT NOT NULL, "collectionType" TEXT, "tests" JSONB NOT NULL, "clinicalInfo" TEXT, "validUntil" TIMESTAMP(3), "issuedAt" TIMESTAMP(3) NOT NULL,
  "digestSha256" TEXT, "trustLevel" TEXT, "prescriber" JSONB, "consentTokenHash" TEXT NOT NULL, "status" "ElectronicOrderStatus" NOT NULL DEFAULT 'AVAILABLE', "rejectReason" TEXT,
  "supersededByVersion" INTEGER, "cancelReasonCode" TEXT, "cancelledAt" TIMESTAMP(3), "possibleDuplicateOfId" TEXT, "linkedLabOrderId" TEXT, "receivedBy" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ElectronicLabOrder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ElectronicLabOrder_orgId_labOrderId_key" ON "ElectronicLabOrder"("orgId", "labOrderId");
CREATE INDEX "ElectronicLabOrder_orgId_status_idx" ON "ElectronicLabOrder"("orgId", "status");
CREATE INDEX "ElectronicLabOrder_orgId_rootOrderId_idx" ON "ElectronicLabOrder"("orgId", "rootOrderId");
CREATE INDEX "ElectronicLabOrder_orgId_patientRef_idx" ON "ElectronicLabOrder"("orgId", "patientRef");
-- the issued content never changes after receipt: only status and link columns may move
CREATE FUNCTION kx_electronic_order_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'ElectronicLabOrder rows are never deleted'; END IF;
  IF NEW."labOrderId" IS DISTINCT FROM OLD."labOrderId" OR NEW."version" IS DISTINCT FROM OLD."version" OR NEW."tests"::text IS DISTINCT FROM OLD."tests"::text OR NEW."patientRef" IS DISTINCT FROM OLD."patientRef"
     OR NEW."digestSha256" IS DISTINCT FROM OLD."digestSha256" OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt" OR NEW."clinicId" IS DISTINCT FROM OLD."clinicId" OR NEW."prescriber"::text IS DISTINCT FROM OLD."prescriber"::text THEN
    RAISE EXCEPTION 'An electronic lab order version is immutable';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER electronic_lab_order_guard BEFORE UPDATE OR DELETE ON "ElectronicLabOrder" FOR EACH ROW EXECUTE FUNCTION kx_electronic_order_guard();

CREATE TABLE "ElectronicOrderEvent" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "eventId" TEXT NOT NULL, "type" TEXT NOT NULL, "labOrderId" TEXT NOT NULL, "rootOrderId" TEXT NOT NULL, "version" INTEGER NOT NULL, "payload" JSONB NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ElectronicOrderEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ElectronicOrderEvent_orgId_eventId_key" ON "ElectronicOrderEvent"("orgId", "eventId");
CREATE INDEX "ElectronicOrderEvent_orgId_rootOrderId_idx" ON "ElectronicOrderEvent"("orgId", "rootOrderId");

CREATE TABLE "ReflexAuthorisation" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "orderId" TEXT NOT NULL, "testCode" TEXT NOT NULL, "reason" TEXT NOT NULL, "patientInformedOfCharge" BOOLEAN NOT NULL,
  "status" "ReflexStatus" NOT NULL DEFAULT 'PENDING', "requestedBy" TEXT NOT NULL, "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "decidedBy" TEXT, "decidedAt" TIMESTAMP(3),
  CONSTRAINT "ReflexAuthorisation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ReflexAuthorisation_checker_chk" CHECK ("status" NOT IN ('APPROVED', 'USED') OR ("decidedBy" IS NOT NULL AND "decidedBy" <> "requestedBy")),
  CONSTRAINT "ReflexAuthorisation_informed_chk" CHECK ("patientInformedOfCharge" = true)
);
CREATE INDEX "ReflexAuthorisation_orgId_orderId_idx" ON "ReflexAuthorisation"("orgId", "orderId");
