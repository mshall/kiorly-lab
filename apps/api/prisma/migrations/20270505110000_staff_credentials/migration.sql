-- OB-27 staff credential register (flag lab.credential_register, launch-locked OFF). Additive: two new tables.
CREATE TABLE "StaffCredential" (
    "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "staffId" TEXT NOT NULL, "kind" TEXT NOT NULL, "issuer" TEXT NOT NULL, "number" TEXT NOT NULL, "scope" TEXT,
    "issuedOn" TEXT, "expiresOn" TEXT, "status" TEXT NOT NULL DEFAULT 'UNVERIFIED', "enteredBy" TEXT NOT NULL, "enteredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedBy" TEXT, "verifiedAt" TIMESTAMP(3), "decisionReason" TEXT, "documentRef" TEXT, "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StaffCredential_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StaffCredential_kind_check" CHECK ("kind" IN ('PROFESSIONAL_LICENCE','SYNDICATE_REGISTRATION','SPECIALTY_CERTIFICATE','OTHER')),
    CONSTRAINT "StaffCredential_status_check" CHECK ("status" IN ('UNVERIFIED','VERIFIED','REJECTED','SUSPENDED','REVOKED')),
    -- maker-checker in the database too: a verifier is never the holder or the person who entered it
    CONSTRAINT "StaffCredential_checker_check" CHECK ("verifiedBy" IS NULL OR ("verifiedBy" <> "enteredBy" AND "verifiedBy" <> "staffId")),
    CONSTRAINT "StaffCredential_dates_check" CHECK (("issuedOn" IS NULL OR "issuedOn" ~ '^\d{4}-\d{2}-\d{2}$') AND ("expiresOn" IS NULL OR "expiresOn" ~ '^\d{4}-\d{2}-\d{2}$'))
);
CREATE INDEX "StaffCredential_orgId_staffId_idx" ON "StaffCredential"("orgId", "staffId");
CREATE INDEX "StaffCredential_orgId_status_idx" ON "StaffCredential"("orgId", "status");

CREATE TABLE "StaffCredentialAlert" (
    "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "credentialId" TEXT NOT NULL, "staffId" TEXT NOT NULL, "threshold" INTEGER NOT NULL, "level" TEXT NOT NULL,
    "expiresOn" TEXT NOT NULL, "dedupeKey" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffCredentialAlert_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StaffCredentialAlert_orgId_dedupeKey_key" ON "StaffCredentialAlert"("orgId", "dedupeKey");
CREATE INDEX "StaffCredentialAlert_orgId_createdAt_idx" ON "StaffCredentialAlert"("orgId", "createdAt");
