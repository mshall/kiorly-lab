-- ADR-066 (additive): closed revoke reason, maker-checker on revoke, vault consent reference.
CREATE TYPE "RevokeReasonCode" AS ENUM ('WRONG_PATIENT', 'WRONG_DOCUMENT', 'CLERICAL_ERROR', 'OTHER');
CREATE TYPE "RevokeApprovalPolicy" AS ENUM ('REQUIRE_SECOND_SIGNATORY', 'SINGLE_SIGNATORY');
CREATE TYPE "RevokeRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

ALTER TABLE "Tenant" ADD COLUMN "reportRevokeApproval" "RevokeApprovalPolicy";
ALTER TABLE "ReportVerification" ADD COLUMN "revokeReasonCode" "RevokeReasonCode", ADD COLUMN "revokeApprovedBy" TEXT, ADD COLUMN "revokeException" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "LabOrder" ADD COLUMN "vaultConsentToken" TEXT;

CREATE TABLE "ReportRevocationRequest" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "reportVersionId" TEXT NOT NULL,
  "reasonCode" "RevokeReasonCode" NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "RevokeRequestStatus" NOT NULL DEFAULT 'PENDING',
  "requestedBy" TEXT NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedBy" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decisionNote" TEXT,
  CONSTRAINT "ReportRevocationRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ReportRevocationRequest_reportVersionId_fkey" FOREIGN KEY ("reportVersionId") REFERENCES "ReportVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- maker-checker at the database: an approval is by someone other than the requester
  CONSTRAINT "ReportRevocationRequest_checker_chk" CHECK ("status" <> 'APPROVED' OR ("decidedBy" IS NOT NULL AND "decidedBy" <> "requestedBy"))
);
CREATE INDEX "ReportRevocationRequest_orgId_status_idx" ON "ReportRevocationRequest"("orgId", "status");
CREATE INDEX "ReportRevocationRequest_reportVersionId_idx" ON "ReportRevocationRequest"("reportVersionId");
CREATE UNIQUE INDEX "ReportRevocationRequest_one_pending" ON "ReportRevocationRequest"("reportVersionId") WHERE "status" = 'PENDING';
