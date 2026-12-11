// Shared geometry for the Kiorex logo family. Web (SVG) and native (react-native-svg) both render this scene.
// Founder, 11 Dec 2026: the Kiorly logo IS the Kiorex waveform logo, with the right-hand bars (and the final Y / ي) in the product accent.
// NEVER redraw the artwork: the numbers below are the founder's geometry (KIOREX_LOGO_SPEC_v2.md), only moved and scaled.
import { WORDS } from "./wordmarks.generated";
import { WORDS_AR } from "./wordmarks-ar.generated";

export type Variant = "lockup" | "mark" | "wordmark";
/** "staff" = Kiorly itself (apps and Kiorly Home): violet + purple (patient brand), KIORLY with the final Y (Arabic: final ي) in purple. Static files: kiorly-{mark,lockup,wordmark}[-ar][-mono|-inverse].svg.
 *  "kiorly" is a deprecated alias of "clinic" (the Kiorly product lockup is always "Kiorly <Product> by Kiorex"). Nurse is an edition of Clinic and keeps its Nurse Rose look. */
export type Product = "kiorex" | "kiorly" | "clinic" | "lab" | "pharmacy" | "passport" | "nurse" | "staff" | "dental" | "radiology" | "business";
export type ProductAccent = "clinic" | "lab" | "pharmacy";
/** UI language of the lockup words. The artwork (chevrons + pulse) is identical; only the words change (Arabic: shaped RTL outlines, mark on the right). */
export type Lang = "en" | "ar";
/** Anything starting with "ar" (ar, ar-EG, ar-SA ...) selects the Arabic wordmark; other/undefined = Latin. */
export const langOf = (l?: string | null): Lang => (l && /^ar\b|^ar[-_]/i.test(l) ? "ar" : "en");
export type Tone = "color" | "mono" | "inverse";
export type Role = "indigo" | "ocean" | "coral" | "sub" | "rose" | "dental" | "radiology" | "business" | "violet" | "purple" | ProductAccent;

export type Node =
  | { k: "rect"; x: number; y: number; w: number; h: number; r: number; role: Role }
  | { k: "poly"; points: string; role: Role; sw: number; id?: string }
  | { k: "pulse"; d: string; role: Role; sw: number }
  | { k: "line"; x1: number; y1: number; x2: number; y2: number; role: Role; sw: number }
  | { k: "glyph"; d: string; role: Role; transform: string };

export type Scene = { viewBox: [number, number, number, number]; nodes: Node[] };

// Founder's master geometry: eight bars each side [x, y, height] (width 3.6, radius 1.8) around the horizontal pulse.
const LEFT_BARS = [[37, 26, 22], [37, 82, 22], [45, 33, 20], [45, 77, 20], [53, 40, 17.5], [53, 72.5, 17.5], [61, 47, 13.5], [61, 69.5, 13.5]] as const;
const RIGHT_BARS = [[85.4, 47, 13.5], [85.4, 69.5, 13.5], [93.4, 40, 17.5], [93.4, 72.5, 17.5], [101.4, 33, 20], [101.4, 77, 20], [109.4, 26, 22], [109.4, 82, 22]] as const;
const PULSE_POINTS = [[24, 65], [64, 65], [68, 61], [72.5, 51], [77, 79], [81.5, 57], [85, 65], [126, 65]] as const;
/** Places the founder's artwork (centre 75,65) at the centre of the lockup coordinate space (549.5,440). */
const S = 5.8;
const n2 = (n: number) => +n.toFixed(2);
const X = (x: number) => n2(549.5 + (x - 75) * S), Y = (y: number) => n2(440 + (y - 65) * S);
export const PULSE = PULSE_POINTS.map(([x, y], i) => `${i ? "L" : "M"}${X(x)} ${Y(y)}`).join(" ");
export const PULSE_LENGTH = 920;
/** viewBox of the pulse line alone (loading motif). */
export const PULSE_VIEWBOX = "240 348 620 182";

