import i18n from "i18next";
import { initReactI18next } from "react-i18next";

/**
 * Performance (UX pass, 3 Dec 2026): each language is its own chunk (about 52 KiB gzip each) instead of both sitting in the entry bundle. The active language
 * is loaded before the first render (`i18nReady`); English, the fallback, is fetched right after. A switch loads the other language before changing.
 */
const LOADERS: Record<Lang, () => Promise<{ default: Record<string, unknown> }>> = { en: () => import("@/locales/en.json"), ar: () => import("@/locales/ar.json") };
const loaded = new Map<Lang, Promise<void>>();
/** Loads a language once (i18next may hold an EMPTY bundle for it after init, so its own "has bundle" check is not enough). */
function loadLang(lang: Lang): Promise<void> {
  let p = loaded.get(lang);
  if (!p) {
    p = LOADERS[lang]().then((mod) => { i18n.addResourceBundle(lang, "translation", mod.default, true, true); });
    p.catch(() => loaded.delete(lang)); // a failed chunk load may be retried by the next switch
    loaded.set(lang, p);
  }
  return p;
}

export type Lang = "en" | "ar";
const KEY = "kiorly.lang";

export function applyDirection(lang: Lang): void {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  document.title = i18n.t("app.docTitle", { lng: lang }); // «كيورلي لاب من كيوريكس» in Arabic
}

export function savedLang(): Lang | null {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "ar" || saved === "en") return saved;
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
      if (base === "ar" || base === "en") return base;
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
  if (savedLang() || (lang !== "ar" && lang !== "en") || i18n.language === lang) return;
  void loadLang(lang).then(() => { void i18n.changeLanguage(lang); applyDirection(lang); });
}

export function setLang(lang: Lang): void {
  void loadLang(lang).then(() => { void i18n.changeLanguage(lang); applyDirection(lang); });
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
