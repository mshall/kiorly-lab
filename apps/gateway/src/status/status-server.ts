import { createServer, type Server } from "node:http";

export type StatusProvider = () => Record<string, unknown>;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

export class NonLoopbackError extends Error {
  constructor(host: string) { super(`status page must bind to loopback, not "${host}"`); this.name = "NonLoopbackError"; }
}

/**
 * Local status page. Loopback only: the constructor refuses any other bind address, and requests whose Host header is not loopback are refused
 * (DNS-rebinding defence). Output has counts and states only: no patient data, no specimen ids, no payloads, no credentials.
 */
export class StatusServer {
  private server: Server | undefined;
  private readonly o: { host?: string; port: number; provider: StatusProvider };
  constructor(o: { host?: string; port: number; provider: StatusProvider }) {
    this.o = o;
    if (!LOOPBACK_HOSTS.has(o.host ?? "127.0.0.1")) throw new NonLoopbackError(o.host ?? "");
  }
  get port(): number { const a = this.server?.address(); return a && typeof a === "object" ? a.port : this.o.port; }

  start(): Promise<void> {
    this.server = createServer((req, res) => {
      const host = (req.headers.host ?? "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
      if (!LOOPBACK_HOSTS.has(host) || req.method !== "GET") { res.writeHead(403).end("forbidden"); return; }
      const path = (req.url ?? "/").split("?")[0];
      const s = this.o.provider();
      if (path === "/healthz") { res.writeHead(200, { "content-type": "text/plain" }).end("ok"); return; }
      if (path === "/status.json") { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(s)); return; }
      if (path === "/") { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" }).end(renderHtml(s)); return; }
      res.writeHead(404).end("not found");
    });
    return new Promise((resolve, reject) => { this.server!.once("error", reject); this.server!.listen(this.o.port, this.o.host ?? "127.0.0.1", () => resolve()); });
  }
  stop(): Promise<void> { return new Promise((r) => (this.server ? this.server.close(() => r()) : r())); }
}

const esc = (v: unknown) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

export function renderHtml(s: Record<string, unknown>): string {
  const banner = typeof s.attention === "string" && s.attention ? `<p class="warn">${esc(s.attention)}</p>` : "";
  const rows = Object.entries(s).filter(([k]) => k !== "attention").map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(typeof v === "object" ? JSON.stringify(v) : v)}</td></tr>`).join("");
  return `<!doctype html><meta charset="utf-8"><title>Kiorly Lab Gateway</title><meta http-equiv="refresh" content="10"><style>body{font:15px system-ui;margin:2rem;max-width:60rem}th{text-align:left;padding:.25rem 1rem .25rem 0;vertical-align:top}.warn{background:#fff3cd;border:1px solid #e0a800;padding:.75rem;border-radius:6px}</style><h1>Kiorly Lab Gateway</h1>${banner}<table>${rows}</table><p>Counts and states only. No patient data is shown on this page.</p>`;
}
