/** Branded public page rules (PASSPORT_SCALE_01 section 08), the same contract as kiorly-clinic apps/api/src/passport-portal/portal-profile.core.ts. Pure. */
import { validSlug } from "../storefront/storefront.service";

/** The Clinic reserved words, in addition to the Storefront list that already guards the one slug store. */
export const PORTAL_RESERVED_SLUGS = new Set(["admin", "api", "app", "www", "passport", "kiorly", "kiorex", "login", "portal", "static", "assets", "health", "status", "help", "support", "billing", "pay", "marketplace"]);

export function validateSlug(slug: string): { ok: true } | { ok: false; reason: "FORMAT" | "RESERVED" | "DOUBLE_HYPHEN" } {
  if (slug.includes("--")) return { ok: false, reason: "DOUBLE_HYPHEN" };
  if (PORTAL_RESERVED_SLUGS.has(slug)) return { ok: false, reason: "RESERVED" };
  if (!/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug) || !validSlug(slug)) return { ok: false, reason: "FORMAT" };
  return { ok: true };
}

export const isHexColor = (v: string): boolean => /^#[0-9a-fA-F]{6}$/.test(v);

/** Contrast of white text on the brand colour; below 4.5 the page falls back to the Kiorly default. */
export function contrastWithWhite(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  return 1.05 / (L + 0.05);
}

export type PortalStatus = "DRAFT" | "PUBLISHED" | "UNPUBLISHED";
export type PortalService = { name: string; priceMinor: number | null; currency: string };
export type PortalRow = {
  slug: string; status: PortalStatus; displayName: string; primaryColor: string; logoAssetPath: string | null; poweredBy: boolean;
  services: PortalService[]; hours: string | null; directions: string | null; publicContact: string | null;
  allowedWidgetOrigins: string[]; internalNotes?: string; patientCount?: number;
};

/** Public projection: an explicit allow-list. A draft or unpublished page has NO projection (null) and is never indexed. */
export function publicProjection(p: PortalRow): Record<string, unknown> | null {
  if (p.status !== "PUBLISHED") return null;
  return {
    slug: p.slug, displayName: p.displayName,
    brand: { primaryColor: contrastWithWhite(p.primaryColor) >= 4.5 ? p.primaryColor : "#4338CA", logo: p.logoAssetPath, poweredByKiorly: p.poweredBy },
    services: p.services.map((s) => ({ name: s.name, price: s.priceMinor == null ? null : { minor: s.priceMinor, currency: s.currency } })),
    hours: p.hours, directions: p.directions, contact: p.publicContact,
  };
}
export const robotsFor = (status: PortalStatus): "index,follow" | "noindex,nofollow" => (status === "PUBLISHED" ? "index,follow" : "noindex,nofollow");

/** Return URLs must be https on a host the organisation registered (or relative). Everything else becomes the page root. */
export function safeReturnUrl(candidate: string | undefined, allowedHosts: readonly string[], fallback = "/"): string {
  if (!candidate) return fallback;
  if (candidate.startsWith("/") && !candidate.startsWith("//") && !candidate.includes("\\")) return candidate;
  try {
    const u = new URL(candidate);
    return u.protocol === "https:" && allowedHosts.includes(u.hostname) ? u.toString() : fallback;
  } catch { return fallback; }
}

export const widgetOriginAllowed = (origin: string | undefined, allowed: readonly string[]): boolean => !!origin && allowed.includes(origin);
export const isHttpsOrigin = (o: string): boolean => /^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(o);

/** Public QR / attribution payload. Opaque slug and a source label only; never a person, an order or a clinical term. */
export function publicQrUrl(base: string, slug: string, source: "branch" | "practitioner" | "poster" | "invoice" | "prescription" | "qr", branchCode?: string): string {
  const u = new URL(`/p/${slug}`, base);
  u.searchParams.set("s", source);
  if (branchCode && /^[A-Z0-9]{2,12}$/.test(branchCode)) u.searchParams.set("b", branchCode);
  return u.toString();
}
