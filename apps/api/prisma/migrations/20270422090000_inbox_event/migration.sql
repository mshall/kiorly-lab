-- E46: inbound event inbox with retry and dead-letter (additive; a new table, nothing existing changes).
CREATE TABLE "InboxEvent" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "consumer" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'FAILED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InboxEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "InboxEvent_orgId_consumer_eventId_key" ON "InboxEvent"("orgId", "consumer", "eventId");
CREATE INDEX "InboxEvent_orgId_state_idx" ON "InboxEvent"("orgId", "state");
CREATE INDEX "InboxEvent_state_nextAttemptAt_idx" ON "InboxEvent"("state", "nextAttemptAt");
