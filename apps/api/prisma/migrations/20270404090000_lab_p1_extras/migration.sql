-- P1 (additive): inventory completion, quality completion, AI-assist switch, scheduled report export, storefront, conversation inbox.
ALTER TYPE "OrderSource" ADD VALUE IF NOT EXISTS 'STOREFRONT';
ALTER TYPE "MovementType" ADD VALUE IF NOT EXISTS 'RETURN_TO_SUPPLIER';
ALTER TYPE "MovementType" ADD VALUE IF NOT EXISTS 'TRANSFER_OUT';
ALTER TYPE "MovementType" ADD VALUE IF NOT EXISTS 'TRANSFER_IN';
ALTER TYPE "NotificationPurpose" ADD VALUE IF NOT EXISTS 'CONVERSATION';

ALTER TABLE "InventoryItem" ADD COLUMN "openedStabilityDays" INTEGER;
ALTER TABLE "InventoryLot" ADD COLUMN "openedAt" TIMESTAMP(3), ADD COLUMN "originalExpiryDate" DATE, ADD COLUMN "quarantineReason" TEXT, ADD COLUMN "statusBeforeQuarantine" "InventoryLotStatus";
ALTER TABLE "Tenant" ADD COLUMN "aiAssistEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "RecallStatus" AS ENUM ('OPEN', 'CLOSED');
CREATE TYPE "TransferStatus" AS ENUM ('IN_TRANSIT', 'RECEIVED', 'CANCELLED');
CREATE TYPE "SupplierReturnStatus" AS ENUM ('RETURNED', 'CREDITED');
CREATE TYPE "AuditStatus" AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED');
CREATE TYPE "FindingSeverity" AS ENUM ('MAJOR', 'MINOR', 'OBSERVATION');
CREATE TYPE "CompetencyResult" AS ENUM ('COMPETENT', 'NOT_YET_COMPETENT');
CREATE TYPE "EvidenceStatus" AS ENUM ('CURRENT', 'EXPIRED', 'MISSING');
CREATE TYPE "ExportFrequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');
CREATE TYPE "ConversationStatus" AS ENUM ('OPEN', 'SNOOZED', 'CLOSED');
CREATE TYPE "StorefrontBookingStatus" AS ENUM ('REQUESTED', 'CONFIRMED', 'DECLINED', 'EXPIRED');

CREATE TABLE "InventoryRecall" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "itemId" TEXT NOT NULL, "lotNumbers" TEXT[], "reason" TEXT NOT NULL, "source" TEXT, "status" "RecallStatus" NOT NULL DEFAULT 'OPEN', "lotsQuarantined" INTEGER NOT NULL DEFAULT 0, "createdBy" TEXT NOT NULL, "closedBy" TEXT, "closedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "InventoryRecall_pkey" PRIMARY KEY ("id"));
CREATE INDEX "InventoryRecall_orgId_status_idx" ON "InventoryRecall"("orgId", "status");
CREATE TABLE "StockTransfer" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "fromLabId" TEXT NOT NULL, "toLabId" TEXT NOT NULL, "itemId" TEXT NOT NULL, "lotId" TEXT NOT NULL, "qty" DECIMAL(14,3) NOT NULL, "unitCost" DECIMAL(14,4) NOT NULL, "status" "TransferStatus" NOT NULL DEFAULT 'IN_TRANSIT', "note" TEXT, "createdBy" TEXT NOT NULL, "receivedBy" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "receivedAt" TIMESTAMP(3), "toLotId" TEXT, CONSTRAINT "StockTransfer_pkey" PRIMARY KEY ("id"), CONSTRAINT "StockTransfer_qty_chk" CHECK ("qty" > 0), CONSTRAINT "StockTransfer_labs_chk" CHECK ("fromLabId" <> "toLabId"));
CREATE INDEX "StockTransfer_orgId_status_idx" ON "StockTransfer"("orgId", "status");
CREATE TABLE "SupplierReturn" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "supplierId" TEXT NOT NULL, "itemId" TEXT NOT NULL, "lotId" TEXT NOT NULL, "qty" DECIMAL(14,3) NOT NULL, "reason" TEXT NOT NULL, "status" "SupplierReturnStatus" NOT NULL DEFAULT 'RETURNED', "creditAmount" DECIMAL(14,2), "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "creditedAt" TIMESTAMP(3), CONSTRAINT "SupplierReturn_pkey" PRIMARY KEY ("id"), CONSTRAINT "SupplierReturn_qty_chk" CHECK ("qty" > 0));
CREATE INDEX "SupplierReturn_orgId_status_idx" ON "SupplierReturn"("orgId", "status");

