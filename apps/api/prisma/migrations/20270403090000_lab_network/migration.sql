-- L-P1-5 Lab Network (additive): partnerships, offers, quotations, referral orders with chain of custody, received results, B2B invoices, payments, disputes.
ALTER TYPE "OrderSource" ADD VALUE IF NOT EXISTS 'NETWORK_REFERRAL';
ALTER TABLE "LabOrder" ADD COLUMN "referralId" TEXT;
CREATE TYPE "PartnershipStatus" AS ENUM ('INVITED', 'ACTIVE', 'SUSPENDED', 'ENDED');
CREATE TYPE "ReferralStatus" AS ENUM ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'RECEIVED', 'RETURNED', 'FAILED', 'CANCELLED');
CREATE TYPE "NetworkInvoiceStatus" AS ENUM ('ISSUED', 'PARTIALLY_PAID', 'PAID', 'DISPUTED', 'VOID');
CREATE TYPE "DisputeStatus" AS ENUM ('OPEN', 'RESOLVED', 'WITHDRAWN');

CREATE TABLE "LabPartnership" (
  "id" TEXT NOT NULL, "orgA" TEXT NOT NULL, "orgB" TEXT NOT NULL, "status" "PartnershipStatus" NOT NULL DEFAULT 'INVITED', "invitedBy" TEXT NOT NULL,
  "invitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "acceptedBy" TEXT, "acceptedAt" TIMESTAMP(3), "endedBy" TEXT, "endedAt" TIMESTAMP(3), "note" TEXT,
  CONSTRAINT "LabPartnership_pkey" PRIMARY KEY ("id"), CONSTRAINT "LabPartnership_distinct_chk" CHECK ("orgA" <> "orgB")
);
CREATE UNIQUE INDEX "LabPartnership_orgA_orgB_key" ON "LabPartnership"("orgA", "orgB");
CREATE INDEX "LabPartnership_orgB_status_idx" ON "LabPartnership"("orgB", "status");

CREATE TABLE "NetworkOffer" (
  "id" TEXT NOT NULL, "orgId" TEXT NOT NULL, "testCode" TEXT NOT NULL, "nameEn" TEXT NOT NULL, "price" DECIMAL(14,2) NOT NULL, "currency" TEXT NOT NULL DEFAULT 'EGP', "tatHours" INTEGER,
  "active" BOOLEAN NOT NULL DEFAULT true, "updatedBy" TEXT NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "NetworkOffer_pkey" PRIMARY KEY ("id"), CONSTRAINT "NetworkOffer_price_chk" CHECK ("price" >= 0)
);
CREATE UNIQUE INDEX "NetworkOffer_orgId_testCode_key" ON "NetworkOffer"("orgId", "testCode");

