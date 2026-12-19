import { ForbiddenException, Inject, Injectable, Logger, BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { signKiorlyRequest } from "@kiorly/contracts";
import { QUERY_SIGNATURE_HEADER, assertStatementUrl, signStatementQuery, statementSigningSecret, statementWireHeaders } from "./commission-statement-signing";
import type { AuthUser } from "../../auth/auth.types";
import { open } from "../../common/secret-box";
import { appConfig } from "../../config/app-config";
import { PrismaService } from "../../prisma/prisma.service";
import { CommissionRateService, RATE_ROLES } from "./commission-rate.service";
import { normalizeStatement, periodRange, type StatementView } from "./commission-statement";
import { renderStatementHtml } from "./statement-html";
import { kiorlyEnv } from "../../common/env-compat";
import { guardedFetch } from "../../common/outbound-breaker";

/**
 * COM-3: the settlement statement of one period, the same figures Kiorly finance sees for this organisation (read only). Kiorly pays providers by bank transfer only and never holds or pays cash; the Kiorly fee is netted at settlement.
 * Roles are the ones that already see the commission rate (owner, lab director, branch manager, finance). With `KIORLY_MODE=real` the statement is fetched from the Kiorly statement API with the partner request HMAC
 * (client key and secret of the organisation's integration client; the organisation is named in `X-Kiorly-Org-Ref`); in mock mode nothing is invented: the answer is 503 `STATEMENT_NOT_CONNECTED`.
 */
@Injectable()
export class CommissionStatementService {
  private readonly log = new Logger(CommissionStatementService.name);
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(CommissionRateService) private readonly rates: CommissionRateService) {}

  private need(user: AuthUser) { if (!RATE_ROLES.has(user.role)) throw new ForbiddenException("The commission statement is visible to owners, lab directors, branch managers and finance"); }

  private async target(orgId: string): Promise<{ base: string; secret: string; clientKey: string } | null> {
    const c = await this.prisma.integrationClient.findFirst({ where: { orgId, source: "KIOREX_BOOKING", active: true }, orderBy: { createdAt: "asc" } });
    const secret = c?.webhookSecretEnc ? open(c.webhookSecretEnc) : appConfig.kiorexWebhookSecret();
    const base = (c?.kiorexBaseUrl ?? kiorlyEnv(process.env, "API_BASE_URL") ?? new URL(appConfig.kiorexWebhookUrl()).origin)?.replace(/\/+$/, "").replace(/\/api\/v1$/, "");
    if (!c?.key || !secret || !base) return null;
    return { base, secret, clientKey: c.key };
  }

  private async fetchKiorly(orgId: string, tail: string, r: { from: Date; to: Date }, accept: string): Promise<Response> {
    if (appConfig.kiorexMode() !== "real") throw new ServiceUnavailableException({ code: "STATEMENT_NOT_CONNECTED", message: "The Kiorly statement is not connected in this environment" });
    const ref = await this.rates.kiorexOrgRef(orgId); const t = await this.target(orgId);
    if (!ref || !t) throw new ServiceUnavailableException({ code: "STATEMENT_NOT_CONNECTED", message: "The Kiorly statement is not connected yet" });
    const url = new URL(`${t.base}/api/v1/partner/commissions/settlement-statement${tail}`);
    url.searchParams.set("from", r.from.toISOString()); url.searchParams.set("to", r.to.toISOString());
    // the signature covers the full path without the query, exactly as the partner endpoints of Kiorly verify it
    const secret = statementSigningSecret(t.secret); // per-organisation secret when configured, else the registered one
    const signed = signKiorlyRequest({ clientKey: t.clientKey, clientSecret: secret, method: "GET", path: url.pathname, body: "" });
    // the query string is signed separately with the request's own timestamp and nonce (X-Kiorly-Query-Signature)
    const querySignature = signStatementQuery(secret, { timestamp: signed.timestamp, nonce: signed.nonce, method: "GET", path: url.pathname, query: url.searchParams });
    try {
      assertStatementUrl(url);
      // redirect "error": a redirect would carry the signed headers to another host, so it fails closed instead of being followed
      const res = await guardedFetch("marketplace.statement", url, { redirect: "error", headers: { ...statementWireHeaders(signed.headers as Record<string, string>), [QUERY_SIGNATURE_HEADER]: querySignature, "x-kiorly-org-ref": ref, accept }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new ServiceUnavailableException({ code: "STATEMENT_UNAVAILABLE", message: `Kiorly answered ${res.status}` });
      return res;
    } catch (e) {
      if (e instanceof ServiceUnavailableException) throw e;
      this.log.warn(`statement fetch failed: ${e instanceof Error ? e.message : String(e)}`);
      throw new ServiceUnavailableException({ code: "STATEMENT_UNAVAILABLE", message: "The Kiorly statement could not be reached" });
    }
  }

  async statement(user: AuthUser, period?: string): Promise<StatementView & { period: StatementView["period"] & { key: string }; feesSource: "KIOREX" | null }> {
    this.need(user);
    const r = periodRange(period); if (!r) throw new BadRequestException("period must be YYYY-MM");
    const ref = (await this.rates.kiorexOrgRef(user.orgId)) ?? user.orgId;
    const body = await (await this.fetchKiorly(user.orgId, "", r, "application/json")).json().catch(() => null);
    const v = normalizeStatement(body, { orgRef: ref, from: r.from, to: r.to });
    if (!v) throw new ServiceUnavailableException({ code: "STATEMENT_UNAVAILABLE", message: "Kiorly sent an unreadable statement" });
    await this.prisma.auditLog.create({ data: { orgId: user.orgId, action: "kiorex.commission_statement.viewed", entityType: "KiorlyCommissionStatement", entityId: r.key, meta: { by: user.staffId } } as never }).catch(() => undefined);
    // Lab keeps no marketplace fee ledger of its own: fees appear only when Kiorly sends the figure (never estimated here)
    const feesSource: "KIOREX" | null = v.deductions.feesMinor === null ? null : "KIOREX";
    return { ...v, orgRef: ref, period: { ...v.period, key: r.key }, feesSource };
  }

  /** Printable statement (HTML with print CSS; the browser prints it or saves it as PDF), audited like the CSV export. */
  async printHtml(user: AuthUser, period: string, o: { lang?: string; print?: boolean } = {}): Promise<string> {
    const s = await this.statement(user, period);
    const tenant = await this.prisma.tenant.findUnique({ where: { id: user.orgId }, select: { name: true } });
    await this.prisma.auditLog.create({ data: { orgId: user.orgId, action: "kiorex.commission_statement.printed", entityType: "KiorlyCommissionStatement", entityId: s.period.key, meta: { by: user.staffId } } as never }).catch(() => undefined);
    return renderStatementHtml({ product: "LAB", lang: o.lang === "en" || o.lang === "fr" || o.lang === "es" ? "en" : "ar" /* financial: fr/es held, English source */, periodKey: s.period.key, organisation: tenant?.name ?? s.orgRef, statement: s, autoPrint: o.print });
  }

  async exportCsv(user: AuthUser, period: string) {
    this.need(user);
    const r = periodRange(period); if (!r) throw new BadRequestException("period must be YYYY-MM");
    const res = await this.fetchKiorly(user.orgId, "/export", r, "text/csv");
    const body = await res.text();
    await this.prisma.auditLog.create({ data: { orgId: user.orgId, action: "kiorex.commission_statement.exported", entityType: "KiorlyCommissionStatement", entityId: r.key, meta: { by: user.staffId, rows: Math.max(0, body.split(/\r?\n/).filter(Boolean).length - 1) } } as never }).catch(() => undefined);
    return { filename: `settlement-${r.key}.csv`, body: body.startsWith("﻿") ? body : `﻿${body}` };
  }
}
