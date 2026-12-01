-- E32 bank reconciliation: additive new tables only; nothing altered or dropped.
CREATE TABLE "BankStatement" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "filename" TEXT,
    "contentHash" TEXT NOT NULL,
    "fromDate" TIMESTAMP(3) NOT NULL,
    "toDate" TIMESTAMP(3) NOT NULL,
    "lineCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BankStatement_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "BankStatementLine" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "statementId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "reference" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT 'UNMATCHED',
    "paymentId" TEXT,
    "matchKind" TEXT,
    "ignoreReason" TEXT,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    CONSTRAINT "BankStatementLine_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ReconciliationClose" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "statementId" TEXT NOT NULL,
    "preparedBy" TEXT NOT NULL,
    "preparedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "matchedCount" INTEGER NOT NULL,
    "ignoredCount" INTEGER NOT NULL,
    CONSTRAINT "ReconciliationClose_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BankStatement_orgId_contentHash_key" ON "BankStatement"("orgId", "contentHash");
CREATE INDEX "BankStatement_orgId_createdAt_idx" ON "BankStatement"("orgId", "createdAt");
CREATE UNIQUE INDEX "BankStatementLine_statementId_lineNo_key" ON "BankStatementLine"("statementId", "lineNo");
CREATE UNIQUE INDEX "BankStatementLine_orgId_paymentId_key" ON "BankStatementLine"("orgId", "paymentId");
CREATE INDEX "BankStatementLine_orgId_state_idx" ON "BankStatementLine"("orgId", "state");
CREATE UNIQUE INDEX "ReconciliationClose_statementId_key" ON "ReconciliationClose"("statementId");
ALTER TABLE "BankStatementLine" ADD CONSTRAINT "BankStatementLine_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "BankStatement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReconciliationClose" ADD CONSTRAINT "ReconciliationClose_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "BankStatement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
