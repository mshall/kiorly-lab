/** KIORLY_I18N_FR_ES: which UI languages may be offered. French and Spanish are MACHINE_DRAFT and hidden behind two Launch-locked platform flags that default OFF
 *  (a missing flag is OFF, unlike `flagOn`, which defaults to true). No JSON imports here so UI kit code and node tests can use it. */
export type UiLang = "en" | "ar" | "fr" | "es";
export const I18N_FLAG_KEYS = { fr: "platform.i18n_fr", es: "platform.i18n_es" } as const;
/** The fixed menu order. */
export const LANG_ORDER: readonly UiLang[] = ["ar", "en", "fr", "es"];
const enabled: Record<"fr" | "es", boolean> = { fr: false, es: false };

/** Only an explicit `enabled: true` turns a language on. */
export function applyFlagState(flags: Record<string, { enabled?: boolean } | undefined> | undefined): void {
  enabled.fr = flags?.[I18N_FLAG_KEYS.fr]?.enabled === true;
  enabled.es = flags?.[I18N_FLAG_KEYS.es]?.enabled === true;
}
export function isSelectable(lang: string): lang is UiLang {
  return lang === "ar" || lang === "en" || (lang === "fr" && enabled.fr) || (lang === "es" && enabled.es);
}
export const selectableLangs = (): UiLang[] => LANG_ORDER.filter(isSelectable);
