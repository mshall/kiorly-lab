import { defineConfig, devices } from "@playwright/test";

/**
 * Lab programme staff screens (stage 2 web) on a PRIVATE stack: own database, API on 3296, Vite on 5296, synthetic data only. Nothing is deployed.
 *   psql ... -c 'create database lab_lx_e2e'; (in apps/api) DATABASE_URL=...lab_lx_e2e npx prisma7 migrate deploy
 *   npx playwright test -c playwright.lx.config.ts
 */
const API_PORT = process.env.LX_E2E_API_PORT ?? "3296", WEB_PORT = process.env.LX_E2E_WEB_PORT ?? "5296";
const DB = process.env.LX_E2E_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5433/lab_lx_e2e?schema=public";
process.env.LAB_API_ORIGIN = `http://127.0.0.1:${API_PORT}`; process.env.LAB_WEB_PORT = WEB_PORT;
export default defineConfig({
  testDir: "./e2e", testMatch: /lx-.*\.spec\.ts/, timeout: 180_000, expect: { timeout: 15_000 }, retries: 0, workers: 1, reporter: [["list"]], outputDir: "./test-results/lx",
  use: { baseURL: `http://127.0.0.1:${WEB_PORT}`, channel: "chrome", trace: "retain-on-failure", locale: "en" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], channel: "chrome" } }],
  webServer: [
    { command: "npm run build && node dist/main.js", cwd: "../api", url: `http://127.0.0.1:${API_PORT}/api/v1/health/live`, reuseExistingServer: false, timeout: 240_000,
      env: { PORT: API_PORT, LISTEN_HOST: "127.0.0.1", TIMERS_ENABLED: "false", JOBS_ENABLED: "false", NODE_ENV: "development", DATABASE_URL: DB, REPORT_VERIFY_RATE_PER_MINUTE: "600" } },
    { command: "npx vite --bypass-lock", url: `http://127.0.0.1:${WEB_PORT}`, reuseExistingServer: false, timeout: 60_000 },
  ],
});