export const PALETTE: Record<Tone, Record<Role, string>> = {
  color: { indigo: "#3730A3", ocean: "#0369A1", coral: "#E8735E", sub: "#5F6888", rose: "#E11D48", violet: "#6D28D9", purple: "#A855F7", dental: "#0E7490", radiology: "#475569", business: "#B45309", clinic: "#0D9488", lab: "#7C3AED", pharmacy: "#16A34A" },
  inverse: { indigo: "#FFFFFF", ocean: "#7DD3FC", coral: "#F08A75", sub: "#C7CBEA", rose: "#FB7185", violet: "#FFFFFF", purple: "#D8B4FE", dental: "#22D3EE", radiology: "#94A3B8", business: "#FBBF24", clinic: "#2DD4BF", lab: "#A78BFA", pharmacy: "#4ADE80" },
  mono: { indigo: "currentColor", ocean: "currentColor", coral: "currentColor", sub: "currentColor", rose: "currentColor", violet: "currentColor", purple: "currentColor", dental: "currentColor", radiology: "currentColor", business: "currentColor", clinic: "currentColor", lab: "currentColor", pharmacy: "currentColor" },
};

/** Normalises the deprecated "kiorly" alias. */
export const canonicalProduct = (p: Product): Product => (p === "kiorly" ? "clinic" : p);
/** Accent role of a product: purple for Kiorly itself, Ocean for Kiorex/Passport, Nurse Rose for Nurse, else the per-product accent. */
export const accentRole = (p: Product): Role => { const c = canonicalProduct(p); return c === "staff" ? "purple" : c === "nurse" ? "rose" : c === "clinic" || c === "lab" || c === "pharmacy" || c === "dental" || c === "radiology" || c === "business" ? c : "ocean"; };
/** English product name used in aria-labels/titles, e.g. "Kiorly Clinic". */
export const PRODUCT_NAMES: Record<Product, string> = {
  kiorex: "Kiorly", kiorly: "Kiorly Clinic", clinic: "Kiorly Clinic", lab: "Kiorly Lab", pharmacy: "Kiorly Pharmacy",
  passport: "Kiorly Passport", nurse: "Kiorly Nurse", staff: "Kiorly", dental: "Kiorly Dental", radiology: "Kiorly Radiology", business: "Kiorly for Business",
};
/** Accessible name of the bare mark. */
export const markName = (p: Product) => (p === "kiorex" || p === "passport" ? "Kiorly marketplace mark" : "Kiorly mark");

/** Arabic accessible names (aria-label/title). */
export const PRODUCT_NAMES_AR: Partial<Record<Product, string>> = {
  kiorly: "كيورلي للعيادات", clinic: "كيورلي للعيادات", lab: "كيورلي لاب", pharmacy: "كيورلي للصيدليات", staff: "كيورلي",
};
export const productName = (p: Product, lang: Lang = "en") => (lang === "ar" && PRODUCT_NAMES_AR[p]) || PRODUCT_NAMES[p];
export const hasArabicWordmark = (p: Product) => { const c = canonicalProduct(p); return c === "clinic" || c === "lab" || c === "pharmacy" || c === "staff"; };

/** Left bars and the KIORL letters: violet for Kiorly itself (the patient brand, founder 11 Dec 2026), Indigo for every provider product. */
export const baseRole = (p: Product): Role => (p === "staff" ? "violet" : "indigo");

const bars = (list: readonly (readonly [number, number, number])[], role: Role): Node[] =>
  list.map(([x, y, h]) => ({ k: "rect", x: X(x), y: Y(y), w: n2(3.6 * S), h: n2(h * S), r: n2(1.8 * S), role }));

function markNodes(product: Product): Node[] {
  return [
    ...bars(LEFT_BARS, baseRole(product)),
    { k: "pulse", d: PULSE, role: "coral", sw: n2(2.6 * S) },
    // right-hand bars carry the product accent (purple for Kiorly itself)
    ...bars(RIGHT_BARS, accentRole(product)),
  ];
}