CREATE TABLE "InternalAudit" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "title" TEXT NOT NULL, "scope" TEXT NOT NULL, "plannedAt" TIMESTAMP(3) NOT NULL, "status" "AuditStatus" NOT NULL DEFAULT 'PLANNED', "auditorId" TEXT NOT NULL, "summary" TEXT, "completedAt" TIMESTAMP(3), "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "InternalAudit_pkey" PRIMARY KEY ("id"));
CREATE INDEX "InternalAudit_orgId_status_idx" ON "InternalAudit"("orgId", "status");
CREATE TABLE "AuditFinding" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "auditId" TEXT NOT NULL, "clause" TEXT NOT NULL, "severity" "FindingSeverity" NOT NULL, "description" TEXT NOT NULL, "ncrId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "AuditFinding_pkey" PRIMARY KEY ("id"), CONSTRAINT "AuditFinding_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "InternalAudit"("id") ON DELETE RESTRICT ON UPDATE CASCADE);
CREATE INDEX "AuditFinding_orgId_auditId_idx" ON "AuditFinding"("orgId", "auditId");
CREATE TABLE "ManagementReview" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "heldAt" TIMESTAMP(3) NOT NULL, "attendees" TEXT[], "inputs" JSONB NOT NULL, "decisions" TEXT NOT NULL, "actionNcrIds" TEXT[] DEFAULT ARRAY[]::TEXT[], "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "ManagementReview_pkey" PRIMARY KEY ("id"));
CREATE INDEX "ManagementReview_orgId_heldAt_idx" ON "ManagementReview"("orgId", "heldAt");
CREATE TRIGGER management_review_append_only BEFORE UPDATE OR DELETE ON "ManagementReview" FOR EACH ROW EXECUTE FUNCTION kx_forbid_mutation();
CREATE TABLE "CompetencyRecord" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "staffId" TEXT NOT NULL, "competency" TEXT NOT NULL, "result" "CompetencyResult" NOT NULL, "assessedBy" TEXT NOT NULL, "assessedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "validUntil" TIMESTAMP(3), "note" TEXT, CONSTRAINT "CompetencyRecord_pkey" PRIMARY KEY ("id"), CONSTRAINT "CompetencyRecord_assessor_chk" CHECK ("staffId" <> "assessedBy"));
CREATE INDEX "CompetencyRecord_orgId_staffId_idx" ON "CompetencyRecord"("orgId", "staffId");
CREATE TABLE "AccreditationEvidence" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "clause" TEXT NOT NULL, "title" TEXT NOT NULL, "evidenceRef" TEXT NOT NULL, "ownerId" TEXT, "validUntil" TIMESTAMP(3), "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "AccreditationEvidence_pkey" PRIMARY KEY ("id"));
CREATE INDEX "AccreditationEvidence_orgId_clause_idx" ON "AccreditationEvidence"("orgId", "clause");

