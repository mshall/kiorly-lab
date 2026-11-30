-- Provider-side Kiorex Passport scan: the per-provider pseudonym of a linked patient. Additive, nullable.
ALTER TABLE "PatientRef" ADD COLUMN "kiorexPassportRef" TEXT;
CREATE UNIQUE INDEX "PatientRef_orgId_kiorexPassportRef_key" ON "PatientRef"("orgId", "kiorexPassportRef");
