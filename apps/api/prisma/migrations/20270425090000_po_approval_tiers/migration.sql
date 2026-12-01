-- E27 purchase-order approval tiers: additive new tables only; nothing altered or dropped. The policy is off by default.
CREATE TABLE "PoApprovalPolicy" (
    "orgId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "tiers" JSONB NOT NULL,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PoApprovalPolicy_pkey" PRIMARY KEY ("orgId")
);

CREATE TABLE "PurchaseOrderApproval" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "approverId" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PurchaseOrderApproval_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PurchaseOrderApproval_purchaseOrderId_approverId_key" ON "PurchaseOrderApproval"("purchaseOrderId", "approverId");
CREATE INDEX "PurchaseOrderApproval_orgId_purchaseOrderId_idx" ON "PurchaseOrderApproval"("orgId", "purchaseOrderId");
