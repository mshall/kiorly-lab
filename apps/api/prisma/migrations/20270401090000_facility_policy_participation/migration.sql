-- L-P0-2 / L-P0-3 / D-L05 (additive): facility verification and accreditation, staff licence expiry, participation switches, country policy rules.
ALTER TABLE "StaffUser" ADD COLUMN "signatoryLicenceExpiresAt" TIMESTAMP(3);
ALTER TABLE "Tenant" ADD COLUMN "marketplaceEnabled" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "verificationNetworkEnabled" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "b2bReferralEnabled" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "participationSetAt" TIMESTAMP(3);
-- participationSetAt NULL = switches never touched: a connected tenant keeps taking Kiorex bookings (no behaviour change), a standalone tenant has everything off

CREATE TYPE "FacilityState" AS ENUM ('PENDING', 'UNDER_REVIEW', 'VERIFIED', 'REJECTED', 'SUSPENDED', 'EXPIRED', 'REVOKED');
CREATE TYPE "AccreditationScope" AS ENUM ('FACILITY', 'BRANCH', 'TEST_SCOPE');
CREATE TYPE "AccreditationStatus" AS ENUM ('CLAIMED', 'EVIDENCE_VERIFIED', 'REJECTED');
CREATE TYPE "PolicyKind" AS ENUM ('RESTRICTED_TEST', 'HOME_COLLECTION_ALLOWED', 'RETENTION', 'CRITICAL_WINDOW');
CREATE TYPE "PolicyStatus" AS ENUM ('PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'SUPERSEDED');

CREATE TABLE "FacilityVerification" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "labId" TEXT, "state" "FacilityState" NOT NULL DEFAULT 'PENDING', "licenceAuthority" TEXT, "licenceNo" TEXT,
  "licenceIssuedAt" TIMESTAMP(3), "licenceExpiresAt" TIMESTAMP(3), "directorName" TEXT, "directorLicenceNo" TEXT, "directorLicenceExpiresAt" TIMESTAMP(3), "licenceEvidenceRef" TEXT,
  "submittedBy" TEXT, "submittedAt" TIMESTAMP(3), "reviewerRef" TEXT, "approverRef" TEXT, "decidedAt" TIMESTAMP(3), "decisionNote" TEXT, "validUntil" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FacilityVerification_pkey" PRIMARY KEY ("id"),
  -- nothing is VERIFIED without evidence and two different platform reviewers
  CONSTRAINT "FacilityVerification_verified_chk" CHECK ("state" <> 'VERIFIED' OR ("licenceNo" IS NOT NULL AND "licenceAuthority" IS NOT NULL AND "licenceExpiresAt" IS NOT NULL AND "licenceEvidenceRef" IS NOT NULL AND "reviewerRef" IS NOT NULL AND "approverRef" IS NOT NULL AND "reviewerRef" <> "approverRef"))
);
CREATE UNIQUE INDEX "FacilityVerification_orgId_labId_key" ON "FacilityVerification"("orgId", "labId");
CREATE INDEX "FacilityVerification_orgId_state_idx" ON "FacilityVerification"("orgId", "state");

CREATE TABLE "FacilityAccreditation" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "verificationId" TEXT NOT NULL, "scope" "AccreditationScope" NOT NULL, "labId" TEXT, "body" TEXT NOT NULL, "standard" TEXT NOT NULL,
  "certificateNo" TEXT NOT NULL, "testCodes" TEXT[] DEFAULT ARRAY[]::TEXT[], "issuedAt" TIMESTAMP(3), "expiresAt" TIMESTAMP(3) NOT NULL, "evidenceRef" TEXT,
  "status" "AccreditationStatus" NOT NULL DEFAULT 'CLAIMED', "verifiedByRef" TEXT, "verifiedAt" TIMESTAMP(3), "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FacilityAccreditation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FacilityAccreditation_verificationId_fkey" FOREIGN KEY ("verificationId") REFERENCES "FacilityVerification"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FacilityAccreditation_evidence_chk" CHECK ("status" <> 'EVIDENCE_VERIFIED' OR ("evidenceRef" IS NOT NULL AND "verifiedByRef" IS NOT NULL AND "verifiedAt" IS NOT NULL)),
  CONSTRAINT "FacilityAccreditation_scope_chk" CHECK (("scope" <> 'TEST_SCOPE' OR cardinality("testCodes") > 0) AND ("scope" <> 'BRANCH' OR "labId" IS NOT NULL))
);
CREATE INDEX "FacilityAccreditation_orgId_verificationId_idx" ON "FacilityAccreditation"("orgId", "verificationId");

CREATE TABLE "FacilityVerificationEvent" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "verificationId" TEXT NOT NULL, "fromState" "FacilityState" NOT NULL, "toState" "FacilityState" NOT NULL, "actorKind" TEXT NOT NULL,
  "actorRef" TEXT NOT NULL, "note" TEXT, "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FacilityVerificationEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FacilityVerificationEvent_orgId_verificationId_idx" ON "FacilityVerificationEvent"("orgId", "verificationId");
CREATE TRIGGER facility_verification_event_append_only BEFORE UPDATE OR DELETE ON "FacilityVerificationEvent" FOR EACH ROW EXECUTE FUNCTION kx_forbid_mutation();

CREATE TABLE "PolicyRule" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "marketCode" TEXT NOT NULL, "kind" "PolicyKind" NOT NULL, "subjectKey" TEXT NOT NULL, "value" JSONB NOT NULL, "version" INTEGER NOT NULL DEFAULT 1,
  "status" "PolicyStatus" NOT NULL DEFAULT 'PENDING_APPROVAL', "effectiveFrom" TIMESTAMP(3) NOT NULL, "effectiveTo" TIMESTAMP(3), "source" TEXT, "createdBy" TEXT NOT NULL, "approvedBy" TEXT,
  "approvedAt" TIMESTAMP(3), "note" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PolicyRule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PolicyRule_maker_checker_chk" CHECK ("status" <> 'ACTIVE' OR ("approvedBy" IS NOT NULL AND "approvedBy" <> "createdBy"))
);
CREATE INDEX "PolicyRule_orgId_marketCode_kind_subjectKey_status_idx" ON "PolicyRule"("orgId", "marketCode", "kind", "subjectKey", "status");
