import { defineConfig } from "@playwright/test";

/**
 * Kiorly Pay threat 5: the production build served by `vite preview` on a private port, API answered by route fixtures, so nothing else is needed.
 *   npm run build && npm run test:e2e:csp
 */
export default defineConfig({
  testDir: "./e2e/csp",
  timeout: 60_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://127.0.0.1:5421", locale: "en", trace: "retain-on-failure" },
  webServer: { command: "npx vite preview --port 5421 --strictPort --host 127.0.0.1", url: "http://127.0.0.1:5421", reuseExistingServer: false, timeout: 60_000 },
});
