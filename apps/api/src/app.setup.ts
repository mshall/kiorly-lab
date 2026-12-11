import { INestApplication, ValidationPipe } from "@nestjs/common";
import { RejectNulBytesPipe } from "./common/reject-nul-bytes.pipe";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { raw as rawParser } from "express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { applyHttpHardening, swaggerEnabled } from "./common/http-hardening";
import { PrismaExceptionFilter } from "./common/prisma-exception.filter";
import { apiPrefix } from "./config/runtime-env";
import { apiStats } from "./modules/observability/process-stats";

/** Shared by main.ts and e2e tests so they boot identically. */
export function configureApp(app: INestApplication): void {
  applyHttpHardening(app); // security headers, no X-Powered-By, trust-proxy hops
  app.setGlobalPrefix(apiPrefix()); // API_PREFIX, default api/v1
  // ADR-085: process-local request statistics (count, 5xx, latency per route class); nothing identifying is kept
  app.use((req: { method: string; originalUrl?: string; url: string }, res: { statusCode: number; on: (e: string, f: () => void) => void }, next: () => void) => {
    const t0 = process.hrtime.bigint();
    res.on("finish", () => apiStats.record(req.method, req.originalUrl ?? req.url, res.statusCode, Number(process.hrtime.bigint() - t0) / 1e6));
    next();
  });
  // `req.rawBody` (HMAC verification: Kiorex/Clinic requests, flag.changed webhook) is filled by Nest because the app is created with `{ rawBody: true }`.
  // Kiorly Pay product callbacks (WS5) are verified over the exact bytes received, whatever the content-type header says: the platform's delivery sends
  // both `Content-Type` and `content-type`, which arrive as "application/json, application/json" and are not matched by the JSON parser (joint run, 4 Dec 2026)
  app.use(`/${apiPrefix().replace(/^\/+|\/+$/g, "")}/integration/v1/kiorly-pay/events`, rawParser({ type: () => true, limit: "256kb" }), (req: { body: unknown; rawBody?: Buffer }, _res: unknown, next: () => void) => { if (Buffer.isBuffer(req.body)) req.rawBody = req.body; next(); });
  (app as NestExpressApplication).useBodyParser("json", { limit: "5mb" });
  app.useGlobalPipes(new RejectNulBytesPipe(), new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new PrismaExceptionFilter());
  if (swaggerEnabled()) { // off in production unless SWAGGER_ENABLED=true
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle("Kiorly Lab API").setDescription("Kiorly Lab LIMS API (KX-07). Bearer JWT (Kiorly marketplace Account in production, dev login locally); HMAC for /integration/v1.").setVersion("1.0.0").addBearerAuth().build(),
    );
    SwaggerModule.setup("docs", app, doc);
  }
}
