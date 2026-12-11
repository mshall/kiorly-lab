import * as React from "react";
import { buildScene, microScene, PULSE, PULSE_VIEWBOX, langOf, markName, PALETTE, productName, PULSE_LENGTH, type Product, type Tone, type Variant } from "../shared/logo-scene";

export interface MarketplaceLogoProps extends Omit<React.SVGProps<SVGSVGElement>, "ref" | "height"> {
  variant?: Variant;
  tone?: Tone;
  /** "kiorex" (default) | "staff" (the Kiorly staff app / Kiorly Home brand: Indigo + Periwinkle, KIORLY, no sub-line) | "clinic" | "lab" | "pharmacy" ("Kiorly <Product> by Kiorex", each with its own accent) | "passport" (adds PASSPORT) | "nurse" (Nurse Rose accent). "kiorly" = deprecated alias of "clinic". */
  product?: Product;
  /** UI language: "ar" (or ar-*) draws the Arabic wordmark (HarfBuzz-shaped outlines, mark on the right, words RTL) for clinic/lab/pharmacy; anything else = Latin. The artwork is identical. */
  lang?: string;
  /** Height in px (or any CSS length); width follows the aspect ratio. Default 32. */
  height?: number | string;
  /** Draws the coral pulse in on mount (honours prefers-reduced-motion via tokens.css). */
  animated?: boolean;
  /** Accessible name. Pass "" to mark decorative (when adjacent text names it). */
  title?: string;
}


/** The Kiorex brand logo family — built from the founder's artwork geometry; never redrawn. */
export function MarketplaceLogo({ variant = "lockup", tone = "color", product = "kiorex", lang, height = 32, animated = false, title, ...rest }: MarketplaceLogoProps) {
  const L = langOf(lang);
  const micro = variant === "mark" && typeof height === "number" && height < 32;
  const scene = React.useMemo(() => (micro ? microScene(product) : buildScene(variant, product, L)), [micro, variant, product, L]);
  const pal = PALETTE[tone];
  const [x, y, w, h] = scene.viewBox;
  const label = title ?? (variant === "mark" ? markName(product) : productName(product, L));
  const px = typeof height === "number" ? height : undefined;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`${x} ${y} ${w} ${h}`}
      height={height}
      width={px ? (px * w) / h : undefined}
      style={{ ...(px ? null : { aspectRatio: `${w} / ${h}` }), ...(rest.style || {}) }}
      role={label ? "img" : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      focusable="false"
      lang={label && L === "ar" && variant !== "mark" ? "ar" : undefined}
      {...rest}
    >
      {scene.nodes.map((n, i) => {
        if (n.k === "rect") return <rect key={i} x={n.x} y={n.y} width={n.w} height={n.h} rx={n.r} fill={pal[n.role]} />;
        if (n.k === "poly") return <polyline key={i} points={n.points} fill="none" stroke={pal[n.role]} strokeWidth={n.sw} strokeLinejoin="miter" />;
        if (n.k === "pulse") return (
          <path key={i} d={n.d} fill="none" stroke={pal[n.role]} strokeWidth={n.sw} strokeLinejoin="round" strokeLinecap="round"
            className={animated ? "kx-pulse-draw" : undefined} style={animated ? ({ ["--kx-pulse-len" as string]: PULSE_LENGTH } as React.CSSProperties) : undefined} />
        );
        if (n.k === "line") return <line key={i} x1={n.x1} y1={n.y1} x2={n.x2} y2={n.y2} stroke={pal[n.role]} strokeWidth={n.sw} />;
        return <path key={i} d={n.d} fill={pal[n.role]} transform={n.transform} />;
      })}
    </svg>
  );
}

/** Animated pulse line for loading / success moments (the brand motif). */
export function PulseLine({ size = 48, tone = "color", loop = false, label = "Loading" }: { size?: number; tone?: Tone; loop?: boolean; label?: string }) {
  return (
    <svg viewBox={PULSE_VIEWBOX} width={size * 3.4} height={size} role="img" aria-label={label} focusable="false">
      <path d={PULSE} fill="none" stroke={PALETTE[tone].coral} strokeWidth={11}
        strokeLinecap="round" strokeLinejoin="round" className={loop ? "kx-pulse-loop" : "kx-pulse-draw"} style={{ ["--kx-pulse-len" as string]: PULSE_LENGTH } as React.CSSProperties} />
    </svg>
  );
}
export default MarketplaceLogo;
