-- G01 S08 (R046/R047): record the affected recipients and the correction status of a corrected report version. Additive only: two enums, two tables, no change to existing tables.

-- CreateEnum
CREATE TYPE "ReportCorrectionStatus" AS ENUM ('PENDING_RELEASE', 'RELEASED_PARTIAL', 'COMPLETE');

-- CreateEnum
CREATE TYPE "ReportCorrectionRecipientStatus" AS ENUM ('PENDING', 'NOTIFIED', 'FAILED');

-- CreateTable
CREATE TABLE "ReportCorrection" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "correctedVersionId" TEXT NOT NULL,
    "correctedVersion" INTEGER NOT NULL,
    "supersededVersionId" TEXT NOT NULL,
    "reason" TEXT,
    "status" "ReportCorrectionStatus" NOT NULL DEFAULT 'PENDING_RELEASE',
    "openedBy" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ReportCorrection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportCorrectionRecipient" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "correctionId" TEXT NOT NULL,
    "recipientType" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "status" "ReportCorrectionRecipientStatus" NOT NULL DEFAULT 'PENDING',
    "notifiedAt" TIMESTAMP(3),

    CONSTRAINT "ReportCorrectionRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReportCorrection_correctedVersionId_key" ON "ReportCorrection"("correctedVersionId");

-- CreateIndex
CREATE INDEX "ReportCorrection_orgId_orderId_idx" ON "ReportCorrection"("orgId", "orderId");

-- CreateIndex
CREATE INDEX "ReportCorrection_orgId_status_idx" ON "ReportCorrection"("orgId", "status");

-- CreateIndex
CREATE INDEX "ReportCorrectionRecipient_orgId_status_idx" ON "ReportCorrectionRecipient"("orgId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ReportCorrectionRecipient_correctionId_recipientType_channe_key" ON "ReportCorrectionRecipient"("correctionId", "recipientType", "channel");

-- AddForeignKey
ALTER TABLE "ReportCorrectionRecipient" ADD CONSTRAINT "ReportCorrectionRecipient_correctionId_fkey" FOREIGN KEY ("correctionId") REFERENCES "ReportCorrection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
