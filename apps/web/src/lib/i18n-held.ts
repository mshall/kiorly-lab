/** Pure helpers for the held (critical) strings. No imports, so node tests can use them.
 *  Clinical, consent, financial and legal copy is NEEDS_NATIVE_REVIEW (critical-keys.json): it is never served in French or Spanish, the English source shows instead. */

/** Drop every leaf marked `true` in the mask tree (a sidecar built from critical-keys.json for the lab-web surface). */
export function stripHeld(bundle: Record<string, unknown>, mask: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(bundle)) {
    const m = mask[k];
    if (m === true) continue;
    if (m && typeof m === "object" && v && typeof v === "object" && !Array.isArray(v)) out[k] = stripHeld(v as Record<string, unknown>, m as Record<string, unknown>);
    else out[k] = v;
  }
  return out;
}

/** Remove every leaf whose dotted path starts with one of `heldPrefixes` ("" holds the whole module). */
export function withoutHeld(tree: Record<string, unknown>, heldPrefixes: readonly string[], path = ""): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(tree)) {
    const p = path ? `${path}.${k}` : k;
    if (heldPrefixes.some((h) => h === "" || p.startsWith(h))) continue;
    out[k] = v && typeof v === "object" ? withoutHeld(v as Record<string, unknown>, heldPrefixes, p) : v;
  }
  return out;
}

/** Text direction of a UI language: only Arabic is right-to-left. */
export const dirFor = (lang: string): "rtl" | "ltr" => (lang === "ar" ? "rtl" : "ltr");
