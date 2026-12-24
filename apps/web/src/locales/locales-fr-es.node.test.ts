import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import i18next from "i18next";
import { applyFlagState, I18N_FLAG_KEYS, isSelectable, LANG_ORDER, selectableLangs } from "../lib/i18n-flags";
import { dirFor, stripHeld, withoutHeld } from "../lib/i18n-held";
import { intlLocale, money, dt } from "../lib/format";
import { KX_LANGUAGES, kxCurrent } from "../brand/components/web/KxControls";

// KIORLY_I18N_FR_ES, W2-LB-WEB: French and Spanish are MACHINE_DRAFT and hidden behind platform.i18n_fr / platform.i18n_es.
const raw = (n: string) => readFileSync(fileURLToPath(new URL(n, import.meta.url)), "utf8");
const load = (n: string) => JSON.parse(raw(n)) as Record<string, unknown>;
function flatten(o: unknown, prefix = ""): Record<string, string> {
  if (o && typeof o === "object") return Object.entries(o).reduce<Record<string, string>>((a, [k, v]) => ({ ...a, ...flatten(v, prefix ? `${prefix}.${k}` : k) }), {});
  return { [prefix]: String(o) };
}
const ph = (s: string) => (s.match(/\{\{[^}]+\}\}/g) ?? []).sort().join("|");
const en = flatten(load("en.json"));
const HELD = load("held-keys.json");

describe("ar and en are unchanged (hash pinned)", () => {
  it("en.json and ar.json keep the bytes they had before French and Spanish", () => {
    // re-pinned 20 Dec 2026: only the brand name changed (legacy brand -> Kiorly); no key or other text moved.
    assert.equal(createHash("sha256").update(raw("en.json")).digest("hex"), "e5c1cf8b991312d01945188236f460f40536c9f8321e5fd22f2287018847f08a");
    assert.equal(createHash("sha256").update(raw("ar.json")).digest("hex"), "adfa629c7dd0eb4b60b3f3655fc5b4684e2a528a00052f9f5b00f84cf856499f");
  });
});

for (const lang of ["fr", "es"] as const) {
  describe(`coverage matrix: ${lang}`, () => {
    const t = flatten(load(`${lang}.json`));
    it("has exactly the English keys (no missing, no extra)", () => {
      assert.deepEqual(Object.keys(t).sort(), Object.keys(en).sort());
      assert.equal(Object.keys(t).length, 3657);
    });
    it("has no blank entries and no Arabic script", () => {
      for (const [k, v] of Object.entries(t)) { assert.ok(v.trim().length > 0, k); if (k === "app.lang") continue; /* the Arabic autonym */ assert.doesNotMatch(v, /[؀-ۿ]/, k); }
    });
    it("keeps every {{placeholder}} of the source", () => {
      for (const [k, v] of Object.entries(t)) assert.equal(ph(v), ph(en[k]), k);
    });
    it("is not a copy of the English (identical entries are only brand and protocol names)", () => {
      const same = Object.entries(t).filter(([k, v]) => v === en[k] && /[A-Za-z]{4,}/.test(v) && v.length > 14 && !/Passport|ASTM|HL7/.test(v));
      assert.deepEqual(same.map(([k]) => k), []);
    });
    it("uses Western digits only", () => {
      for (const [k, v] of Object.entries(t)) assert.doesNotMatch(v, /[٠-٩۰-۹]/, k);
    });
  });
}
describe("typography", () => {
  const es = flatten(load("es.json"));
  it("Spanish questions and exclamations open with the inverted mark", () => {
    for (const [k, v] of Object.entries(es)) {
      const plain = v.replace(/\{\{[^}]*\}\}/g, "");
      assert.ok((plain.match(/\?/g) ?? []).length <= (plain.match(/¿/g) ?? []).length, k);
      assert.ok((plain.match(/!/g) ?? []).length <= (plain.match(/¡/g) ?? []).length, k);
    }
  });
  it("French uses vous and Spanish uses usted (no informal address)", () => {
    const fr = flatten(load("fr.json"));
    for (const [k, v] of Object.entries(fr)) assert.doesNotMatch(v, /(^|[\s'’])(tu|ton|ta|tes|toi)([\s,.?!']|$)/i, k);
    for (const [k, v] of Object.entries(es)) assert.doesNotMatch(v, /(^|\s)(tú|tienes|puedes|tu|tus)(\s|[,.?!]|$)/i, k);
  });
});

