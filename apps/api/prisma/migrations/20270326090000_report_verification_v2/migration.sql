-- ADR-064 report verification v2. Additive: a new table and enum; no existing row, column or index is changed.
-- Report versions signed before this migration get NO row here (they stay verifiable through the legacy id route and are reported as LEGACY_UNATTESTED);
-- nothing is back-filled, so no old report is ever presented as attested.

CREATE TYPE "ReportAssurance" AS ENUM ('HASH_ONLY', 'PLATFORM_ATTESTED');

CREATE TABLE "ReportVerification" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "reportVersionId" TEXT NOT NULL,
  "ref" TEXT NOT NULL,
  "shortCode" TEXT NOT NULL,
  "assurance" "ReportAssurance" NOT NULL,
  "attestation" TEXT,
  "attestationKid" TEXT,
  "revokedAt" TIMESTAMP(3),
  "revokedBy" TEXT,
  "revokedReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReportVerification_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ReportVerification_reportVersionId_fkey" FOREIGN KEY ("reportVersionId") REFERENCES "ReportVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ReportVerification_attested_chk" CHECK (("assurance" = 'PLATFORM_ATTESTED') = ("attestation" IS NOT NULL AND "attestationKid" IS NOT NULL)),
  CONSTRAINT "ReportVerification_revoked_chk" CHECK (("revokedAt" IS NULL) = ("revokedBy" IS NULL AND "revokedReason" IS NULL))
);
CREATE UNIQUE INDEX "ReportVerification_reportVersionId_key" ON "ReportVerification"("reportVersionId");
CREATE UNIQUE INDEX "ReportVerification_ref_key" ON "ReportVerification"("ref");
CREATE UNIQUE INDEX "ReportVerification_shortCode_key" ON "ReportVerification"("shortCode");
CREATE INDEX "ReportVerification_orgId_idx" ON "ReportVerification"("orgId");

-- Only the revoke columns may change, and only once (NULL -> value). Everything else, and DELETE, is refused.
CREATE FUNCTION kx_report_verification_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'ReportVerification rows are never deleted'; END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."orgId" IS DISTINCT FROM OLD."orgId" OR NEW."reportVersionId" IS DISTINCT FROM OLD."reportVersionId"
     OR NEW."ref" IS DISTINCT FROM OLD."ref" OR NEW."shortCode" IS DISTINCT FROM OLD."shortCode" OR NEW."assurance" IS DISTINCT FROM OLD."assurance"
     OR NEW."attestation" IS DISTINCT FROM OLD."attestation" OR NEW."attestationKid" IS DISTINCT FROM OLD."attestationKid" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'ReportVerification identity and attestation are immutable';
  END IF;
  IF OLD."revokedAt" IS NOT NULL THEN RAISE EXCEPTION 'A revoked report verification cannot be changed or reinstated'; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER report_verification_guard BEFORE UPDATE OR DELETE ON "ReportVerification" FOR EACH ROW EXECUTE FUNCTION kx_report_verification_guard();
