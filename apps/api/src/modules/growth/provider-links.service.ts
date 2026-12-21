import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, type ProviderReferralLink, type ReferralLinkChannelKind, type ReferralLinkOwnerScope, type ReferralLinkStatus } from "../../generated/prisma/client";
import { AuditService } from "../../audit/audit.service";
import type { AuthUser } from "../../auth/auth.types";
import { FeatureFlagsService } from "../../feature-flags/feature-flags.service";
import { OutboxService } from "../../outbox/outbox.service";
import { PrismaService } from "../../prisma/prisma.service";
import { canGrowth, growthLevel, type GrowthAction } from "./growth-access";
import { growthLimitsFor } from "./growth-plan-limits";
import { generateLinkCode, normalizeLinkCode } from "./link-code";
import { bumpLinkCounter, utcDay } from "./link-counters";
import { isMarketplaceConnected } from "./kiorly-connection";
import { effectiveTags, sanitizeLinkTags } from "./link-tags";
import { REFERRAL_LINK_CREATED, REFERRAL_LINK_REVOKED, linkEventData, toReferralLinkRecord, type ReferralLinkRecord } from "./link-registry";
import { signLinkTouch } from "./link-touch";
import { shortUrl } from "./link-urls";
import { renderPosterHtml, type PosterKind, type PosterLang, type PosterSize } from "./poster-html";
import { qrPng, qrSvg } from "./qr-svg";
import { GROWTH_FLAG } from "./growth-flag.guard";

const err = (E: new (b: object) => Error, code: string, message: string, extra: object = {}) => new E({ code, message, ...extra });
const badRequest = (code: string, message: string, extra?: object) => err(BadRequestException, code, message, extra);
const conflict = (code: string, message: string, extra?: object) => err(ConflictException, code, message, extra);
const forbidden = (code: string, message: string, extra?: object) => err(ForbiddenException, code, message, extra);
const notFound = (what: string) => new NotFoundException({ code: "NOT_FOUND", message: `${what} not found` });

export { GROWTH_FLAG } from "./growth-flag.guard";
export const GROWTH_ERROR = {
  LINK_INVALID: "GROWTH_LINK_INVALID",
  LINK_LIMIT: "GROWTH_LINK_LIMIT_REACHED",
  LINK_REVOKED: "GROWTH_LINK_REVOKED",
  FORBIDDEN: "GROWTH_FORBIDDEN",
  SCOPE_FORBIDDEN: "GROWTH_SCOPE_FORBIDDEN",
  NOT_CONNECTED: "KIORLY_NOT_CONNECTED",
} as const;

export interface CreateLinkBody { ownerScope?: string; channelKind?: string; label?: string; labId?: string; tags?: unknown }
export interface UpdateLinkBody { label?: string; status?: string; channelKind?: string; tags?: unknown }

const SCOPES = new Set<string>(["ORG", "BRANCH", "DESK"]);
const CHANNELS = new Set<string>(["WEB_LINK", "QR_POSTER", "QR_DESK", "SOCIAL", "SMS", "WHATSAPP_SHARE", "EMAIL_SIG", "GOOGLE_PROFILE"]);
const cleanText = (s: string) => s.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim();

export type LinkTotals = { visits: number; orders: number; completed: number };
export type LinkDto = {
  id: string; code: string; label: string; ownerScope: ReferralLinkOwnerScope; channelKind: ReferralLinkChannelKind; status: ReferralLinkStatus;
  labId: string | null; labName: string | null; tags: Record<string, string>; shortUrl: string; createdAt: string; revokedAt: string | null; last30: LinkTotals;
};

