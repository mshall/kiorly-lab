import { BadRequestException, ConflictException, HttpException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { PgRateLimiter, type RawSql } from "../../common/pg-rate-limit";
import { PrismaService } from "../../prisma/prisma.service";
import { assertOrderPolicy, PolicyViolation } from "../compliance/policy.rules";
import { OrdersService } from "../orders/orders.service";
import { D } from "../../common/db";

export const RESERVED_SLUGS = ["admin", "api", "www", "kiorex", "kiorly", "login", "verify", "public", "static", "assets", "health", "docs"];
export const validSlug = (s: string) => /^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/.test(s) && !s.includes("--") && !RESERVED_SLUGS.includes(s);
const REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newBookingRef = () => "SB-" + Array.from(randomBytes(10), (b) => REF_ALPHABET[b % REF_ALPHABET.length]).join("");
const BOOKING_TTL_MS = 72 * 3_600_000;

/**
 * White-label storefront (ADR-090): the laboratory's own public page and booking API under its own path (no new domain, no DNS). A booking is a REQUEST: it never becomes
 * an order until staff confirm it, it never touches the marketplace, and its order source STOREFRONT is not a Kiorex source: no commission path, no Kiorex event.
 */
@Injectable()
export class StorefrontService {
  private limiter?: PgRateLimiter;
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService, @Inject(OrdersService) private readonly orders: OrdersService) {}
  private async throttle(key: string, limit: number, windowMs: number) {
    this.limiter ??= new PgRateLimiter(this.prisma as unknown as RawSql);
    const r = await this.limiter.hit(key, limit, windowMs);
    if (!r.ok) throw new HttpException({ statusCode: 429, code: "RATE_LIMITED", retryAfterSec: r.retryAfterSec }, 429);
  }

  // ---- staff
  async get(orgId: string) { return (await this.prisma.storefront.findUnique({ where: { orgId } })) ?? null; }
  async upsert(u: AuthUser, b: { slug: string; displayName: string; displayNameAr?: string; brandColor?: string; welcomeText?: string; terms?: string; enabled?: boolean; bookingEnabled?: boolean; homeCollectionEnabled?: boolean; testCodes?: string[] }) {
    const slug = b.slug.toLowerCase();
    if (!validSlug(slug)) throw new BadRequestException({ code: "SLUG_INVALID", message: "3 to 40 characters: lower case letters, digits and single hyphens; not a reserved word" });
    const codes = [...new Set((b.testCodes ?? []).map((c) => c.toUpperCase()))];
    if (codes.length) { const have = await this.prisma.testDefinition.findMany({ where: { orgId: u.orgId, code: { in: codes }, active: true, archivedAt: null }, select: { code: true } }); const miss = codes.filter((c) => !have.some((h) => h.code === c)); if (miss.length) throw new UnprocessableEntityException({ code: "UNKNOWN_TESTS", codes: miss }); }
    const cur = await this.prisma.storefront.findUnique({ where: { orgId: u.orgId } });
    const enabled = b.enabled ?? cur?.enabled ?? false;
    const terms = b.terms ?? cur?.terms ?? null;
    const finalCodes = b.testCodes ? codes : cur?.testCodes ?? [];
    if (enabled && (!finalCodes.length || !terms?.trim())) throw new UnprocessableEntityException({ code: "STOREFRONT_INCOMPLETE", message: "list at least one test and the terms the patient accepts before going live" });
    try {
      const row = await this.prisma.storefront.upsert({ where: { orgId: u.orgId }, create: { orgId: u.orgId, slug, displayName: b.displayName, displayNameAr: b.displayNameAr, brandColor: b.brandColor, welcomeText: b.welcomeText, terms, enabled, bookingEnabled: b.bookingEnabled ?? true, homeCollectionEnabled: b.homeCollectionEnabled ?? false, testCodes: finalCodes }, update: { slug, displayName: b.displayName, displayNameAr: b.displayNameAr, brandColor: b.brandColor, welcomeText: b.welcomeText, terms: terms ?? undefined, enabled, bookingEnabled: b.bookingEnabled, homeCollectionEnabled: b.homeCollectionEnabled, testCodes: b.testCodes ? finalCodes : undefined } });
      await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "storefront.upsert", entityType: "Storefront", entityId: row.id, meta: { enabled, tests: row.testCodes.length } });
      return row;
    } catch (e) { if ((e as { code?: string }).code === "P2002") throw new ConflictException({ code: "SLUG_TAKEN" }); throw e; }
  }
  async bookings(u: AuthUser, status?: string) {
    await this.prisma.storefrontBooking.updateMany({ where: { orgId: u.orgId, status: "REQUESTED", createdAt: { lt: new Date(Date.now() - BOOKING_TTL_MS) } }, data: { status: "EXPIRED" } });
    return this.prisma.storefrontBooking.findMany({ where: { orgId: u.orgId, ...(status ? { status: status as never } : {}) }, orderBy: { createdAt: "desc" }, take: 200 });
  }
  async confirm(u: AuthUser, id: string, b: { labId?: string; confirmedTestCodes?: string[] }) {
    const bk = await this.prisma.storefrontBooking.findFirst({ where: { id, orgId: u.orgId } });
    if (!bk) throw new NotFoundException({ code: "BOOKING_NOT_FOUND" });
    if (bk.status !== "REQUESTED") throw new ConflictException({ code: "BOOKING_NOT_OPEN", status: bk.status });
    if (bk.createdAt.getTime() < Date.now() - BOOKING_TTL_MS) { await this.prisma.storefrontBooking.update({ where: { id }, data: { status: "EXPIRED" } }); throw new ConflictException({ code: "BOOKING_EXPIRED" }); }
    const codes = b.confirmedTestCodes?.length ? b.confirmedTestCodes.filter((c) => bk.testCodes.includes(c.toUpperCase())) : bk.testCodes;
    if (!codes.length) throw new BadRequestException({ code: "NO_TESTS" });
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.orgId } });
    try { await assertOrderPolicy(this.prisma, { orgId: u.orgId, marketCode: tenant.marketCode, source: "STOREFRONT", testCodes: codes, hasReferral: false, collectionType: bk.collectionType === "HOME" ? "HOME" : "IN_LAB" }); }
    catch (e) { if (e instanceof PolicyViolation) throw new UnprocessableEntityException({ code: e.code, tests: e.tests }); throw e; }
    const { order } = await this.orders.create(u, { source: "STOREFRONT", sourceRef: bk.reference, labId: b.labId, patient: { fullName: bk.fullName, phone: bk.phone, dateOfBirth: bk.dateOfBirth ?? undefined, sex: (bk.sex as "M") ?? undefined }, testCodes: codes, consentChannels: ["PATIENT_LINK_OTP"], collectionType: bk.collectionType === "HOME" ? "HOME" : "IN_LAB", ...(bk.collectionType === "HOME" ? { homeCollection: { address: bk.address ?? "" } } : {}) });
    await this.prisma.storefrontBooking.update({ where: { id }, data: { status: "CONFIRMED", orderId: order.id, decidedBy: u.staffId, decidedAt: new Date() } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "storefront.booking_confirmed", entityType: "StorefrontBooking", entityId: id, meta: { orderId: order.id } });
    return { bookingId: id, orderId: order.id, orderNumber: order.orderNumber };
  }
  async decline(u: AuthUser, id: string, reason: string) {
    const bk = await this.prisma.storefrontBooking.findFirst({ where: { id, orgId: u.orgId } });
    if (!bk) throw new NotFoundException({ code: "BOOKING_NOT_FOUND" });
    if (bk.status !== "REQUESTED") throw new ConflictException({ code: "BOOKING_NOT_OPEN", status: bk.status });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "storefront.booking_declined", entityType: "StorefrontBooking", entityId: id, meta: { reason: reason.slice(0, 120) } });
    return this.prisma.storefrontBooking.update({ where: { id }, data: { status: "DECLINED", note: reason.slice(0, 300), decidedBy: u.staffId, decidedAt: new Date() } });
  }

  // ---- public (no login). One uniform 404 for unknown or disabled storefronts.
  private async live(slug: string) {
    const s = await this.prisma.storefront.findUnique({ where: { slug: slug.toLowerCase() } });
    if (!s || !s.enabled) throw new NotFoundException({ code: "STOREFRONT_NOT_FOUND" });
    return s;
  }
  async publicInfo(ip: string, slug: string) {
    await this.throttle(`storefront-read:${ip}`, 120, 60_000);
    const s = await this.live(slug);
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: s.orgId }, select: { marketCode: true, currency: true } });
    const tests = await this.prisma.testDefinition.findMany({ where: { orgId: s.orgId, code: { in: s.testCodes }, active: true, archivedAt: null }, orderBy: { code: "asc" } });
    const restricted = new Set((await (await import("../compliance/policy.rules")).activeRules(this.prisma, s.orgId, tenant.marketCode, "RESTRICTED_TEST")).map((r) => r.subjectKey));
    return {
      slug: s.slug, name: s.displayName, nameAr: s.displayNameAr, brandColor: s.brandColor, welcomeText: s.welcomeText, terms: s.terms, bookingEnabled: s.bookingEnabled, homeCollection: s.homeCollectionEnabled, currency: tenant.currency,
      tests: tests.map((t) => ({ code: t.code, nameEn: t.nameEn, nameAr: t.nameAr, specimen: t.specimenType, fasting: t.fastingRequired, prep: t.prepInstructionsEn, price: D(t.price), needsReferral: restricted.has(t.code) })),
      poweredBy: null, marketplace: false,
    };
  }
  async publicBook(ip: string, slug: string, b: { fullName: string; phone: string; dateOfBirth?: string; sex?: "M" | "F" | "OTHER" | "UNKNOWN"; testCodes: string[]; preferredAt?: string; collectionType?: "IN_LAB" | "HOME"; address?: string; consentGiven: boolean; note?: string }) {
    await this.throttle(`storefront-book:${ip}`, 10, 3_600_000);
    const s = await this.live(slug);
    if (!s.bookingEnabled) throw new ConflictException({ code: "BOOKING_DISABLED" });
    if (!b.consentGiven) throw new BadRequestException({ code: "CONSENT_REQUIRED" });
    const codes = [...new Set(b.testCodes.map((c) => c.toUpperCase()))];
    const bad = codes.filter((c) => !s.testCodes.includes(c));
    if (bad.length) throw new UnprocessableEntityException({ code: "TEST_NOT_OFFERED", codes: bad });
    if (b.collectionType === "HOME" && (!s.homeCollectionEnabled || !b.address?.trim())) throw new UnprocessableEntityException({ code: s.homeCollectionEnabled ? "ADDRESS_REQUIRED" : "HOME_COLLECTION_NOT_OFFERED" });
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: s.orgId }, select: { marketCode: true } });
    try { await assertOrderPolicy(this.prisma, { orgId: s.orgId, marketCode: tenant.marketCode, source: "STOREFRONT", testCodes: codes, hasReferral: false, collectionType: b.collectionType === "HOME" ? "HOME" : "IN_LAB" }); }
    catch (e) { if (e instanceof PolicyViolation) throw new UnprocessableEntityException({ code: e.code, tests: e.tests, message: "these tests need a doctor's referral and cannot be booked here" }); throw e; }
    const row = await this.prisma.storefrontBooking.create({ data: { orgId: s.orgId, reference: newBookingRef(), fullName: b.fullName, phone: b.phone, dateOfBirth: b.dateOfBirth, sex: b.sex, testCodes: codes, preferredAt: b.preferredAt ? new Date(b.preferredAt) : null, collectionType: b.collectionType ?? "IN_LAB", address: b.address, consentGiven: true, note: b.note?.slice(0, 300) } });
    await this.audit.record({ orgId: s.orgId, actorId: null, action: "storefront.booking_requested", entityType: "StorefrontBooking", entityId: row.id, meta: { tests: codes.length } });
    return { reference: row.reference, status: row.status, message: "Your request was received. The laboratory will contact you to confirm." };
  }
  async publicStatus(ip: string, slug: string, ref: string) {
    await this.throttle(`storefront-status:${ip}`, 60, 60_000);
    const s = await this.live(slug);
    const b = await this.prisma.storefrontBooking.findFirst({ where: { orgId: s.orgId, reference: ref.toUpperCase() } });
    if (!b) throw new NotFoundException({ code: "BOOKING_NOT_FOUND" });
    return { reference: b.reference, status: b.createdAt.getTime() < Date.now() - BOOKING_TTL_MS && b.status === "REQUESTED" ? "EXPIRED" : b.status };
  }
}