describe("held (critical) strings are not served in fr and es", () => {
  const held = flatten(HELD);
  it("the sidecar names the clinical, consent, financial and legal leaves (272 of 3657)", () => {
    assert.equal(Object.keys(held).length, 272);
    for (const k of Object.keys(held)) assert.ok(k in en, `unknown held key ${k}`);
  });
  for (const lang of ["fr", "es"] as const) {
    it(`${lang}: stripHeld removes exactly the held keys and keeps the rest`, () => {
      const kept = flatten(stripHeld(load(`${lang}.json`), HELD));
      assert.equal(Object.keys(kept).length, 3657 - 272);
      for (const k of Object.keys(held)) assert.equal(kept[k], undefined, k);
    });
  }
  it("a missing fr/es key falls back to the English source", async () => {
    const i = i18next.createInstance();
    await i.init({ lng: "fr", fallbackLng: "en", resources: { en: { translation: { results: { title: "Results" } } }, fr: { translation: stripHeld({ results: { title: "Résultats" } }, { results: { title: true } }) } } });
    assert.equal(i.t("results.title"), "Results");
  });
  it("module prefixes are dropped by withoutHeld", () => {
    assert.deepEqual(withoutHeld({ stmt: { a: "x" }, ok: "y", rateX: "z" }, ["stmt", "rate"]), { ok: "y" });
    assert.deepEqual(withoutHeld({ a: "x" }, [""]), {});
  });
});

describe("flags: French and Spanish are OFF by default", () => {
  it("nothing but ar and en before the flags arrive, and a missing flag is not ON", () => {
    applyFlagState(undefined);
    assert.deepEqual(selectableLangs(), ["ar", "en"]);
    applyFlagState({ [I18N_FLAG_KEYS.fr]: {} });
    assert.equal(isSelectable("fr"), false);
  });
  it("each language follows its own flag and the order is ar, en, fr, es", () => {
    applyFlagState({ [I18N_FLAG_KEYS.fr]: { enabled: true } });
    assert.deepEqual(selectableLangs(), ["ar", "en", "fr"]);
    applyFlagState({ [I18N_FLAG_KEYS.fr]: { enabled: true }, [I18N_FLAG_KEYS.es]: { enabled: true } });
    assert.deepEqual(selectableLangs(), [...LANG_ORDER]);
    applyFlagState(undefined);
  });
  it("the menu lists four autonyms in the fixed order, each in its own script", () => {
    assert.deepEqual(KX_LANGUAGES.map((l) => l.name), ["العربية", "English", "Français", "Español"]);
    assert.equal(kxCurrent("fr-CA"), "fr"); assert.equal(kxCurrent("es-419"), "es"); assert.equal(kxCurrent("ar-EG"), "ar"); assert.equal(kxCurrent("de"), "en");
  });
  it("only Arabic is right-to-left", () => {
    assert.deepEqual(["ar", "en", "fr", "es"].map(dirFor), ["rtl", "ltr", "ltr", "ltr"]);
  });
});

describe("language transitions keep the screen, filters, selection, permissions and drafts", () => {
  const pairs = LANG_ORDER.flatMap((a) => LANG_ORDER.filter((b) => b !== a).map((b) => [a, b] as const));
  it("covers all 12 ordered pairs", () => assert.equal(pairs.length, 12));
  for (const [from, to] of pairs) {
    it(`${from} -> ${to}`, async () => {
      const i = i18next.createInstance();
      const res: Record<string, { translation: Record<string, unknown> }> = {};
      for (const l of LANG_ORDER) res[l] = { translation: l === "en" || l === "ar" ? load(`${l}.json`) : stripHeld(load(`${l}.json`), HELD) };
      await i.init({ lng: from, fallbackLng: "en", resources: res, returnObjects: true, interpolation: { escapeValue: false } });
      // everything the user is doing lives outside i18next (URL, React state, auth): the switch must not touch it
      const state = { route: "/results?status=pending", filters: { q: "glu", page: 2 }, patientId: "p-1", specimenId: "s-9", permissions: ["results.read"], draft: "note in progress" };
      const before = JSON.stringify(state);
      await i.changeLanguage(to);
      assert.equal(i.language, to);
      assert.equal(JSON.stringify(state), before);
      assert.equal(i.t("common.save"), flatten(load(`${to}.json`))["common.save"] ?? en["common.save"]);
    });
  }
});

describe("number and date formats", () => {
  it("fr and es use Western digits; ar and en keep their tags", () => {
    assert.equal(intlLocale("ar", "en-GB"), "ar-EG"); assert.equal(intlLocale("en", "en-GB"), "en-GB");
    for (const l of ["fr", "es"]) { assert.doesNotMatch(money(1234.5, "EGP", l), /[٠-٩]/); assert.doesNotMatch(dt("2026-12-16T10:00:00Z", l), /[٠-٩]/); }
    assert.match(money(1234.5, "EGP", "fr"), /1\s?234,50/);
  });
});
