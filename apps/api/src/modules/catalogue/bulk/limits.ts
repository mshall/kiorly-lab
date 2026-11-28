import { HttpException } from "@nestjs/common";
import { PgRateLimiter, type RawSql } from "../../../common/pg-rate-limit";
import type { PrismaService } from "../../../prisma/prisma.service";

/** Per lab (never global) throttles for the destructive and heavy catalogue actions, counted in Postgres so they hold across API instances. Override for tests with CATALOGUE_RATE_SCALE (multiplier). */
export const CATALOGUE_LIMITS = {
  reset: { limit: 3, windowMs: 3_600_000 },
  undo: { limit: 6, windowMs: 3_600_000 },
  upload: { limit: 20, windowMs: 3_600_000 },
  preview: { limit: 60, windowMs: 3_600_000 },
  apply: { limit: 10, windowMs: 3_600_000 },
  backup: { limit: 20, windowMs: 3_600_000 },
} as const;
export type LimitKind = keyof typeof CATALOGUE_LIMITS;

let limiter: PgRateLimiter | undefined;
export async function catalogueLimit(prisma: PrismaService, orgId: string, kind: LimitKind): Promise<void> {
  limiter ??= new PgRateLimiter(prisma as unknown as RawSql);
  const cfg = CATALOGUE_LIMITS[kind];
  const scale = Number(process.env.CATALOGUE_RATE_SCALE) || 1;
  const r = await limiter.hit(`catalogue:${kind}:${orgId}`, Math.max(1, Math.round(cfg.limit * scale)), cfg.windowMs);
  if (!r.ok) throw new HttpException({ statusCode: 429, code: "RATE_LIMITED", message: "Too many requests for this action, try again later", retryAfterSec: r.retryAfterSec, action: kind }, 429);
}
