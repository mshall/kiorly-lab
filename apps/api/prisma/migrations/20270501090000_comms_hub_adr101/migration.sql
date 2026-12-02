-- ADR-101 part D: Lab requests to the Kiorex communication hub. Additive only: three new tables, nothing existing changes.
CREATE TABLE "CommsOutbox" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "request" JSONB NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "leaseUntil" TIMESTAMP(3) NOT NULL DEFAULT 'epoch'::timestamp,
    "communicationId" TEXT,
    "acceptStatus" TEXT,
    "lastError" TEXT,
    "attemptRef" TEXT,
    "dryRun" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CommsOutbox_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CommsOutbox_state_chk" CHECK ("state" IN ('PENDING','SENT','FAILED','EXPIRED'))
);
CREATE UNIQUE INDEX "CommsOutbox_orgId_idempotencyKey_key" ON "CommsOutbox"("orgId", "idempotencyKey");
CREATE INDEX "CommsOutbox_state_nextAttemptAt_idx" ON "CommsOutbox"("state", "nextAttemptAt");

CREATE TABLE "CommsCallbackReceipt" (
    "eventId" TEXT NOT NULL,
    "orgId" TEXT,
    "type" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CommsCallbackReceipt_pkey" PRIMARY KEY ("eventId")
);

CREATE TABLE "CommsOptOut" (
    "id" TEXT NOT NULL,
    "orgId" TEXT,
    "market" TEXT,
    "recipientRef" TEXT,
    "channel" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "lifted" BOOLEAN NOT NULL DEFAULT false,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CommsOptOut_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CommsOptOut_orgId_recipientRef_idx" ON "CommsOptOut"("orgId", "recipientRef");
