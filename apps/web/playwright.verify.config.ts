import { defineConfig, devices } from "@playwright/test";

/**
 * Public /verify page (ADR-064/066) on a PRIVATE stack (own database, API on 3295, Vite on 5295), synthetic data only. Nothing is deployed.
 *   psql ... -c 'create database lab_verify_e2e'; (in apps/api) DATABASE_URL=...lab_verify_e2e npx prisma7 migrate deploy
 *   npx playwright test -c playwright.verify.config.ts
 */
const API_PORT = process.env.VERIFY_E2E_API_PORT ?? "3295", WEB_PORT = process.env.VERIFY_E2E_WEB_PORT ?? "5295";
const DB = process.env.VERIFY_E2E_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5433/lab_verify_e2e?schema=public";
process.env.LAB_API_ORIGIN = `http://127.0.0.1:${API_PORT}`; process.env.LAB_WEB_PORT = WEB_PORT;
export default defineConfig({
  testDir: "./e2e", testMatch: /verify\.spec\.ts/, timeout: 120_000, expect: { timeout: 15_000 }, retries: 0, workers: 1, reporter: [["list"]], outputDir: "./test-results/verify",
  use: { baseURL: `http://127.0.0.1:${WEB_PORT}`, channel: "chrome", trace: "retain-on-failure", locale: "en" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], channel: "chrome" } }],
  webServer: [
    { command: "npm run build && node dist/main.js", cwd: "../api", url: `http://127.0.0.1:${API_PORT}/api/v1/health/live`, reuseExistingServer: false, timeout: 180_000,
      env: { PORT: API_PORT, LISTEN_HOST: "127.0.0.1", TIMERS_ENABLED: "false", JOBS_ENABLED: "false", NODE_ENV: "development", DATABASE_URL: DB, REPORT_VERIFY_RATE_PER_MINUTE: "600" } },
    { command: "npx vite", url: `http://127.0.0.1:${WEB_PORT}`, reuseExistingServer: false, timeout: 60_000 },
  ],
});
