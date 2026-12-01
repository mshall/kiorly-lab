-- E19: purpose-bound consent ledger for cross-tenant sharing (additive, append-only). Used only when LAB_CONSENT_CHECK=on.
CREATE TABLE "ConsentLedgerEntry" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "grantId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "granteeId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "scopes" TEXT[],
    "at" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "actorId" TEXT NOT NULL,
    "source" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ConsentLedgerEntry_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ConsentLedgerEntry_orgId_grantId_kind_key" ON "ConsentLedgerEntry"("orgId", "grantId", "kind");
CREATE INDEX "ConsentLedgerEntry_orgId_patientId_granteeId_purpose_idx" ON "ConsentLedgerEntry"("orgId", "patientId", "granteeId", "purpose");
ALTER TABLE "ConsentLedgerEntry" ADD CONSTRAINT "ConsentLedgerEntry_kind_check" CHECK ("kind" IN ('GRANTED','REVOKED'));
CREATE TRIGGER consent_ledger_append_only BEFORE UPDATE OR DELETE ON "ConsentLedgerEntry" FOR EACH ROW EXECUTE FUNCTION kx_forbid_mutation();
