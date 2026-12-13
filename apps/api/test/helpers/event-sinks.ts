import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { verifyKiorlyRequest, verifyWebhook } from "@kiorly/contracts";

/**
 * G-P0-01 consumer fixtures (synthetic, local HTTP only). `clinic` verifies the Kiorly request signature the Clinic's marketplace guard checks; `kiorex`
 * verifies the partner webhook signature. Each applies an event id once (at-least-once delivery, consumer de-dup) and keeps the newest report version per order.
 */
export interface Received { eventId: string; type: string; data: any; target?: string; envelope: any }
/** Consumer fixture: verifies the signature like the real receiver, applies each event id once, keeps the newest report version per order. */
export function consumer(kind: "clinic" | "kiorex", secret: () => string) {
  const applied: Received[] = [];
  const seen = new Set<string>();
  const state = new Map<string, { reportId: string; version: number; superseded: string[]; revoked: string[]; values?: { reportId: string; version: number; items: any[] } }>();
  let failNext = 0;
  let alwaysFail = false;
  let requests = 0;
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      requests++;
      const body = Buffer.concat(chunks).toString("utf8");
      const headers = req.headers as Record<string, string>;
      if (alwaysFail || failNext > 0) { if (failNext > 0) failNext--; res.writeHead(503).end(); return; }
      const ok = kind === "clinic"
        ? verifyKiorlyRequest({ headers, method: req.method ?? "POST", path: req.url ?? "/", body, secret: secret() }).ok
        : verifyWebhook({ secret: secret(), body, timestamp: headers["x-kiorly-timestamp"], signature: headers["x-kiorly-signature"] }).ok;
      if (!ok) { res.writeHead(401).end(); return; }
      const env = JSON.parse(body) as { eventId: string; type: string; data: any; target?: string };
      if (seen.has(env.eventId)) { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ duplicate: true })); return; }
      seen.add(env.eventId);
      applied.push({ eventId: env.eventId, type: env.type, data: env.data, target: env.target, envelope: env });
      const key = env.data?.orderId;
      if (key) {
        const s = state.get(key) ?? { reportId: "", version: 0, superseded: [], revoked: [] };
        if ((env.type === "LabResultReleased" || env.type === "LabReportCorrected") && env.data.reportVersion > s.version) {
          if (s.reportId && s.reportId !== env.data.reportId) s.superseded.push(s.reportId);
          s.reportId = env.data.reportId; s.version = env.data.reportVersion;
        }
        if (env.type === "LabReportRevoked") s.revoked.push(env.data.reportId);
        // G-XP-05: structured values of a newer version replace the older ones (a correction supersedes the values, never adds to them)
        if (env.type === "LabStructuredResultsShared" && env.data.reportVersion > (s.values?.version ?? 0)) s.values = { reportId: env.data.reportId, version: env.data.reportVersion, items: env.data.items };
        state.set(key, s);
      }
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ applied: true }));
    });
  });
  return {
    applied, state, server,
    get requests() { return requests; },
    failNext(n: number) { failNext = n; },
    setAlwaysFail(v: boolean) { alwaysFail = v; },
    reset() { applied.length = 0; seen.clear(); state.clear(); failNext = 0; alwaysFail = false; requests = 0; },
    async listen() { await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); return `http://127.0.0.1:${(server.address() as AddressInfo).port}`; },
  };
}