CREATE TABLE "NetworkQuotation" (
  "id" TEXT NOT NULL, "fromOrgId" TEXT NOT NULL, "toOrgId" TEXT NOT NULL, "lines" JSONB NOT NULL, "total" DECIMAL(14,2) NOT NULL, "currency" TEXT NOT NULL, "validUntil" TIMESTAMP(3) NOT NULL,
  "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "NetworkQuotation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "NetworkQuotation_fromOrgId_idx" ON "NetworkQuotation"("fromOrgId");
CREATE INDEX "NetworkQuotation_toOrgId_idx" ON "NetworkQuotation"("toOrgId");
CREATE FUNCTION kx_network_quotation_immutable() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'A quotation is an immutable price snapshot'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER network_quotation_immutable BEFORE UPDATE OR DELETE ON "NetworkQuotation" FOR EACH ROW EXECUTE FUNCTION kx_network_quotation_immutable();

CREATE TABLE "ReferralOrder" (
  "id" TEXT NOT NULL, "number" TEXT NOT NULL, "fromOrgId" TEXT NOT NULL, "toOrgId" TEXT NOT NULL, "fromOrderId" TEXT NOT NULL, "quotationId" TEXT NOT NULL, "status" "ReferralStatus" NOT NULL DEFAULT 'DRAFT',
  "lines" JSONB NOT NULL, "patientSnapshot" JSONB NOT NULL, "consentRecorded" BOOLEAN NOT NULL, "clinicalInfo" TEXT, "priority" TEXT NOT NULL DEFAULT 'ROUTINE', "manifestId" TEXT, "receivingOrderId" TEXT,
  "rejectReason" TEXT, "failReason" TEXT, "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "sentAt" TIMESTAMP(3), "acceptedAt" TIMESTAMP(3), "receivedAt" TIMESTAMP(3),
  "returnedAt" TIMESTAMP(3), "closedAt" TIMESTAMP(3),
  CONSTRAINT "ReferralOrder_pkey" PRIMARY KEY ("id"), CONSTRAINT "ReferralOrder_distinct_chk" CHECK ("fromOrgId" <> "toOrgId"),
  -- patient data leaves the laboratory only with a recorded consent
  CONSTRAINT "ReferralOrder_consent_chk" CHECK ("status" = 'DRAFT' OR "consentRecorded" = true)
);
CREATE UNIQUE INDEX "ReferralOrder_number_key" ON "ReferralOrder"("number");
CREATE INDEX "ReferralOrder_fromOrgId_status_idx" ON "ReferralOrder"("fromOrgId", "status");
CREATE INDEX "ReferralOrder_toOrgId_status_idx" ON "ReferralOrder"("toOrgId", "status");

CREATE TABLE "ReferralSpecimen" (
  "id" TEXT NOT NULL, "referralId" TEXT NOT NULL, "fromSpecimenId" TEXT NOT NULL, "fromGlobalId" TEXT NOT NULL, "specimenType" TEXT NOT NULL, "receivedAt" TIMESTAMP(3), "condition" TEXT, "rejectReason" TEXT,
  CONSTRAINT "ReferralSpecimen_pkey" PRIMARY KEY ("id"), CONSTRAINT "ReferralSpecimen_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "ReferralOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ReferralSpecimen_referralId_fromGlobalId_key" ON "ReferralSpecimen"("referralId", "fromGlobalId");

CREATE TABLE "ReferralEvent" (
  "id" TEXT NOT NULL, "referralId" TEXT NOT NULL, "orgId" TEXT NOT NULL, "actorId" TEXT, "type" TEXT NOT NULL, "note" TEXT, "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReferralEvent_pkey" PRIMARY KEY ("id"), CONSTRAINT "ReferralEvent_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "ReferralOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "ReferralEvent_referralId_at_idx" ON "ReferralEvent"("referralId", "at");
CREATE TRIGGER referral_event_append_only BEFORE UPDATE OR DELETE ON "ReferralEvent" FOR EACH ROW EXECUTE FUNCTION kx_forbid_mutation();

CREATE TABLE "ReceivedResult" (
  "id" TEXT NOT NULL, "referralId" TEXT NOT NULL, "orgId" TEXT NOT NULL, "performingOrgId" TEXT NOT NULL, "performingLabName" TEXT NOT NULL, "performingBranch" TEXT NOT NULL, "reportVerifyRef" TEXT,
  "reportVersion" INTEGER NOT NULL, "items" JSONB NOT NULL, "releasedAt" TIMESTAMP(3) NOT NULL, "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "ReceivedResult_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ReceivedResult_referralId_key" ON "ReceivedResult"("referralId");
CREATE INDEX "ReceivedResult_orgId_idx" ON "ReceivedResult"("orgId");
CREATE TRIGGER received_result_append_only BEFORE UPDATE OR DELETE ON "ReceivedResult" FOR EACH ROW EXECUTE FUNCTION kx_forbid_mutation();

CREATE TABLE "NetworkInvoice" (
  "id" TEXT NOT NULL, "number" TEXT NOT NULL, "referralId" TEXT NOT NULL, "issuerOrgId" TEXT NOT NULL, "payerOrgId" TEXT NOT NULL, "currency" TEXT NOT NULL, "total" DECIMAL(14,2) NOT NULL,
  "paidTotal" DECIMAL(14,2) NOT NULL DEFAULT 0, "creditedTotal" DECIMAL(14,2) NOT NULL DEFAULT 0, "status" "NetworkInvoiceStatus" NOT NULL DEFAULT 'ISSUED', "lines" JSONB NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "NetworkInvoice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "NetworkInvoice_money_chk" CHECK ("total" >= 0 AND "paidTotal" >= 0 AND "creditedTotal" >= 0 AND "paidTotal" + "creditedTotal" <= "total")
);
CREATE UNIQUE INDEX "NetworkInvoice_number_key" ON "NetworkInvoice"("number");
CREATE UNIQUE INDEX "NetworkInvoice_referralId_key" ON "NetworkInvoice"("referralId");
CREATE INDEX "NetworkInvoice_issuerOrgId_status_idx" ON "NetworkInvoice"("issuerOrgId", "status");
CREATE INDEX "NetworkInvoice_payerOrgId_status_idx" ON "NetworkInvoice"("payerOrgId", "status");

CREATE TABLE "NetworkPayment" (
  "id" TEXT NOT NULL, "invoiceId" TEXT NOT NULL, "amount" DECIMAL(14,2) NOT NULL, "method" TEXT NOT NULL, "reference" TEXT NOT NULL, "recordedBy" TEXT NOT NULL, "confirmedBy" TEXT, "confirmedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "NetworkPayment_pkey" PRIMARY KEY ("id"), CONSTRAINT "NetworkPayment_amount_chk" CHECK ("amount" > 0),
  CONSTRAINT "NetworkPayment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "NetworkInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "NetworkPayment_invoiceId_reference_key" ON "NetworkPayment"("invoiceId", "reference");

CREATE TABLE "NetworkDispute" (
  "id" TEXT NOT NULL, "invoiceId" TEXT NOT NULL, "raisedByOrgId" TEXT NOT NULL, "reasonCode" TEXT NOT NULL, "note" TEXT NOT NULL, "disputedAmount" DECIMAL(14,2) NOT NULL,
  "status" "DisputeStatus" NOT NULL DEFAULT 'OPEN', "creditAmount" DECIMAL(14,2), "resolution" TEXT, "resolvedBy" TEXT, "resolvedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "NetworkDispute_pkey" PRIMARY KEY ("id"), CONSTRAINT "NetworkDispute_amount_chk" CHECK ("disputedAmount" > 0),
  CONSTRAINT "NetworkDispute_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "NetworkInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "NetworkDispute_invoiceId_status_idx" ON "NetworkDispute"("invoiceId", "status");

ALTER TYPE "ReleaseChannel" ADD VALUE IF NOT EXISTS 'LAB_NETWORK';
