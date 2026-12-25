import { defineConfig, devices } from "@playwright/test";

/**
 * Reference tests (LOINC) in the Lab (ADR-063): a PRIVATE stack (own database, API on 3293, Vite on 5293) plus a fake signed feed on 4293 (TEST data only).
 *   createdb refcat_lab_e2e; (in apps/api) TEST_DATABASE_URL=... DATABASE_URL=... npx prisma7 migrate deploy
 *   npx playwright test -c playwright.reference.config.ts
 */
const API_PORT = process.env.REF_E2E_API_PORT ?? "3293", WEB_PORT = process.env.REF_E2E_WEB_PORT ?? "5293", FEED_PORT = process.env.REF_E2E_FEED_PORT ?? "4293";
const DB = process.env.REF_E2E_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5433/refcat_lab_e2e?schema=public";
process.env.LAB_API_ORIGIN = `http://127.0.0.1:${API_PORT}`; process.env.LAB_WEB_PORT = WEB_PORT; process.env.REF_E2E_FEED_PORT = FEED_PORT;
export default defineConfig({
  testDir: "./e2e", testMatch: /reference-tests\.spec\.ts/, timeout: 120_000, expect: { timeout: 15_000 }, retries: 0, workers: 1, reporter: [["list"]], outputDir: "./test-results/reference-tests",
  use: { baseURL: `http://127.0.0.1:${WEB_PORT}`, channel: "chrome", trace: "retain-on-failure", locale: "en" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], channel: "chrome" } }],
  webServer: [
    { command: "npm run build && node dist/main.js", cwd: "../api", url: `http://127.0.0.1:${API_PORT}/api/v1/health/live`, reuseExistingServer: false, timeout: 180_000,
      env: { PORT: API_PORT, LISTEN_HOST: "127.0.0.1", TIMERS_ENABLED: "false", JOBS_ENABLED: "false", NODE_ENV: "development", DATABASE_URL: DB, KIORLY_REFERENCE_FEED_URL: `http://127.0.0.1:${FEED_PORT}/api/v1/reference/v1`, KIORLY_PRODUCT_KEY: "ff_test_key", KIORLY_PRODUCT_SECRET: "ff_test_secret_0123456789abcdef" } },
    { command: "npx vite", url: `http://127.0.0.1:${WEB_PORT}`, reuseExistingServer: false, timeout: 60_000 },
  ],
});
