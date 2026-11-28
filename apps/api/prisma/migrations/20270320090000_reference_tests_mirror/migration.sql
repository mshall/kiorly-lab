-- Reference tests (ADR-063, LOINC based). ADDITIVE: nullable columns on TestDefinition and Analyte, new tables. No price, result or tenant row changes.

-- pg_trgm is a trusted extension (PostgreSQL 13+): the database owner may create it. Needed for the trigram search index below.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- AlterTable
ALTER TABLE "Analyte" ADD COLUMN     "loincCode" TEXT,
ADD COLUMN     "referenceItemId" TEXT;

-- AlterTable
ALTER TABLE "TestDefinition" ADD COLUMN     "loincCode" TEXT,
ADD COLUMN     "referenceItemId" TEXT,
ADD COLUMN     "referenceVersionAtAdoption" INTEGER;

-- CreateTable
CREATE TABLE "ReferenceCatalogueState" (
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameAr" TEXT,
    "licenceCode" TEXT,
    "attributionText" TEXT NOT NULL,
    "exportAllowed" BOOLEAN NOT NULL DEFAULT false,
    "snapshotSeq" INTEGER NOT NULL DEFAULT 0,
    "asOf" DATE,
    "sourceName" TEXT,
    "sourceVersion" TEXT,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "lastSyncAt" TIMESTAMP(3),
    "lastAttemptAt" TIMESTAMP(3),
    "lastStatus" TEXT NOT NULL DEFAULT 'NEVER',
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReferenceCatalogueState_pkey" PRIMARY KEY ("kind")
);

-- CreateTable
CREATE TABLE "ReferenceLabTest" (
    "itemKey" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "loincNum" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT,
    "shortName" TEXT,
    "component" TEXT,
    "property" TEXT,
    "timeAspect" TEXT,
    "system" TEXT,
    "scale" TEXT,
    "method" TEXT,
    "loincClass" TEXT,
    "exampleUcumUnits" TEXT,
    "loincStatus" TEXT,
    "externalCopyrightNotice" TEXT,
    "loincVersion" TEXT,
    "sortKey" TEXT NOT NULL,
    "searchText" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "snapshotSeq" INTEGER NOT NULL,
    "sourceName" TEXT NOT NULL,
    "sourceAsOf" DATE NOT NULL,
    "licenceCode" TEXT NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferenceLabTest_pkey" PRIMARY KEY ("itemKey")
);

-- CreateIndex
CREATE INDEX "ReferenceLabTest_loincNum_idx" ON "ReferenceLabTest"("loincNum");

-- CreateIndex
CREATE INDEX "ReferenceLabTest_loincClass_idx" ON "ReferenceLabTest"("loincClass");

-- CreateIndex
CREATE INDEX "ReferenceLabTest_sort_idx" ON "ReferenceLabTest"("sortKey", "itemKey");


-- one lab cannot adopt or link the same list entry twice; a LOINC code is searchable per lab
CREATE UNIQUE INDEX "TestDefinition_org_referenceItem_key" ON "TestDefinition"("orgId", "referenceItemId") WHERE "referenceItemId" IS NOT NULL;
CREATE INDEX "TestDefinition_org_loinc_idx" ON "TestDefinition"("orgId", "loincCode") WHERE "loincCode" IS NOT NULL;
CREATE INDEX "ReferenceLabTest_search_trgm" ON "ReferenceLabTest" USING gin ("searchText" gin_trgm_ops);
ALTER TABLE "ReferenceLabTest" ADD CONSTRAINT "ReferenceLabTest_status_chk" CHECK ("status" IN ('ACTIVE', 'WITHDRAWN'));

-- ───────────── the mirror is read-only for every request path ─────────────
-- Only the sync writes: it runs `SET LOCAL kiorly.reference_sync = 'on'` inside its own transaction. Any other INSERT, UPDATE, DELETE or TRUNCATE on the mirror is refused by the database.
CREATE OR REPLACE FUNCTION kiorly_reference_mirror_guard() RETURNS trigger AS $$
BEGIN
  IF current_setting('kiorly.reference_sync', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'The reference test list is read-only: only the signed sync may write it';
  END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'The reference test list is never deleted: a withdrawn entry is a new version'; END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS kiorly_reference_mirror_guard ON "ReferenceLabTest";
CREATE TRIGGER kiorly_reference_mirror_guard BEFORE INSERT OR UPDATE OR DELETE ON "ReferenceLabTest" FOR EACH ROW EXECUTE FUNCTION kiorly_reference_mirror_guard();
DROP TRIGGER IF EXISTS kiorly_reference_mirror_guard_truncate ON "ReferenceLabTest";
CREATE TRIGGER kiorly_reference_mirror_guard_truncate BEFORE TRUNCATE ON "ReferenceLabTest" FOR EACH STATEMENT EXECUTE FUNCTION kiorly_reference_mirror_guard();
