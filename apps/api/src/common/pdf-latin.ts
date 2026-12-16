/**
 * KIORLY_I18N_FR_ES W1-ENG-1: Latin (WinAnsi / Windows-1252) text support for the server PDF builders.
 *
 * pdfkit's standard Helvetica encodes Windows-1252, which covers every glyph French and Spanish need
 * (é è ê à ç œ ù ñ ¿ ¡ « » ’ ...). The old `s.replace(/[^\x20-\x7e]/g, "?")` turned every accent into "?".
 * `latinSafe` keeps WinAnsi-representable characters, draws space-likes (U+202F French thousands separator,
 * thin/figure spaces) as a plain space, drops invisible bidi/format controls, and still shows "?" for characters
 * that have no glyph (Arabic stays on the embedded IBM Plex Sans Arabic path where that exists).
 * ASCII input is returned exactly as before. Non-breaking space (U+00A0) is kept so pdfkit never wraps inside
 * "12 345 EUR" or "10 mg". Nothing is embedded or bundled, so there is no font licence to track.
 */

/** Unicode code points in the 0x80-0x9F block of Windows-1252. */
export const WIN_ANSI_EXTRA: ReadonlySet<number> = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d, 0x2018,
  0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

const SPACE_LIKE = new Set([0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x202f, 0x205f, 0x3000]);

/** Invisible format controls (bidi marks and isolates, joiners, zero-width space, BOM): never drawn. */
export function isInvisibleFormatControl(cp: number): boolean {
  return (
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x2064) ||
    (cp >= 0x2066 && cp <= 0x2069) ||
    cp === 0xfeff ||
    cp === 0x061c
  );
}

/** Replacement text for one code point: itself, a space, a hyphen, "" (invisible) or "?" (no glyph). */
function mapCodePoint(cp: number): string {
  if ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff)) return String.fromCodePoint(cp);
  if (WIN_ANSI_EXTRA.has(cp)) return String.fromCodePoint(cp);
  if (SPACE_LIKE.has(cp)) return " ";
  if (cp === 0x2011 || cp === 0x2212) return "-";
  if (isInvisibleFormatControl(cp)) return "";
  return "?";
}

/** Text safe for pdfkit standard Helvetica: WinAnsi characters kept, everything else a space, "-" or "?". */
export function latinSafe(s: string): string {
  let out = "";
  for (const ch of s) out += mapCodePoint(ch.codePointAt(0)!);
  return out;
}

/** True when every non-invisible character of `s` has a Latin (WinAnsi) glyph. */
export function isLatinDrawable(s: string): boolean {
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (mapCodePoint(cp) === "?" && cp !== 0x3f) return false;
  }
  return true;
}
