-- Supplier order link (contracts 1.45.0, the 1.43.0 link, flag lab.supplier_order_link, OFF). Additive only: two new tables and one nullable column.
CREATE TYPE "SupplierLinkStatus" AS ENUM ('ACTIVE', 'RESPONDED', 'REVOKED');

CREATE TABLE "SupplierOrderLink" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "purchaseOrderId" TEXT NOT NULL,
  "status" "SupplierLinkStatus" NOT NULL DEFAULT 'ACTIVE',
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sentVia" TEXT,
  "revokedAt" TIMESTAMP(3),
  "revokedBy" TEXT,
  "revokeReason" TEXT,
  "replacedById" TEXT,
  "viewCount" INTEGER NOT NULL DEFAULT 0,
  "firstViewedAt" TIMESTAMP(3),
  "lastViewedAt" TIMESTAMP(3),
  CONSTRAINT "SupplierOrderLink_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SupplierOrderLink_orgId_purchaseOrderId_idx" ON "SupplierOrderLink"("orgId", "purchaseOrderId");

CREATE TABLE "SupplierOrderResponse" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "linkId" TEXT NOT NULL,
  "purchaseOrderId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "reason" TEXT,
  "proposedDeliveryDate" DATE,
  "proposedLines" JSONB,
  "idempotencyKey" TEXT NOT NULL,
  "decision" TEXT,
  "decidedBy" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decisionReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupplierOrderResponse_pkey" PRIMARY KEY ("id")
);
-- single use: one answer per link
CREATE UNIQUE INDEX "SupplierOrderResponse_linkId_key" ON "SupplierOrderResponse"("linkId");
CREATE INDEX "SupplierOrderResponse_orgId_purchaseOrderId_idx" ON "SupplierOrderResponse"("orgId", "purchaseOrderId");

ALTER TABLE "PurchaseOrder" ADD COLUMN "supplierStatus" TEXT;

-- the supplier message (hub purpose SUPPLIER_ORDER, template lab.supplier_order)
ALTER TYPE "NotificationPurpose" ADD VALUE IF NOT EXISTS 'SUPPLIER_ORDER';