CREATE TABLE "ScheduledReport" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "name" TEXT NOT NULL, "kind" TEXT NOT NULL, "params" JSONB NOT NULL DEFAULT '{}', "frequency" "ExportFrequency" NOT NULL, "recipients" TEXT[], "nextRunAt" TIMESTAMP(3) NOT NULL, "lastRunAt" TIMESTAMP(3), "active" BOOLEAN NOT NULL DEFAULT true, "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "ScheduledReport_pkey" PRIMARY KEY ("id"));
CREATE INDEX "ScheduledReport_orgId_active_nextRunAt_idx" ON "ScheduledReport"("orgId", "active", "nextRunAt");
CREATE TABLE "ReportExportRun" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "scheduleId" TEXT NOT NULL, "ranAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "periodFrom" TIMESTAMP(3) NOT NULL, "periodTo" TIMESTAMP(3) NOT NULL, "rows" INTEGER NOT NULL, "sha256" TEXT NOT NULL, "storageKey" TEXT NOT NULL, "notified" INTEGER NOT NULL DEFAULT 0, CONSTRAINT "ReportExportRun_pkey" PRIMARY KEY ("id"), CONSTRAINT "ReportExportRun_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "ScheduledReport"("id") ON DELETE RESTRICT ON UPDATE CASCADE);
CREATE INDEX "ReportExportRun_orgId_scheduleId_idx" ON "ReportExportRun"("orgId", "scheduleId");

CREATE TABLE "Storefront" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "slug" TEXT NOT NULL, "displayName" TEXT NOT NULL, "displayNameAr" TEXT, "brandColor" TEXT NOT NULL DEFAULT '#1e3a8a', "logoKey" TEXT, "welcomeText" TEXT, "terms" TEXT, "enabled" BOOLEAN NOT NULL DEFAULT false, "bookingEnabled" BOOLEAN NOT NULL DEFAULT true, "homeCollectionEnabled" BOOLEAN NOT NULL DEFAULT false, "testCodes" TEXT[] DEFAULT ARRAY[]::TEXT[], "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "Storefront_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "Storefront_orgId_key" ON "Storefront"("orgId");
CREATE UNIQUE INDEX "Storefront_slug_key" ON "Storefront"("slug");
CREATE TABLE "StorefrontBooking" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "reference" TEXT NOT NULL, "status" "StorefrontBookingStatus" NOT NULL DEFAULT 'REQUESTED', "fullName" TEXT NOT NULL, "phone" TEXT NOT NULL, "dateOfBirth" TEXT, "sex" TEXT, "testCodes" TEXT[], "preferredAt" TIMESTAMP(3), "collectionType" TEXT NOT NULL DEFAULT 'IN_LAB', "address" TEXT, "consentGiven" BOOLEAN NOT NULL, "note" TEXT, "orderId" TEXT, "decidedBy" TEXT, "decidedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "StorefrontBooking_pkey" PRIMARY KEY ("id"), CONSTRAINT "StorefrontBooking_consent_chk" CHECK ("consentGiven" = true));
CREATE UNIQUE INDEX "StorefrontBooking_reference_key" ON "StorefrontBooking"("reference");
CREATE INDEX "StorefrontBooking_orgId_status_idx" ON "StorefrontBooking"("orgId", "status");

CREATE TABLE "Conversation" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "channel" "NotificationChannel" NOT NULL DEFAULT 'WHATSAPP', "contactRef" TEXT NOT NULL, "contactName" TEXT, "patientId" TEXT, "status" "ConversationStatus" NOT NULL DEFAULT 'OPEN', "assignedTo" TEXT, "lastInboundAt" TIMESTAMP(3), "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "unread" INTEGER NOT NULL DEFAULT 0, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "Conversation_orgId_channel_contactRef_key" ON "Conversation"("orgId", "channel", "contactRef");
CREATE INDEX "Conversation_orgId_status_lastMessageAt_idx" ON "Conversation"("orgId", "status", "lastMessageAt");
CREATE TABLE "ConversationMessage" ("id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "conversationId" TEXT NOT NULL, "direction" TEXT NOT NULL, "body" TEXT NOT NULL, "attemptId" TEXT, "deliveryStatus" TEXT, "by" TEXT, "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "ConversationMessage_pkey" PRIMARY KEY ("id"), CONSTRAINT "ConversationMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE);
CREATE INDEX "ConversationMessage_conversationId_at_idx" ON "ConversationMessage"("conversationId", "at");
ALTER TYPE "NotificationPurpose" ADD VALUE IF NOT EXISTS 'REPORT_EXPORT';
