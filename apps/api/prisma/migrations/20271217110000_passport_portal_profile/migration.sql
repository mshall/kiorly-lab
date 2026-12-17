-- PASSPORT_SCALE_01 ps-09: branded public page profile. Additive only: one enum and one table, no change to existing tables. Gated by lab.passport_portal (launch-locked, OFF).
CREATE TYPE "PassportPortalStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'UNPUBLISHED');

CREATE TABLE "PassportPortalProfile" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "status" "PassportPortalStatus" NOT NULL DEFAULT 'DRAFT',
  "displayName" TEXT NOT NULL,
  "primaryColor" TEXT NOT NULL DEFAULT '#4338CA',
  "logoAssetPath" TEXT,
  "poweredBy" BOOLEAN NOT NULL DEFAULT true,
  "services" JSONB NOT NULL DEFAULT '[]',
  "hours" TEXT,
  "directions" TEXT,
  "publicContact" TEXT,
  "allowedWidgetOrigins" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "returnHosts" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "publishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PassportPortalProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PassportPortalProfile_orgId_key" ON "PassportPortalProfile"("orgId");
