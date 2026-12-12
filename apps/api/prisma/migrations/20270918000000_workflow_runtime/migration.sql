-- V5.1 durable workflow runtime. Additive only: two new tables, no change to existing ones. Gated by lab.reagent_reorder_drafts (launch-locked, OFF).
CREATE TABLE "WorkflowExecution" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "product" TEXT NOT NULL,
  "workflowId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "wakeAt" TIMESTAMP(3),
  "triggerKey" TEXT NOT NULL,
  "body" JSONB NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkflowExecution_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkflowExecution_orgId_workflowId_triggerKey_key" ON "WorkflowExecution"("orgId", "workflowId", "triggerKey");
CREATE INDEX "WorkflowExecution_orgId_status_idx" ON "WorkflowExecution"("orgId", "status");
CREATE INDEX "WorkflowExecution_status_wakeAt_idx" ON "WorkflowExecution"("status", "wakeAt");

CREATE TABLE "WorkflowAuditEvent" (
  "id" TEXT NOT NULL,
  "execId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkflowAuditEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WorkflowAuditEvent_execId_at_idx" ON "WorkflowAuditEvent"("execId", "at");
CREATE INDEX "WorkflowAuditEvent_orgId_at_idx" ON "WorkflowAuditEvent"("orgId", "at");
