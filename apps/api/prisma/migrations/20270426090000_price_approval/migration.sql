-- E24 price-list approval: additive new tables only; nothing altered or dropped. The policy is off by default.
CREATE TABLE "PriceApprovalPolicy" (
    "orgId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceApprovalPolicy_pkey" PRIMARY KEY ("orgId")
);

CREATE TABLE "PriceChangeRequest" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "priceListId" TEXT NOT NULL,
    "testId" TEXT,
    "packageId" TEXT,
    "amount" DECIMAL(14,2) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedBy" TEXT NOT NULL,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PriceChangeRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PriceChangeRequest_orgId_state_idx" ON "PriceChangeRequest"("orgId", "state");
