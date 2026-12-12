-- Per-organisation provider settings (additive). provider_settings uses the column names of @kiorly/engines PROVIDER_STORE_DDL so the engine's store reads and writes it directly.
CREATE TABLE "provider_settings" (
    "org_id" TEXT NOT NULL,
    "family" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "adapter" TEXT NOT NULL DEFAULT '',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "updated_by" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "provider_settings_pkey" PRIMARY KEY ("org_id","family"),
    CONSTRAINT "provider_settings_mode_check" CHECK ("mode" IN ('simulated','sandbox','live'))
);

CREATE TABLE "ProviderChangeRequest" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "family" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "adapter" TEXT NOT NULL DEFAULT '',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "reason" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedBy" TEXT NOT NULL,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProviderChangeRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ProviderChangeRequest_orgId_state_idx" ON "ProviderChangeRequest"("orgId", "state");
