/**
 * KIORLY_I18N_FR_ES (W2-LB-API): the languages the Lab API accepts for a patient, referrer or tenant. Additive: ar and en are unchanged, fr and es are new.
 * Stored as plain strings (no database enum), so nothing migrates. Accepting a locale never means every string exists in it: French and Spanish are
 * MACHINE_DRAFT, and clinical, consent and financial wording is served from the approved ar/en source until native review (`servedLocale`).
 */
export const LOCALES = ["ar", "en", "fr", "es"] as const;
export type Locale = (typeof LOCALES)[number];

export const isLocale = (x: unknown): x is Locale => typeof x === "string" && (LOCALES as readonly string[]).includes(x);

/** Base language of any BCP-47 tag (fr-CA, es-419) when supported, else `fallback`. */
export function normalizeLocale(x: unknown, fallback: Locale = "en"): Locale {
  if (typeof x !== "string") return fallback;
  const base = x.toLowerCase().split(/[-_]/)[0];
  return isLocale(base) ? base : fallback;
}

/**
 * The language a piece of text may actually be served in. Critical (clinical, consent, financial, legal, safety) copy is held back for fr and es
 * until NATIVE_CRITICAL_APPROVED: it falls back to English (Arabic stays Arabic) and the caller can mark it degraded.
 */
export function servedLocale(requested: Locale, critical: boolean): { locale: Locale; degraded: boolean } {
  if ((requested === "fr" || requested === "es") && critical) return { locale: "en", degraded: true };
  return { locale: requested, degraded: false };
}
