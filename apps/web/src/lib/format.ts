/** Intl locale per UI language. ar and en keep their existing tags (hash-pinned behaviour); fr and es use Western digits. */
export const intlLocale = (lang: string, enTag: string): string => (lang === "ar" ? "ar-EG" : lang === "fr" ? "fr-FR-u-nu-latn" : lang === "es" ? "es-ES-u-nu-latn" : enTag);

export const money = (n: number | string | null | undefined, cur = "EGP", lang = "en") =>
  n == null ? "-" : new Intl.NumberFormat(intlLocale(lang, "en-EG"), { style: "currency", currency: cur, maximumFractionDigits: 2 }).format(Number(n));

export const dt = (v: string | Date | null | undefined, lang = "en") =>
  v ? new Intl.DateTimeFormat(intlLocale(lang, "en-GB"), { dateStyle: "medium", timeStyle: "short" }).format(new Date(v)) : "-";

export const dOnly = (v: string | Date | null | undefined, lang = "en") => (v ? new Intl.DateTimeFormat(intlLocale(lang, "en-GB"), { dateStyle: "medium" }).format(new Date(v)) : "-");

export const num = (v: unknown, digits = 2): string => (v == null || v === "" ? "-" : Number(v).toLocaleString(undefined, { maximumFractionDigits: digits }));

/** Result flag -> tone. */
export function flagTone(f: string | undefined): "ok" | "warn" | "crit" | "muted" {
  if (!f || f === "NORMAL") return "ok";
  if (f.startsWith("CRITICAL")) return "crit";
  return "warn";
}
export const flagShort = (f: string | undefined) => ({ NORMAL: "", LOW: "L", HIGH: "H", CRITICAL_LOW: "LL", CRITICAL_HIGH: "HH", ABNORMAL: "A" })[f ?? ""] ?? "";

export const today = () => new Date().toISOString().slice(0, 10);
