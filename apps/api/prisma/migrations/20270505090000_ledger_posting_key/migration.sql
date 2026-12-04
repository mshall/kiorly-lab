-- E31 Financial Ledger (Gate D): idempotent postings in the ledger itself. Additive: a nullable column and a unique index.
-- Existing entries keep postingKey NULL (the table is append-only; NULLs never conflict), new postings always carry one.
ALTER TABLE "LedgerEntry" ADD COLUMN "postingKey" TEXT;
CREATE UNIQUE INDEX "LedgerEntry_orgId_postingKey_key" ON "LedgerEntry"("orgId", "postingKey");
