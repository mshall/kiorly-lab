// <KiorlyLogo /> (React / Next / SSR). One component for every product and theme; geometry from the founder SVGs, accent from the registry.
// theme="auto" uses CSS variables (tokens.css) so SSR and hydration never flash the wrong variant. Explicit themes are inlined.
import * as React from "react";
import { buildLogo, resolveProduct, wordmarkStroke, type KiorlyBrandProduct, type KiorlyLogoSize, type KiorlyLogoTheme, type KiorlyLogoVariant, type Piece } from "./model";
import { REGISTRY } from "./generated";

export interface KiorlyLogoProps {
  product?: KiorlyBrandProduct | string; theme?: KiorlyLogoTheme; variant?: KiorlyLogoVariant; size?: KiorlyLogoSize;
  showProductLabel?: boolean; animated?: boolean; decorative?: boolean; title?: string; lang?: "en" | "ar"; className?: string; style?: React.CSSProperties;
}
const camel = (k: string) => k.replace(/-(\w)/g, (_, x: string) => x.toUpperCase());
function draw(p: Piece, i: number, color: string) {
  const { tag, ...a } = p.shape; const attrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(a)) attrs[camel(k)] = v;
  const paint = p.kind === "fill" ? { fill: color } : { fill: "none", stroke: color, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  if (p.kind === "stroke" && (p.role === "wordmark" || p.role === "accent")) attrs.strokeWidth = wordmarkStroke["stroke-width"];
  if (tag === "polyline") attrs.className = "kl-pulse";
  return React.createElement(tag, { key: i, ...attrs, ...paint });
}
export function KiorlyLogo({ product, theme = "auto", variant = "full", size = "md", showProductLabel = false, animated = false, decorative = false, title, lang = "en", className, style }: KiorlyLogoProps) {
  const id = resolveProduct(product as string); const P = REGISTRY.products[id];
  const auto = theme === "auto"; const m = buildLogo({ product: id, theme: theme === "dark" ? "dark" : "light", variant, size, lang });
  const fill = (r: Piece["role"]) => (m.mono ? "currentColor" : auto ? `var(--kl-${r}, ${m.colors[r]})` : m.colors[r]);
  const vars = auto ? ({ "--kl-accent-light": P.accent.light, "--kl-accent-dark": P.accent.dark } as React.CSSProperties) : undefined;
  const label = title ?? m.label;
  const svg = (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={m.viewBox} width={+m.width.toFixed(2)} height={m.height} className={["kiorly-logo", animated ? "kiorly-logo-animated" : "", className].filter(Boolean).join(" ")} style={{ ...vars, ...style }}
      role={decorative ? undefined : "img"} aria-label={decorative ? undefined : label} aria-hidden={decorative ? true : undefined} focusable="false" data-kiorly-logo={m.which} data-product={id} data-kl-theme={auto ? undefined : theme}>
      {m.badge ? <rect x="0" y="0" width="80" height="80" rx="18" fill="var(--kiorly-surface, #FFFFFF)" /> : null}
      {m.pieces.map((p, i) => draw(p, i, fill(p.role)))}
    </svg>
  );
  if (!showProductLabel || !P.label) return svg;
  const text = lang === "ar" ? P.nameAr.replace(/^كيورلي\s*/, "") : P.label;
  return <span className="kiorly-lockup" style={{ display: "inline-flex", alignItems: "center", gap: "0.5em" }}>{svg}<span className="kiorly-lockup-label" dir="auto" style={{ color: "var(--kiorly-product-accent-text, currentColor)", fontWeight: 600 }}>{text}</span></span>;
}
export default KiorlyLogo;
