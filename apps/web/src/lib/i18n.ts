import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import type { UiLang } from "./i18n-flags";
import { I18N_FLAG_KEYS, applyFlagState, isSelectable, selectableLangs } from "./i18n-flags";
import HELD from "@/locales/held-keys.json";
import { dirFor, stripHeld } from "./i18n-held";

/**
 * Performance (UX pass, 3 Dec 2026): each language is its own chunk (about 52 KiB gzip each) instead of both sitting in the entry bundle. The active language
 * is loaded before the first render (`i18nReady`); English, the fallback, is fetched right after. A switch loads the other language before changing.
 */
const LOADERS: Record<Lang, () => Promise<{ default: Record<string, unknown> }>> = {
  en: () => import("@/locales/en.json"),
  ar: () => import("@/locales/ar.json"),
  fr: () => import("@/locales/fr.json"),
  es: () => import("@/locales/es.json"),
};

export { I18N_FLAG_KEYS, isSelectable, selectableLangs };
/** Feed the platform flags (from /auth/me). A language switched off while in use falls back to the browser/market default; the screen and state are untouched. */
export function setI18nFlags(flags: Record<string, { enabled?: boolean } | undefined> | undefined): void {
  applyFlagState(flags);
  const cur = i18n.language as Lang;
  if ((cur === "fr" || cur === "es") && !isSelectable(cur)) { setLang(browserLang(), false); return; }
  // flags arrive after sign-in: honour a saved fr/es choice now that it is allowed (the screen and its state are untouched)
  const saved = savedLang();
  if (saved && saved !== cur) setLang(saved, false);
}

const loaded = new Map<Lang, Promise<void>>();
/** Loads a language once (i18next may hold an EMPTY bundle for it after init, so its own "has bundle" check is not enough). */
function loadLang(lang: Lang): Promise<void> {
  let p = loaded.get(lang);
  if (!p) {
    p = LOADERS[lang]().then((mod) => { i18n.addResourceBundle(lang, "translation", lang === "fr" || lang === "es" ? stripHeld(mod.default, HELD as Record<string, unknown>) : mod.default, true, true); });
    p.catch(() => loaded.delete(lang)); // a failed chunk load may be retried by the next switch
    loaded.set(lang, p);
  }
  return p;
}

export type Lang = UiLang;
const KEY = "kiorly.lang";

export function applyDirection(lang: Lang): void {
  document.documentElement.lang = lang;
  document.documentElement.dir = dirFor(lang); // only Arabic is RTL; fr/es are LTR
  document.title = i18n.t("app.docTitle", { lng: lang }); // «كيورلي لاب» in Arabic
}

export function savedLang(): Lang | null {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && isSelectable(saved)) return saved;
  } catch {
    /* storage unavailable */
  }
  return null;
}

/** A user's own choice wins, then the browser language (Arabic when it says neither), then the lab's default language (applied after login). */
function browserLang(): Lang {
  // No saved choice: follow the browser language (first Arabic or English entry of navigator.languages); Arabic (RTL) when it says neither. The AR/EN switch is always visible.
  try {
    for (const l of navigator.languages ?? [navigator.language]) {
      const base = String(l).toLowerCase().split("-")[0];
      if (isSelectable(base)) return base;
    }
  } catch {
    /* no navigator */
  }
  return "ar";
}
function initialLang(): Lang {
  return savedLang() ?? browserLang();
}

/** Applies the lab's default language when the user has not chosen one (not persisted, so the lab setting stays authoritative). */
export function applyTenantDefault(lang: string | undefined): void {
  if (savedLang() || !lang || !isSelectable(lang) || i18n.language === lang) return;
  void loadLang(lang).then(() => { void i18n.changeLanguage(lang); applyDirection(lang); });
}

export function setLang(lang: Lang, persist = true): void {
  if (!isSelectable(lang)) return;
  // Only the language changes: the route, filters, selected patient/specimen, permissions and drafts live in React state/URL, which i18next never touches.
  void loadLang(lang).then(() => { void i18n.changeLanguage(lang); applyDirection(lang); });
  if (!persist) return;
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    /* ignore */
  }
}

const lng = initialLang();
/** Resolves once the active language is loaded; main.tsx renders after it. */
export const i18nReady: Promise<void> = i18n.use(initReactI18next).init({
  resources: {},
  lng,
  fallbackLng: "en",
  partialBundledLanguages: true,
  interpolation: { escapeValue: false },
  returnObjects: true,
}).then(() => loadLang(lng)).then(async () => { await i18n.changeLanguage(lng); applyDirection(lng); void loadLang("en"); });

export default i18n;
