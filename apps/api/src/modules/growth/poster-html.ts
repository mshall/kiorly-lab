/**
 * Printable sheets for partner provider links (A4/A5 poster and counter card, no doctor sheet), Arabic and English with RTL. A COPY of the Clinic
 * `poster-html.ts` with product wording (GRW-P4-B1), in the Kiorly lockup (indigo ">" and teal "<" mark, coral pulse). Plain HTML + print CSS: the browser
 * prints it or saves it as PDF; there is no server-side PDF engine. Pure function, escaped output, no scripts except `window.print()` on request.
 */
export type PosterLang = "ar" | "en";
export type PosterSize = "A4" | "A5";
export type PosterKind = "POSTER" | "DESK";
export type PosterProduct = "PHARMACY" | "LAB";

export interface PosterInput {
  product: PosterProduct;
  kind: PosterKind;
  lang: PosterLang;
  size: PosterSize;
  /** Clinic or doctor name in both languages. */
  nameEn: string;
  nameAr: string;
  /** Counter (desk) label, optional. */
  subtitleEn?: string | null;
  subtitleAr?: string | null;
  /** Short URL printed under the code (what the QR encodes). */
  shortUrl: string;
  /** Inline SVG markup of the QR code (from qrSvg). */
  qrSvg: string;
  autoPrint?: boolean;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const STR = {
  PHARMACY: {
    en: { brand: "Kiorly Pharmacy", poster: "Scan to order from this pharmacy on Kiorly", desk: "Order your medicines online", scan: "Scan with your phone camera" },
    ar: { brand: "كيورلي فارمسي", poster: "امسح الرمز للطلب من هذه الصيدلية عبر سوق كيورلي", desk: "اطلب أدويتك عبر الإنترنت", scan: "امسح الرمز بكاميرا هاتفك" },
  },
  LAB: {
    en: { brand: "Kiorly Lab", poster: "Scan to book your tests with this lab on Kiorly", desk: "Book your next test online", scan: "Scan with your phone camera" },
    ar: { brand: "كيورلي لاب", poster: "امسح الرمز لحجز تحاليلك مع هذا المعمل عبر سوق كيورلي", desk: "احجز تحليلك القادم عبر الإنترنت", scan: "امسح الرمز بكاميرا هاتفك" },
  },
} as const;

/** Kiorly icon with the product accent (generated brand artwork, never redrawn). Static, no user input. */
const MARK_SVG: Record<PosterProduct, string> = {
  PHARMACY: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" width="40" height="40" aria-hidden="true"> <g fill="#3730A3"> <rect x="22.5" y="6" width="4.4" height="26" rx="2.2"/> <rect x="22.5" y="48" width="4.4" height="26" rx="2.2"/> <rect x="31.5" y="14" width="4.4" height="18" rx="2.2"/> <rect x="31.5" y="48" width="4.4" height="18" rx="2.2"/> </g> <g fill="#15803D"> <rect x="40.5" y="10" width="4.4" height="20" rx="2.2"/> <rect x="40.5" y="50" width="4.4" height="20" rx="2.2"/> <rect x="49.5" y="6" width="4.4" height="17" rx="2.2"/> <rect x="49.5" y="57" width="4.4" height="17" rx="2.2"/> </g> <polyline points="12.5,40 47.5,40 50.5,37.5 53.5,31.5 57,48.5 60.5,35.5 63,40 67.5,40" fill="none" stroke="#E8735E" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" /> </svg>',
  LAB: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" width="40" height="40" aria-hidden="true"> <g fill="#3730A3"> <rect x="22.5" y="6" width="4.4" height="26" rx="2.2"/> <rect x="22.5" y="48" width="4.4" height="26" rx="2.2"/> <rect x="31.5" y="14" width="4.4" height="18" rx="2.2"/> <rect x="31.5" y="48" width="4.4" height="18" rx="2.2"/> </g> <g fill="#7C3AED"> <rect x="40.5" y="10" width="4.4" height="20" rx="2.2"/> <rect x="40.5" y="50" width="4.4" height="20" rx="2.2"/> <rect x="49.5" y="6" width="4.4" height="17" rx="2.2"/> <rect x="49.5" y="57" width="4.4" height="17" rx="2.2"/> </g> <polyline points="12.5,40 47.5,40 50.5,37.5 53.5,31.5 57,48.5 60.5,35.5 63,40 67.5,40" fill="none" stroke="#E8735E" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" /> </svg>',
};

function brandRow(product: PosterProduct, lang: PosterLang): string {
  return `<div class="brand">${MARK_SVG[product]}<span>${escapeHtml(STR[product][lang].brand)}</span></div>`;
}

function sheetCss(size: PosterSize): string {
  const big = size === "A4";
  const qr = big ? 118 : 84;
  return `
@page { size: ${size}; margin: 14mm; }
:root { --ink:#3730A3; --ocean:#0369A1; --coral:#E8735E; --ground:#F8FAFC; --text:#111827; --muted:#4B5563; }
* { box-sizing: border-box; }
body { margin:0; font-family: "Segoe UI", Tahoma, "Noto Sans Arabic", "Noto Kufi Arabic", system-ui, sans-serif; color: var(--text); background:#fff; text-align:center; }
.sheet { border: 2px solid var(--ink); border-radius: 6mm; padding: ${big ? 12 : 8}mm; background: var(--ground); }
.brand { display:inline-flex; align-items:center; gap:8px; font-weight:600; color:var(--ink); font-size:${big ? 15 : 12}px; letter-spacing:.02em; }
h1 { font-size:${big ? 34 : 24}px; margin:${big ? 10 : 6}mm 0 2mm; color:var(--ink); line-height:1.25; }
h2 { font-size:${big ? 20 : 15}px; margin:0 0 4mm; color:var(--ocean); font-weight:500; }
p.cta { font-size:${big ? 26 : 18}px; margin:0 0 5mm; font-weight:600; }
.qr { display:inline-block; background:#fff; padding:3mm; border-radius:4mm; }
.qr svg { width:${qr}mm; height:${qr}mm; display:block; }
p.url { font-family: ui-monospace, Menlo, monospace; direction:ltr; unicode-bidi:isolate; font-size:${big ? 16 : 12}px; margin:5mm 0 2mm; color:var(--ink); }
p.note { font-size:${big ? 14 : 11}px; color:var(--muted); margin:0; }
@media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } .noprint { display:none; } }
`;
}

export function renderPosterHtml(input: PosterInput): string {
  const s = STR[input.product][input.lang];
  const rtl = input.lang === "ar";
  const name = escapeHtml(rtl ? input.nameAr || input.nameEn : input.nameEn);
  const sub = (rtl ? input.subtitleAr || input.subtitleEn : input.subtitleEn) ?? "";
  const subHtml = sub ? escapeHtml(sub) : "";
  const cta = input.kind === "DESK" ? s.desk : s.poster;
  const url = escapeHtml(input.shortUrl.replace(/^https?:\/\//, ""));
  const body = `<div class="sheet">${brandRow(input.product, input.lang)}<h1>${name}</h1>${subHtml ? `<h2>${subHtml}</h2>` : ""}<p class="cta">${escapeHtml(cta)}</p><div class="qr" role="img" aria-label="QR">${input.qrSvg}</div><p class="url">${url}</p><p class="note">${escapeHtml(s.scan)}</p></div>`;
  const print = input.autoPrint ? "<script>window.addEventListener('load',function(){setTimeout(function(){window.print()},250)})</script>" : "";
  return `<!doctype html><html lang="${input.lang}" dir="${rtl ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${name}</title><style>${sheetCss(input.size)}</style></head><body>${body}${print}</body></html>`;
}