// Micro mark for anything under 32px (founder's 4-channel geometry, viewBox 0 0 32 32), so the bars never collapse.
export function microScene(product: Product): Scene {
  const accent = accentRole(product), base = baseRole(product);
  const r = (x: number, y: number, h: number, role: Role): Node => ({ k: "rect", x, y, w: 3.4, h, r: 1.7, role });
  return { viewBox: [0, 0, 32, 32], nodes: [
    r(5, 4, 8, base), r(5, 20, 8, base), r(10.2, 7.5, 5.5, base), r(10.2, 19, 5.5, base),
    { k: "pulse", d: "M2.5 16 L12.8 16 L14.5 12 L16.5 20 L18.2 14 L19.5 16 L29.5 16", role: "coral", sw: 2.2 },
    r(18.4, 7.5, 5.5, accent), r(18.4, 19, 5.5, accent), r(23.6, 4, 8, accent), r(23.6, 20, 8, accent),
  ] };
}

const SUB_SCALE = 0.42; // product word under KIORLY (PHARMACY then spans about two thirds of its width)
const PRODUCT_WORD = { clinic: "CLINIC", lab: "LAB", pharmacy: "PHARMACY" } as const;

function wordNodes(product: Product, x: number, baseline: number): { nodes: Node[]; width: number } {
  const c = canonicalProduct(product);
  const main = c === "kiorex" || c === "passport" ? WORDS.KIOREX : WORDS.KIORLY;
  const accent = accentRole(c);
  const nodes: Node[] = main.letters.map((l) => ({ k: "glyph", d: l.d, role: l.role === "secondary" ? accent : baseRole(c), transform: `translate(${x} ${baseline})` }));
  let width = main.width;
  const y = baseline + 80;
  if (c === "clinic" || c === "lab" || c === "pharmacy") {
    // line 2: "<PRODUCT>" in the product accent (with the Y of KIORLY)
    const s = SUB_SCALE;
    const pw = WORDS[PRODUCT_WORD[c]];
    pw.letters.forEach((l) => nodes.push({ k: "glyph", d: l.d, role: accent, transform: `translate(${x} ${y}) scale(${s})` }));
    width = Math.max(width, pw.width * s);
  } else if (c === "passport" || c === "nurse") {
    const s = 40 / 135;
    const sub = c === "passport" ? WORDS.PASSPORT : WORDS.NURSE;
    sub.letters.forEach((l) => nodes.push({ k: "glyph", d: l.d, role: accent, transform: `translate(${x} ${y}) scale(${s})` }));
    width = Math.max(width, sub.width * s);
  }
  return { nodes, width };
}

// ---- Arabic lockup: line 1 كيورلي (ك ي و ر ل indigo, final ي = product accent), line 2 <product word, accent> + «من كيوريكس» (muted); right-aligned (RTL start).
const AR_SUB_SCALE = 0.4;
const AR_STAFF_SCALE = 1.28; // the single Arabic word is set larger so it carries the same visual weight as the Latin KIORLY next to the mark
const AR_LINE2_DROP = 160; // line-2 baseline below line-1 baseline (clears the tail of the final ي)
const arPlace = (w: { letters: { d: string; role: string }[] }, x: number, y: number, scale: number | null, role: (r: string) => Role): Node[] =>
  w.letters.map((l) => ({ k: "glyph", d: l.d, role: role(l.role), transform: scale ? `translate(${x} ${y}) scale(${scale})` : `translate(${x} ${y})` }));

