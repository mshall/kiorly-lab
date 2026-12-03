-- Kiorly Pay WS5 (additive): the route a pay link was created on. Existing rows stay null (before WS5) and keep their provider references.
ALTER TABLE "PayLink" ADD COLUMN "route" TEXT;
ALTER TABLE "PayLink" ADD CONSTRAINT "PayLink_route_check" CHECK ("route" IS NULL OR "route" IN ('MOCK', 'KIORLY_PAY'));
