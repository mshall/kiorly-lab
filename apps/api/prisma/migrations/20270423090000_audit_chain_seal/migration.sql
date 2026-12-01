-- E48: tamper-evidence over the append-only audit log (additive). A seal records the hash-chain head over all audit rows up to a point;
-- verification recomputes the chain and compares at every seal. Seals are themselves append-only.
CREATE TABLE "AuditChainSeal" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "lastAuditId" TEXT NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL,
    "headHash" TEXT NOT NULL,
    "prevSealHash" TEXT,
    "sealHash" TEXT NOT NULL,
    "sealedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditChainSeal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AuditChainSeal_orgId_seq_key" ON "AuditChainSeal"("orgId", "seq");
CREATE INDEX "AuditChainSeal_orgId_createdAt_idx" ON "AuditChainSeal"("orgId", "createdAt");
CREATE TRIGGER audit_chain_seal_append_only BEFORE UPDATE OR DELETE ON "AuditChainSeal" FOR EACH ROW EXECUTE FUNCTION kx_forbid_mutation();
