/**
 * Minimum pointer target for a STANDALONE text link or text button (WCAG 2.2 SC 2.5.8, 24x24 CSS px; W234 F10).
 * `min-h-6` + vertical padding makes the hit area 24 px high and the matching negative margin keeps the surrounding line layout unchanged.
 * Use it on sign-in and other page-level links; links inside running text are exempt and do not need it.
 * When `@kiorly/ui-components` ships a hit-area utility this constant is replaced by it (one place to change).
 */
export const HIT_AREA_24 = "inline-block min-h-6 py-0.5 -my-0.5";

/** The standard page-level text link: primary colour, underline on hover, 24 px hit area. */
export const TEXT_LINK_CLASS = `${HIT_AREA_24} text-sm font-medium text-primary underline-offset-4 hover:underline`;