/** Arabic words with their right ink edge at x=right and line-1 baseline at y=baseline. */
function arWordNodes(product: Product, right: number, baseline: number): { nodes: Node[]; width: number; line2Baseline: number } {
  if (product === "staff") {
    // Kiorly staff brand: line 1 only (كيورلي, final ي in Ocean)
    const k = WORDS_AR.KIORLY, sc = AR_STAFF_SCALE;
    return { nodes: arPlace(k, right - k.width * sc, baseline, sc, (r) => (r === "secondary" ? "purple" : "violet")), width: k.width * sc, line2Baseline: baseline };
  }
  const c = canonicalProduct(product) as "clinic" | "lab" | "pharmacy";
  const accent = accentRole(c);
  const k = WORDS_AR.KIORLY, pw = WORDS_AR[({ clinic: "CLINIC", lab: "LAB", pharmacy: "PHARMACY" } as const)[c]];
  const s = AR_SUB_SCALE, y2 = baseline + AR_LINE2_DROP;
  const w2 = pw.width * s;
  const nodes: Node[] = [
    ...arPlace(k, right - k.width, baseline, null, (r) => (r === "secondary" ? accent : "indigo")),
    ...arPlace(pw, right - pw.width * s, y2, s, () => accent),
  ];
  return { nodes, width: Math.max(k.width, w2), line2Baseline: y2 };
}

function arScene(variant: Variant, product: Product): Scene {
  if (variant === "wordmark") {
    const probe = arWordNodes(product, 0, 0);
    const W = Math.ceil(probe.width), B = product === "staff" ? Math.ceil(-WORDS_AR.KIORLY.top * AR_STAFF_SCALE) + 4 : 182;
    const { nodes, line2Baseline } = arWordNodes(product, W, B);
    if (product === "staff") return { viewBox: [-2, -2, W + 4, Math.ceil(WORDS_AR.KIORLY.bottom * AR_STAFF_SCALE) + B + 4], nodes };
    return { viewBox: [-2, -2, W + 4, Math.ceil(line2Baseline + 30) + 4], nodes };
  }
  // lockup (RTL): words | coral rule | mark. The artwork is NOT mirrored; only its position moves to the right (start side).
  const MARK_INK_LEFT = 216.5, MARK_INK_RIGHT = 882.5;
  const ruleX = MARK_INK_LEFT - 180, right = ruleX - 185;
  const probe = arWordNodes(product, 0, 0);
  const W = Math.ceil(probe.width);
  // staff: the single word is centred on the mark's pulse axis (y = 440); product lockups keep the two-line block geometry
  const baseA = product === "staff" ? 440 - (AR_STAFF_SCALE * (WORDS_AR.KIORLY.top + WORDS_AR.KIORLY.bottom)) / 2 : 448;
  const { nodes: wn } = arWordNodes(product, right, baseA);
  const x0 = right - W - 40;
  const nodes: Node[] = [...markNodes(product), { k: "line", x1: ruleX, y1: 210, x2: ruleX, y2: 670, role: "coral", sw: 4 }, ...wn];
  return { viewBox: [x0, 190, MARK_INK_RIGHT + 26.5 - x0, 500], nodes };
}

const hasSub = (p: Product) => p !== "kiorex" && p !== "staff";

export function buildScene(variant: Variant, product: Product = "kiorex", lang: Lang = "en"): Scene {
  if (lang === "ar" && hasArabicWordmark(product) && variant !== "mark") return arScene(variant, product);
  if (variant === "mark") return { viewBox: [206, 206, 688, 468], nodes: markNodes(product) };
  const baseline = hasSub(product) ? 467.5 : 440 + 135 / 2;
  if (variant === "wordmark") {
    // Wordmark-only scene: ink at x=0, cap-top at y=0 (no sub-line) or with sub-line below.
    const { nodes, width } = wordNodes(product, 0, 135);
    const h = hasSub(product) ? 135 + 80 : 135;
    return { viewBox: [-2, -2, Math.ceil(width) + 4, h + 4], nodes };
  }
  // lockup: mark | coral rule | wordmark (founder geometry; word x=1149 ink-left offset => ink starts at 1149+98 in founder, we place ink at 1247)
  const x = 1247;
  const { nodes: wn, width } = wordNodes(product, x, baseline);
  const nodes: Node[] = [
    ...markNodes(product),
    { k: "line", x1: 1062, y1: 210, x2: 1062, y2: 670, role: "coral", sw: 4 },
    ...wn,
  ];
  return { viewBox: [190, 190, Math.ceil(x + width - 190 + 100), 500], nodes };
}
