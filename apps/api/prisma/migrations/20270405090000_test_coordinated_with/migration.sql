-- additive: lab-declared coordinated tests for the Kiorex test listing (contracts 1.18.0)
ALTER TABLE "TestDefinition" ADD COLUMN "coordinatedWith" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
