-- E31: optional idempotency key on refunds (additive; NULLs are allowed many times, a given key once per organisation).
ALTER TABLE "Refund" ADD COLUMN "idempotencyKey" TEXT;
CREATE UNIQUE INDEX "Refund_orgId_idempotencyKey_key" ON "Refund"("orgId", "idempotencyKey");
