// Unified Kiorly brand: logo, Arabic naming and footer accent rules (same file vendored in the Kiorly web apps; the product comes from KIORLY_PRODUCT).
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import i18next from "i18next";
import { I18nextProvider } from "react-i18next";
import { KiorlyLogo, REGISTRY, resolveProduct } from "./kiorly-logo";
import { footSegments } from "./components/shared/foot-text";
import { KIORLY_PRODUCT, KiorlyBrand, KiorlyFootText } from "./ui-kit";

// ui-kit.tsx uses the classic JSX runtime under tsx (no tsconfig jsx setting for the node test runner)
(globalThis as { React?: typeof React }).React = React;

const P = KIORLY_PRODUCT;
const ID = resolveProduct(P);
const REG = REGISTRY.products[ID];
const AR_NAME = REG.nameAr;
const EN_NAME = REG.name;
const EN_WORD = REG.label as string;
const AR_WORD = AR_NAME.replace(/^كيورلي\s*/, "");
const OLD_INDIGO = ["#362F", "A2"].join("");

test("the product resolves in the unified registry and the retired indigo is gone", () => {
  assert.ok(REG, "registry entry");
  assert.notEqual(REG.accent.light.toUpperCase(), OLD_INDIGO);
  assert.equal(REGISTRY.brand.indigo.light, "#3730A3");
  assert.equal(REGISTRY.brand.indigo.dark, "#6366F1");
});

test("KiorlyLogo renders the Arabic and English names with the product accent on the accent bars only", () => {
  const ar = renderToStaticMarkup(createElement(KiorlyLogo, { product: P, theme: "light", lang: "ar", size: 40 }));
  assert.ok(ar.includes(`aria-label="${AR_NAME}"`));
  assert.ok(ar.includes(`fill="${REG.accent.light}"`) && ar.includes(`fill="${REGISTRY.brand.indigo.light}"`));
  const en = renderToStaticMarkup(createElement(KiorlyLogo, { product: P, theme: "light", size: 40 }));
  assert.ok(en.includes(`aria-label="${EN_NAME}"`));
  assert.ok(!ar.toUpperCase().includes(OLD_INDIGO) && !en.toUpperCase().includes(OLD_INDIGO));
  const dark = renderToStaticMarkup(createElement(KiorlyLogo, { product: P, theme: "dark", size: 40 }));
  assert.ok(dark.includes(`fill="${REG.accent.dark}"`));
});

test("footSegments: Latin = Y + product word accent", () => {
  assert.deepEqual(footSegments(`Kiorly ${EN_WORD}`, EN_WORD), [
    { text: "Kiorl", kind: "brand" }, { text: "y", kind: "last" }, { text: " " }, { text: EN_WORD, kind: "word" },
  ]);
});

test("footSegments: Arabic = ي + product word accent", () => {
  assert.deepEqual(footSegments(AR_NAME, AR_WORD), [
    { text: "كيورل", kind: "brand" }, { text: "ي", kind: "last" }, { text: " " }, { text: AR_WORD, kind: "word" },
  ]);
});

test("KiorlyFootText renders accent spans in the registry accent; the ي span changes colour only (keeps Arabic joining)", () => {
  const html = renderToStaticMarkup(createElement(KiorlyFootText, { text: AR_NAME, word: AR_WORD }));
  assert.match(html, /font-feature-settings:&quot;rlig&quot; 0/);
  assert.ok(html.includes(`<span data-kx-accent="last" style="color:${REG.accent.dark}">ي</span>`));
  assert.ok(html.includes(`<span data-kx-accent="word" style="color:${REG.accent.dark};font-weight:600">${AR_WORD}</span>`));
  const en = renderToStaticMarkup(createElement(KiorlyFootText, { text: `Kiorly ${EN_WORD}`, word: EN_WORD }));
  assert.match(en, /data-kx-accent="last"[^>]*>y</); assert.match(en, new RegExp(`data-kx-accent="word"[^>]*>${EN_WORD}<`));
});

test("KiorlyBrand follows the UI language (Arabic name when ar)", async () => {
  const inst = i18next.createInstance();
  await inst.init({ lng: "ar", resources: {}, interpolation: { escapeValue: false } });
  const html = renderToStaticMarkup(createElement(I18nextProvider, { i18n: inst }, createElement(KiorlyBrand, { height: 30 })));
  assert.ok(html.includes(`aria-label="${AR_NAME}"`));
  await inst.changeLanguage("en");
  const en = renderToStaticMarkup(createElement(I18nextProvider, { i18n: inst }, createElement(KiorlyBrand, { height: 30 })));
  assert.ok(en.includes(`aria-label="${EN_NAME}"`));
});
