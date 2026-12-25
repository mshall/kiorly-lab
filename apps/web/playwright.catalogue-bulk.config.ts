import { defineConfig, devices } from "@playwright/test";

/**
 * Catalogue reset and import (CSV / Excel) in the Lab: a PRIVATE stack (own database, API on 3294, Vite on 5294), synthetic data only.
 *   createdb lab_catreset_e2e; (in apps/api) DATABASE_URL=... npx prisma7 migrate deploy
 *   npx playwright test -c playwright.catalogue-bulk.config.ts
 */
const API_PORT = process.env.CATBULK_E2E_API_PORT ?? "3294", WEB_PORT = process.env.CATBULK_E2E_WEB_PORT ?? "5294";
const DB = process.env.CATBULK_E2E_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5433/lab_catreset_e2e?schema=public";
process.env.LAB_API_ORIGIN = `http://127.0.0.1:${API_PORT}`; process.env.LAB_WEB_PORT = WEB_PORT;
export default defineConfig({
  testDir: "./e2e", testMatch: /catalogue-bulk\.spec\.ts/, timeout: 120_000, expect: { timeout: 15_000 }, retries: 0, workers: 1, reporter: [["list"]], outputDir: "./test-results/catalogue-bulk",
  use: { baseURL: `http://127.0.0.1:${WEB_PORT}`, channel: "chrome", trace: "retain-on-failure", locale: "en", acceptDownloads: true },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], channel: "chrome" } }],
  webServer: [
    { command: "npm run build && node dist/main.js", cwd: "../api", url: `http://127.0.0.1:${API_PORT}/api/v1/health/live`, reuseExistingServer: false, timeout: 180_000,
      env: { PORT: API_PORT, LISTEN_HOST: "127.0.0.1", TIMERS_ENABLED: "false", JOBS_ENABLED: "false", NODE_ENV: "development", DATABASE_URL: DB, CATALOGUE_RATE_SCALE: "50" } },
    { command: "npx vite", url: `http://127.0.0.1:${WEB_PORT}`, reuseExistingServer: false, timeout: 60_000 },
  ],
});
