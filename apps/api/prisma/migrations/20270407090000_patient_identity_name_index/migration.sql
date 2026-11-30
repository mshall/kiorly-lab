-- Patient identity match endpoint: name-prefix candidate retrieval is scoped by organisation.
CREATE INDEX "PatientRef_orgId_fullName_idx" ON "PatientRef"("orgId", "fullName");
