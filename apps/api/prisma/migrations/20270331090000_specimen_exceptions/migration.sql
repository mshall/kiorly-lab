-- ADR-084 (additive): global specimen id, audited specimen exception record.
ALTER TABLE "Specimen" ADD COLUMN "globalId" TEXT;
UPDATE "Specimen" SET "globalId" = 'kxsp_' || replace(gen_random_uuid()::text, '-', '') WHERE "globalId" IS NULL;
ALTER TABLE "Specimen" ALTER COLUMN "globalId" SET DEFAULT (('kxsp_'::text || replace((gen_random_uuid())::text, '-'::text, ''::text)));
ALTER TABLE "Specimen" ALTER COLUMN "globalId" SET NOT NULL;
CREATE UNIQUE INDEX "Specimen_globalId_key" ON "Specimen"("globalId");

ALTER TYPE "CustodyEventType" ADD VALUE IF NOT EXISTS 'RELABELED';
ALTER TYPE "CustodyEventType" ADD VALUE IF NOT EXISTS 'REASSIGNED';

CREATE TYPE "SpecimenExceptionKind" AS ENUM ('RELABEL', 'REASSIGN_ORDER');
CREATE TYPE "SpecimenExceptionReason" AS ENUM ('LABEL_UNREADABLE', 'LABEL_DAMAGED', 'WRONG_LABEL_PRINTED', 'DUPLICATE_ACCESSION', 'PRE_PRINTED_LABEL_SWAP', 'OTHER');

CREATE TABLE "SpecimenException" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "specimenId" TEXT NOT NULL, "kind" "SpecimenExceptionKind" NOT NULL, "reason" "SpecimenExceptionReason" NOT NULL,
  "note" TEXT NOT NULL, "actorId" TEXT NOT NULL, "witnessId" TEXT NOT NULL, "fromBarcode" TEXT, "toBarcode" TEXT, "fromOrderId" TEXT, "toOrderId" TEXT,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SpecimenException_pkey" PRIMARY KEY ("id"),
  -- two different people: the actor and the witness
  CONSTRAINT "SpecimenException_witness_chk" CHECK ("actorId" <> "witnessId")
);
CREATE INDEX "SpecimenException_orgId_specimenId_idx" ON "SpecimenException"("orgId", "specimenId");
CREATE TRIGGER specimen_exception_append_only BEFORE UPDATE OR DELETE ON "SpecimenException" FOR EACH ROW EXECUTE FUNCTION kx_forbid_mutation();
