-- Per-organisation leakage detector thresholds (null = engine defaults). Additive.
ALTER TABLE "Tenant" ADD COLUMN "fiThresholds" JSONB;
