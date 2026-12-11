import * as React from "react";
// The brand pulse (coral, graphic only) for loading moments. Geometry is the pulse polyline of the founder logo.
const PULSE = "M222 440 H510 L525 428 L540 466 L557 392 L574 460 L588 441 H877";
const LEN = 800;
export function PulseLine({ size = 48, loop = false, label = "Loading" }: { size?: number; loop?: boolean; label?: string }) {
  return (
    <svg viewBox="206 380 688 120" width={size * 3.4} height={size} role={label ? "img" : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : true} focusable="false">
      <path d={PULSE} fill="none" stroke="var(--kiorly-coral, #E8735E)" strokeWidth={11} strokeLinecap="round" strokeLinejoin="round"
        className={loop ? "kx-pulse-loop" : "kx-pulse-draw"} style={{ ["--kx-pulse-len" as string]: LEN } as React.CSSProperties} />
    </svg>
  );
}
