-- Catalogue reset (soft delete, 30 day undo) and catalogue import runs. Additive; nothing is deleted.
-- A lab's test catalogue (tests, panels, prices) is archived, never removed: orders, results, invoices and their price snapshots keep pointing at the archived rows.

ALTER TABLE "TestDefinition" ADD COLUMN "archivedAt" TIMESTAMP(3), ADD COLUMN "archiveBatchId" TEXT, ADD COLUMN "importRunId" TEXT;
ALTER TABLE "TestPackage" ADD COLUMN "archivedAt" TIMESTAMP(3), ADD COLUMN "archiveBatchId" TEXT;
ALTER TABLE "PriceListItem" ADD COLUMN "closedByBatchId" TEXT;

-- A code is unique among a lab's LIVE rows only, so an archived test never blocks the code of a new one.
DROP INDEX "TestDefinition_orgId_code_key";
DROP INDEX "TestPackage_orgId_code_key";
CREATE UNIQUE INDEX "TestDefinition_orgId_code_live_key" ON "TestDefinition"("orgId", "code") WHERE "archivedAt" IS NULL;
CREATE UNIQUE INDEX "TestPackage_orgId_code_live_key" ON "TestPackage"("orgId", "code") WHERE "archivedAt" IS NULL;
CREATE INDEX "TestDefinition_orgId_code_idx" ON "TestDefinition"("orgId", "code");
CREATE INDEX "TestPackage_orgId_code_idx" ON "TestPackage"("orgId", "code");
CREATE INDEX "TestDefinition_archiveBatchId_idx" ON "TestDefinition"("archiveBatchId") WHERE "archiveBatchId" IS NOT NULL;
CREATE INDEX "TestPackage_archiveBatchId_idx" ON "TestPackage"("archiveBatchId") WHERE "archiveBatchId" IS NOT NULL;
CREATE INDEX "PriceListItem_closedByBatchId_idx" ON "PriceListItem"("closedByBatchId") WHERE "closedByBatchId" IS NOT NULL;
-- the reference list entry of an archived test is free to adopt again
DROP INDEX "TestDefinition_org_referenceItem_key";
CREATE UNIQUE INDEX "TestDefinition_org_referenceItem_key" ON "TestDefinition"("orgId", "referenceItemId") WHERE "referenceItemId" IS NOT NULL AND "archivedAt" IS NULL;
-- an archived row is always inactive
ALTER TABLE "TestDefinition" ADD CONSTRAINT "TestDefinition_archived_inactive_chk" CHECK ("archivedAt" IS NULL OR "active" = false);

-- CreateTable
CREATE TABLE "CatalogueArchiveBatch" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "undoneAt" TIMESTAMP(3),
    "undoneBy" TEXT,
    "counts" JSONB NOT NULL,
    "detail" JSONB,
    "importRunId" TEXT,
    CONSTRAINT "CatalogueArchiveBatch_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CatalogueArchiveBatch_orgId_createdAt_idx" ON "CatalogueArchiveBatch"("orgId", "createdAt");
ALTER TABLE "CatalogueArchiveBatch" ADD CONSTRAINT "CatalogueArchiveBatch_kind_chk" CHECK ("kind" IN ('RESET', 'IMPORT_REPLACE'));

-- CreateTable
CREATE TABLE "CatalogueImportRun" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "actorId" TEXT,
    "filename" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "fileSha256" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'UPLOADED',
    "mode" TEXT NOT NULL DEFAULT 'ADD_ONLY',
    "mapping" JSONB,
    "sheet" JSONB NOT NULL,
    "report" JSONB,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3),
    "batchId" TEXT,
    CONSTRAINT "CatalogueImportRun_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CatalogueImportRun_orgId_createdAt_idx" ON "CatalogueImportRun"("orgId", "createdAt");
CREATE INDEX "CatalogueImportRun_orgId_fileSha256_idx" ON "CatalogueImportRun"("orgId", "fileSha256");
ALTER TABLE "CatalogueImportRun" ADD CONSTRAINT "CatalogueImportRun_status_chk" CHECK ("status" IN ('UPLOADED', 'PREVIEWED', 'APPLYING', 'APPLIED', 'FAILED'));
ALTER TABLE "CatalogueImportRun" ADD CONSTRAINT "CatalogueImportRun_mode_chk" CHECK ("mode" IN ('ADD_ONLY', 'UPDATE', 'REPLACE'));
