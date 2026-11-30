-- additive: gateway one-time enrolment codes, FHIR export switch, central procurement (switch, requests, lines)
ALTER TABLE "Tenant" ADD COLUMN "fhirExportEnabled" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "centralProcurementEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "GatewayEnrolmentCode" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "gatewayId" TEXT NOT NULL, "codeHash" TEXT NOT NULL, "codePrefix" TEXT NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL, "usedAt" TIMESTAMP(3), "revokedAt" TIMESTAMP(3), "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "GatewayEnrolmentCode_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "GatewayEnrolmentCode_codeHash_key" ON "GatewayEnrolmentCode"("codeHash");
CREATE INDEX "GatewayEnrolmentCode_orgId_gatewayId_idx" ON "GatewayEnrolmentCode"("orgId", "gatewayId");

CREATE TYPE "ProcurementStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'ORDERED', 'CANCELLED');
CREATE TABLE "ProcurementRequest" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "labId" TEXT NOT NULL, "number" TEXT NOT NULL, "status" "ProcurementStatus" NOT NULL DEFAULT 'DRAFT', "note" TEXT, "requestedBy" TEXT NOT NULL, "submittedAt" TIMESTAMP(3), "decidedBy" TEXT, "decidedAt" TIMESTAMP(3), "decisionNote" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "ProcurementRequest_pkey" PRIMARY KEY ("id"), CONSTRAINT "ProcurementRequest_maker_checker_chk" CHECK ("decidedBy" IS NULL OR "decidedBy" <> "requestedBy"));
CREATE UNIQUE INDEX "ProcurementRequest_orgId_number_key" ON "ProcurementRequest"("orgId", "number");
CREATE INDEX "ProcurementRequest_orgId_status_idx" ON "ProcurementRequest"("orgId", "status");
CREATE TABLE "ProcurementRequestLine" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "requestId" TEXT NOT NULL, "itemId" TEXT NOT NULL, "qty" DECIMAL(14,3) NOT NULL, "purchaseOrderId" TEXT, CONSTRAINT "ProcurementRequestLine_pkey" PRIMARY KEY ("id"), CONSTRAINT "ProcurementRequestLine_qty_chk" CHECK ("qty" > 0), CONSTRAINT "ProcurementRequestLine_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ProcurementRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE INDEX "ProcurementRequestLine_orgId_requestId_idx" ON "ProcurementRequestLine"("orgId", "requestId");