/** Link management for Kiorly Lab (GRW-P4-B1): CRUD and lifecycle (ORG, BRANCH, DESK scopes), QR, printable cards, daily counters, registry events. */
@Injectable()
export class ProviderLinksService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(FeatureFlagsService) private readonly flags: FeatureFlagsService,
  ) {}

  /** Role gate. A user without the action gets 403 GROWTH_FORBIDDEN. */
  assert(user: AuthUser, action: GrowthAction): string {
    if (!canGrowth(user.role, action)) throw forbidden(GROWTH_ERROR.FORBIDDEN, "Your role cannot do this in Growth");
    return user.orgId;
  }

  /** Every Growth route needs a Kiorly-connected lab (links hand off to Kiorly): 403 KIORLY_NOT_CONNECTED otherwise. */
  async assertConnected(orgId: string): Promise<void> {
    if (!(await isMarketplaceConnected(this.prisma, orgId))) throw forbidden(GROWTH_ERROR.NOT_CONNECTED, "Connect this lab to Kiorly to use Growth links");
  }

  /** A site-scoped user (labIds not empty) may only see org-wide links and links of their own labs. */
  private scopeWhere(user: AuthUser): Prisma.ProviderReferralLinkWhereInput {
    const where: Prisma.ProviderReferralLinkWhereInput = { orgId: user.orgId };
    if (user.labIds.length) where.OR = [{ ownerScope: "ORG" }, { branchRef: { in: user.labIds } }];
    return where;
  }

  private async loadLink(user: AuthUser, id: string, action: GrowthAction): Promise<ProviderReferralLink> {
    this.assert(user, action);
    const row = await this.prisma.providerReferralLink.findFirst({ where: { AND: [{ id }, this.scopeWhere(user)] } });
    if (!row) throw notFound("Link"); // same answer for another organisation's id and for a lab the user cannot see (no existence leak)
    if (action !== "view" && user.labIds.length && row.ownerScope === "ORG") throw forbidden(GROWTH_ERROR.SCOPE_FORBIDDEN, "Only head office can change organisation-wide links");
    return row;
  }

  async access(user: AuthUser) {
    const orgId = user.orgId;
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId }, select: { edition: true } });
    const limits = growthLimitsFor(t.edition);
    const used = await this.prisma.providerReferralLink.count({ where: { orgId, status: { not: "REVOKED" } } });
    return {
      level: growthLevel(user.role),
      connected: await isMarketplaceConnected(this.prisma, orgId),
      siteScoped: user.labIds.length > 0,
      can: { view: canGrowth(user.role, "view"), create: canGrowth(user.role, "create"), update: canGrowth(user.role, "update"), revoke: canGrowth(user.role, "revoke") },
      plan: { key: t.edition, ...limits, linksUsed: used },
    };
  }

  // ---------------------------------------------------------------- links

  async list(user: AuthUser, q: { status?: string } = {}): Promise<{ items: LinkDto[] }> {
    this.assert(user, "view");
    await this.assertConnected(user.orgId);
    const where = this.scopeWhere(user);
    if (q.status && ["ACTIVE", "PAUSED", "REVOKED"].includes(q.status)) where.status = q.status as ReferralLinkStatus;
    const rows = await this.prisma.providerReferralLink.findMany({ where, orderBy: { createdAt: "desc" }, take: 500 });
    return { items: await this.toDtos(user.orgId, rows) };
  }

  async toDtos(orgId: string, rows: ProviderReferralLink[]): Promise<LinkDto[]> {
    if (!rows.length) return [];
    const since = utcDay(new Date(Date.now() - 29 * 86_400_000));
    const [sums, branches] = await Promise.all([
      this.prisma.providerReferralLinkDaily.groupBy({ by: ["linkId"], where: { orgId, linkId: { in: rows.map((r) => r.id) }, date: { gte: since } }, _sum: { visits: true, orders: true, completed: true } }),
      this.prisma.lab.findMany({ where: { orgId, id: { in: [...new Set(rows.map((r) => r.branchRef).filter((x): x is string => Boolean(x)))] } }, select: { id: true, name: true } }),
    ]);
    const sumBy = new Map(sums.map((s) => [s.linkId, s._sum]));
    const branchBy = new Map(branches.map((b) => [b.id, b.name]));
    return rows.map((r) => {
      const s = sumBy.get(r.id);
      return {
        id: r.id, code: r.code, label: r.label, ownerScope: r.ownerScope, channelKind: r.channelKind, status: r.status,
        labId: r.branchRef, labName: r.branchRef ? branchBy.get(r.branchRef) ?? null : null,
        tags: effectiveTags(r.channelKind, r.tags) as Record<string, string>, shortUrl: shortUrl(r.code),
        createdAt: r.createdAt.toISOString(), revokedAt: r.revokedAt?.toISOString() ?? null,
        last30: { visits: s?.visits ?? 0, orders: s?.orders ?? 0, completed: s?.completed ?? 0 },
      };
    });
  }

  async create(user: AuthUser, body: CreateLinkBody): Promise<LinkDto> {
    const orgId = this.assert(user, "create");
    await this.assertConnected(orgId);
    const label = cleanText(String(body.label ?? ""));
    if (label.length < 2 || label.length > 80) throw badRequest(GROWTH_ERROR.LINK_INVALID, "label must be 2 to 80 characters");
    const ownerScope = String(body.ownerScope ?? "ORG");
    if (!SCOPES.has(ownerScope)) throw badRequest(GROWTH_ERROR.LINK_INVALID, "Unknown ownerScope");
    const channelKind = String(body.channelKind ?? (ownerScope === "DESK" ? "QR_DESK" : "WEB_LINK"));
    if (!CHANNELS.has(channelKind)) throw badRequest(GROWTH_ERROR.LINK_INVALID, "Unknown channelKind");
    const tags = sanitizeLinkTags(body.tags);
    if (!tags.ok) throw badRequest(GROWTH_ERROR.LINK_INVALID, `Invalid tag ${tags.key}`, { field: tags.key });

    let branchRef: string | null = null;
    if (ownerScope === "ORG") {
      if (user.labIds.length) throw forbidden(GROWTH_ERROR.SCOPE_FORBIDDEN, "Only head office can create organisation-wide links");
    } else {
      const wanted = body.labId ?? (user.labIds.length === 1 ? user.labIds[0] : undefined);
      if (!wanted) throw badRequest(GROWTH_ERROR.LINK_INVALID, "labId is required for a site or desk link");
      if (user.labIds.length && !user.labIds.includes(wanted)) throw forbidden(GROWTH_ERROR.SCOPE_FORBIDDEN, "You can only create links for your own lab");
      const lab = await this.prisma.lab.findFirst({ where: { id: wanted, orgId }, select: { id: true } });
      if (!lab) throw notFound("Lab");
      branchRef = lab.id;
    }

    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: orgId }, select: { edition: true, marketCode: true } });
    const limits = growthLimitsFor(t.edition);
    const used = await this.prisma.providerReferralLink.count({ where: { orgId, status: { not: "REVOKED" } } });
    if (used >= limits.maxActiveLinks) throw conflict(GROWTH_ERROR.LINK_LIMIT, "Your plan's link limit is reached. Revoke a link you no longer use or upgrade.", { limit: limits.maxActiveLinks, plan: t.edition });

    const emit = this.flags.evaluateEntitlement(GROWTH_FLAG, { orgId, market: t.marketCode }).enabled; // flag-gated registry emission (a connected organisation is already required above)
    let created: ProviderReferralLink | null = null;
    for (let attempt = 0; attempt < 8 && !created; attempt += 1) {
      try {
        created = await this.prisma.$transaction(async (tx) => {
          const link = await tx.providerReferralLink.create({
            data: { orgId, branchRef, ownerScope: ownerScope as ReferralLinkOwnerScope, channelKind: channelKind as ReferralLinkChannelKind, code: generateLinkCode(), label, tags: (tags.tags ?? undefined) as Prisma.InputJsonValue | undefined, createdBy: user.staffId },
          });
          if (emit) await this.outbox.enqueue({ orgId, type: REFERRAL_LINK_CREATED, aggregateType: "ProviderReferralLink", aggregateId: link.id, data: linkEventData(REFERRAL_LINK_CREATED, link), eventId: `evt_link_created_${link.id}` }, tx);
          await this.audit.record({ orgId, actorId: user.staffId, action: "growth.link.created", entityType: "ProviderReferralLink", entityId: link.id, meta: { code: link.code, ownerScope, channelKind, branchRef } }, tx);
          return link;
        });
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
      }
    }
    if (!created) throw conflict(GROWTH_ERROR.LINK_INVALID, "Could not allocate a link code, try again");
    return (await this.toDtos(orgId, [created]))[0]!;
  }

  async update(user: AuthUser, id: string, body: UpdateLinkBody, opts: { allowRevoke?: boolean } = { allowRevoke: true }): Promise<LinkDto> {
    const existing = await this.loadLink(user, id, "update");
    await this.assertConnected(user.orgId);
    const data: Prisma.ProviderReferralLinkUpdateInput = {};
    const meta: Record<string, unknown> = {};
    if (body.label !== undefined) {
      const label = cleanText(String(body.label));
      if (label.length < 2 || label.length > 80) throw badRequest(GROWTH_ERROR.LINK_INVALID, "label must be 2 to 80 characters");
      data.label = label;
    }
    if (body.channelKind !== undefined) {
      if (!CHANNELS.has(body.channelKind)) throw badRequest(GROWTH_ERROR.LINK_INVALID, "Unknown channelKind");
      data.channelKind = body.channelKind as ReferralLinkChannelKind;
    }
    if (body.tags !== undefined) {
      const tags = sanitizeLinkTags(body.tags);
      if (!tags.ok) throw badRequest(GROWTH_ERROR.LINK_INVALID, `Invalid tag ${tags.key}`, { field: tags.key });
      data.tags = tags.tags ? (tags.tags as Prisma.InputJsonValue) : Prisma.DbNull;
    }
    let action = "growth.link.updated";
    let revoked = false;
    if (body.status !== undefined) {
      if (existing.status === "REVOKED") throw conflict(GROWTH_ERROR.LINK_REVOKED, "A revoked link cannot be changed");
      if (body.status === "REVOKED") {
        if (opts.allowRevoke === false) throw forbidden(GROWTH_ERROR.FORBIDDEN, "A link can only be revoked on the web");
        this.assert(user, "revoke");
        data.status = "REVOKED"; data.revokedAt = new Date(); data.revokedBy = user.staffId; action = "growth.link.revoked"; revoked = true;
      } else if (body.status === "ACTIVE" || body.status === "PAUSED") {
        data.status = body.status as ReferralLinkStatus;
        action = body.status === "PAUSED" ? "growth.link.paused" : "growth.link.resumed";
      } else throw badRequest(GROWTH_ERROR.LINK_INVALID, "Unknown status");
      meta.status = body.status;
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.providerReferralLink.update({ where: { id }, data });
      // a revoked code must stop deciding provider-led at Kiorly: always sent when connected (removal can only help the customer), never flag-gated
      if (revoked) await this.outbox.enqueue({ orgId: r.orgId, type: REFERRAL_LINK_REVOKED, aggregateType: "ProviderReferralLink", aggregateId: r.id, data: linkEventData(REFERRAL_LINK_REVOKED, r, "PROVIDER_REQUEST"), eventId: `evt_link_revoked_${r.id}` }, tx);
      await this.audit.record({ orgId: r.orgId, actorId: user.staffId, action, entityType: "ProviderReferralLink", entityId: id, meta: { code: existing.code, ...meta } }, tx);
      return r;
    });
    return (await this.toDtos(row.orgId, [row]))[0]!;
  }

  // ---------------------------------------------------------------- QR and cards

  private qrTarget(link: ProviderReferralLink): string {
    if (link.status === "REVOKED") throw conflict(GROWTH_ERROR.LINK_REVOKED, "This link was revoked");
    return shortUrl(link.code);
  }

  async qrSvgFor(user: AuthUser, id: string): Promise<string> {
    const link = await this.loadLink(user, id, "view");
    await this.assertConnected(user.orgId);
    return qrSvg(this.qrTarget(link));
  }

  /** Staff app shape (same as the Clinic `/mobile/growth/qr`): the short URL, its SVG and the link id as JSON (GRW-P4-B3; the app client only reads JSON). */
  async qrPayloadFor(user: AuthUser, id: string): Promise<{ url: string; svg: string; linkId: string }> {
    const link = await this.loadLink(user, id, "view");
    await this.assertConnected(user.orgId);
    const url = this.qrTarget(link);
    return { url, svg: await qrSvg(url), linkId: link.id };
  }

  async qrPngFor(user: AuthUser, id: string, width?: number): Promise<Buffer> {
    const link = await this.loadLink(user, id, "view");
    await this.assertConnected(user.orgId);
    return qrPng(this.qrTarget(link), width);
  }

  async posterHtml(user: AuthUser, id: string, opts: { lang?: string; size?: string; kind?: string; print?: boolean }): Promise<string> {
    const link = await this.loadLink(user, id, "view");
    await this.assertConnected(user.orgId);
    const lang: PosterLang = opts.lang === "en" || opts.lang === "fr" || opts.lang === "es" ? "en" : "ar"; // fr/es are not offered on posters yet: English source
    const size: PosterSize = opts.size === "A5" ? "A5" : "A4";
    const requested = String(opts.kind ?? "").toUpperCase();
    const kind: PosterKind = requested === "DESK" || (!requested && link.ownerScope === "DESK") ? "DESK" : "POSTER";
    const url = this.qrTarget(link);
    const [tenant, lab] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: link.orgId }, select: { name: true } }),
      link.branchRef ? this.prisma.lab.findFirst({ where: { id: link.branchRef, orgId: link.orgId }, select: { name: true } }) : null,
    ]);
    const name = lab?.name && lab.name !== tenant.name ? `${tenant.name} · ${lab.name}` : tenant.name;
    return renderPosterHtml({ product: "LAB", kind, lang, size, nameEn: name, nameAr: name, subtitleEn: link.ownerScope === "DESK" ? link.label : null, subtitleAr: link.ownerScope === "DESK" ? link.label : null, shortUrl: url, qrSvg: await qrSvg(url), autoPrint: opts.print === true });
  }

  // ---------------------------------------------------------------- summary (counts only)

  async summary(user: AuthUser, q: { days?: number } = {}) {
    this.assert(user, "view");
    await this.assertConnected(user.orgId);
    const days = Math.min(365, Math.max(1, Math.round(q.days ?? 30)));
    const since = utcDay(new Date(Date.now() - (days - 1) * 86_400_000));
    const links = await this.prisma.providerReferralLink.findMany({ where: this.scopeWhere(user), select: { id: true, code: true, label: true, status: true } });
    const ids = links.map((l) => l.id);
    const rows = ids.length ? await this.prisma.providerReferralLinkDaily.findMany({ where: { orgId: user.orgId, linkId: { in: ids }, date: { gte: since } }, orderBy: { date: "asc" } }) : [];
    const zero = (): LinkTotals => ({ visits: 0, orders: 0, completed: 0 });
    const byLink = new Map<string, LinkTotals>(); const byDay = new Map<string, LinkTotals>(); const totals = zero();
    for (const r of rows) {
      for (const [map, key] of [[byLink, r.linkId], [byDay, r.date.toISOString().slice(0, 10)]] as const) {
        const x = map.get(key) ?? zero(); x.visits += r.visits; x.orders += r.orders; x.completed += r.completed; map.set(key, x);
      }
      totals.visits += r.visits; totals.orders += r.orders; totals.completed += r.completed;
    }
    return {
      days, totals,
      byLink: links.map((l) => ({ linkId: l.id, code: l.code, label: l.label, status: l.status, ...(byLink.get(l.id) ?? zero()) })),
      trend: [...byDay.entries()].map(([date, v]) => ({ date, ...v })),
      note: "Counts only. No visitor, customer or device identifiers are stored.",
    };
  }

  // ---------------------------------------------------------------- public side (no auth)

  async findByCode(rawCode: unknown): Promise<ProviderReferralLink | null> {
    const code = normalizeLinkCode(rawCode);
    return code ? this.prisma.providerReferralLink.findUnique({ where: { code } }) : null;
  }

  /**
   * Public short link visit: counts one non-bot visit and returns the signed `lt`, only for an ACTIVE link of a connected organisation. Anything else
   * returns null (the caller still sends the visitor to the plain Kiorly page, no attribution, no error and no signal).
   */
  async touch(rawCode: unknown, opts: { bot: boolean; now?: Date }): Promise<{ link: ProviderReferralLink; lt: string | null } | null> {
    const link = await this.findByCode(rawCode);
    if (!link || link.status !== "ACTIVE" || !(await isMarketplaceConnected(this.prisma, link.orgId))) return null;
    if (!opts.bot) await bumpLinkCounter(this.prisma, link, "visits", opts.now);
    return { link, lt: signLinkTouch({ orgId: link.orgId, code: link.code, now: opts.now }) };
  }

  // ---------------------------------------------------------------- signed lookup for Kiorly (client key binds ONE organisation)

  async lookupRecord(orgId: string, rawCode: unknown): Promise<ReferralLinkRecord | null> {
    const code = normalizeLinkCode(rawCode);
    if (!code) return null;
    const link = await this.prisma.providerReferralLink.findFirst({ where: { code, orgId } });
    return link ? toReferralLinkRecord(link) : null;
  }

  async listRecords(orgId: string, opts: { updatedSince?: Date; limit?: number; cursor?: string }): Promise<{ items: ReferralLinkRecord[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(Math.floor(opts.limit ?? 200), 1), 500);
    let after: { at: Date; id: string } | null = null;
    if (opts.cursor) {
      const [ms, id] = Buffer.from(opts.cursor, "base64url").toString("utf8").split("|");
      if (ms && id && Number.isFinite(Number(ms))) after = { at: new Date(Number(ms)), id };
    }
    const where: Prisma.ProviderReferralLinkWhereInput = { orgId };
    if (after) where.OR = [{ updatedAt: { gt: after.at } }, { updatedAt: after.at, id: { gt: after.id } }];
    else if (opts.updatedSince) where.updatedAt = { gte: opts.updatedSince };
    const rows = await this.prisma.providerReferralLink.findMany({ where, orderBy: [{ updatedAt: "asc" }, { id: "asc" }], take: limit + 1 });
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { items: page.map(toReferralLinkRecord), nextCursor: rows.length > limit && last ? Buffer.from(`${last.updatedAt.getTime()}|${last.id}`).toString("base64url") : null };
  }
}
