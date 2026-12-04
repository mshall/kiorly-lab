import { execSync } from "node:child_process";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import type { Plugin } from "vite";

const API = process.env.LAB_API_ORIGIN ?? "http://127.0.0.1:3200";

/** Build id of this bundle: CI commit sha, else VITE_BUILD_ID, else the git short sha, else a dev stamp (dev stamps never show the "new version" banner). */
function resolveBuildId(): string {
  const fromEnv = (process.env.GITHUB_SHA || process.env.VITE_BUILD_ID || "").trim();
  if (fromEnv) return fromEnv.slice(0, 40);
  try { return execSync("git rev-parse --short=12 HEAD", { encoding: "utf8", cwd: import.meta.dirname, stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return `dev-${Date.now()}`; }
}
const buildId = resolveBuildId();
const builtAt = new Date().toISOString();
/** Emits /build-id.json beside index.html: served no-cache (see scripts/sync-static-site.sh and the CDN behaviour), polled by the "new version" banner. */
const buildIdMarker: Plugin = { name: "kx-build-id-marker", apply: "build", generateBundle() { this.emitFile({ type: "asset", fileName: "build-id.json", source: `${JSON.stringify({ buildId, builtAt })}\n` }); } };

/** Kiorly Pay threat 5: the document's Content-Security-Policy, with the hash of each inline script, written into the built index.html (scripts/csp.mjs). Not in dev. */
const contentSecurityPolicy: Plugin = { name: "kx-csp", apply: "build", enforce: "post", transformIndexHtml: { order: "post", handler: async (html: string) => (await import("./scripts/csp.mjs")).withCsp(html, process.env) } };

export default defineConfig({
  define: { "import.meta.env.VITE_BUILD_ID": JSON.stringify(buildId) },
  plugins: [react(), buildIdMarker, contentSecurityPolicy],
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  server: { host: "127.0.0.1", port: Number(process.env.LAB_WEB_PORT ?? 5193), strictPort: true, proxy: { "/api": { target: API, changeOrigin: true } } },
  preview: { host: "127.0.0.1", port: Number(process.env.LAB_WEB_PORT ?? 5193), strictPort: true, proxy: { "/api": { target: API, changeOrigin: true } } },
});
