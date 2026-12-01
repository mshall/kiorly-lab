-- Provider-port idempotency ledger: additive new table only.
CREATE TABLE "ProviderIdempotency" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "family" TEXT NOT NULL,
    "adapterId" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'IN_FLIGHT',
    "vendorRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderIdempotency_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProviderIdempotency_orgId_family_adapterId_keyHash_key" ON "ProviderIdempotency"("orgId", "family", "adapterId", "keyHash");
