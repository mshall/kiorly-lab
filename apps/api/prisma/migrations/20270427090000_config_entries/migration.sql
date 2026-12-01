-- E07 layered configuration: additive new table only. Nothing reads it until a feature opts in by key.
CREATE TABLE "ConfigEntry" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "lock" BOOLEAN NOT NULL DEFAULT false,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfigEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ConfigEntry_orgId_key_level_scope_key" ON "ConfigEntry"("orgId", "key", "level", "scope");
CREATE INDEX "ConfigEntry_orgId_key_idx" ON "ConfigEntry"("orgId", "key");
