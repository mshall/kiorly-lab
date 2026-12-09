// Kiorly/Kiorex card kit for React. Styles: cards.css (import once, `layer(components)` under Tailwind v4). Vendored: edit _brand/cards, not the copy.
// No built-in copy: every word comes from the caller, so EN and AR stay in the product's locale files. A value of null means "not known" and is never shown as 0.
import { useEffect, useRef, useState, type AnchorHTMLAttributes, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");
const vars = (o: Record<string, number>) => o as unknown as CSSProperties;
const QUERY = "(prefers-reduced-motion: reduce)";
const media = () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(QUERY) : null);

export function useReducedMotion(): boolean {
  // no matchMedia (old webview, test DOM) means no motion
  const [reduced, set] = useState(() => media()?.matches ?? true);
  useEffect(() => {
    const m = media();
    if (!m) return;
    const on = () => set(m.matches);
    on();
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

/** Cubic-out count from the last shown value (0 on first appearance) to `value`. Static or reduced motion: the final value at once. */
export function useCountUp(value: number, still = false, duration = 1300): number {
  const reduced = useReducedMotion();
  const off = still || reduced || typeof requestAnimationFrame !== "function";
  const [shown, set] = useState(off ? value : 0);
  const last = useRef(off ? value : 0);
  useEffect(() => {
    if (off) { last.current = value; return; }
    const from = last.current, decimals = (String(value).split(".")[1] ?? "").length;
    let id = 0, start: number | undefined;
    const step = (now: number) => {
      start ??= now;
      const p = Math.min(1, (now - start) / duration);
      const v = p === 1 ? value : Number((from + (value - from) * (1 - (1 - p) ** 3)).toFixed(decimals));
      last.current = v;
      set(v);
      if (p < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [value, off, duration]);
  return off ? value : shown;
}

export function CardBoard({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx("kc-board", className)} {...p} />;
}

type Shared = {
  /** Position in the board, for the entrance stagger. */
  index?: number;
  size?: "hero" | "dense";
  wide?: boolean;
  /** Safety-critical content (alerts, allergies, critical results, medication, money awaiting confirmation): no motion at all. */
  critical?: boolean;
};
const cardClass = ({ size, wide, critical }: Shared, extra?: string) => cx("kc-card", size && `kc-card--${size}`, wide && "kc-span2", critical ? "kc-static" : "kc-enter", extra);

export function Card({ index = 0, size, wide, critical, className, style, ...p }: Shared & HTMLAttributes<HTMLElement>) {
  return <section className={cardClass({ size, wide, critical }, className)} style={{ ...vars({ "--kc-i": Math.min(index, 8) }), ...style }} {...p} />;
}
/** A whole-card link. For a router link, put `cardClassName(...)` on the router's own component. */
export function CardLink({ index = 0, size, wide, critical, className, style, children, ...p }: Shared & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a className={cardClass({ size, wide, critical }, className)} style={{ ...vars({ "--kc-i": Math.min(index, 8) }), ...style }} {...p}>{children}</a>;
}
export const cardClassName = (o: Shared & { className?: string } = {}) => cardClass(o, o.className);

export function CardLabel({ children, tag, live, as: As = "h3", id }: { children: ReactNode; tag?: ReactNode; live?: boolean; as?: "h2" | "h3" | "h4" | "p"; id?: string }) {
  return <As id={id} className={cx("kc-label", live && "kc-live")}>{children}{tag != null && <span className="kc-tag">{tag}</span>}</As>;
}

const defaultFormat = (n: number) => new Intl.NumberFormat("en-US").format(n);

/** A number that counts up to `value`. The DOM text is always the final value (screen readers, tests, copy): the moving digits are CSS generated content. */
export function CountUp({ value, format = defaultFormat, critical }: { value: number; format?: (n: number) => string; critical?: boolean }) {
  const shown = useCountUp(value, critical);
  if (shown === value) return <>{format(value)}</>;
  return <><span className="kc-sr">{format(value)}</span><span className="kc-count" aria-hidden="true" data-v={format(shown)} /></>;
}

export type StatProps = { value: number | null; unknownLabel: string; unit?: ReactNode; size?: "hero" | "dense"; format?: (n: number) => string; critical?: boolean };

export function Stat({ value, unknownLabel, unit, size, format, critical }: StatProps) {
  return (
    <p className={cx("kc-stat", size && `kc-stat--${size}`, critical && "kc-static")}>
      {value === null ? <><span aria-hidden="true">—</span><span className="kc-sr">{unknownLabel}</span></> : <span><CountUp value={value} format={format} critical={critical} /></span>}
      {unit != null && value !== null && <span className="kc-unit">{unit}</span>}
    </p>
  );
}

const pct = (value: number, max: number) => (max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0);

export function Progress({ value, max = 100, label, order = 0 }: { value: number; max?: number; label: string; order?: number }) {
  return (
    <div className="kc-track" style={vars({ "--kc-j": order })} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <span className="kc-fill" style={{ inlineSize: `${pct(value, max)}%` }} />
    </div>
  );
}

export type Bar = { key: string; label: string; value: number; current?: boolean };
/** Day bars. `summary` is the text a screen reader gets for each bar ("Monday: 12 visits"). */
export function Bars({ data, label, summary }: { data: Bar[]; label: string; summary: (b: Bar) => string }) {
  const max = Math.max(0, ...data.map((d) => d.value));
  return (
    <ul className="kc-bars" aria-label={label}>
      {data.map((d, j) => (
        <li key={d.key} className="kc-bar" style={vars({ "--kc-j": Math.min(j, 8) })}>
          <i aria-hidden="true" className={cx(d.current && "kc-now")} style={{ height: `${pct(d.value, max) * 0.72}%` }} />
          <b aria-hidden="true">{d.label}</b>
          <span className="kc-sr">{summary(d)}</span>
        </li>
      ))}
    </ul>
  );
}

const TICKS = Array.from({ length: 60 }, (_, i) => {
  const a = (i / 60) * 2 * Math.PI - Math.PI / 2, p = (r: number) => [+(50 + r * Math.cos(a)).toFixed(2), +(50 + r * Math.sin(a)).toFixed(2)];
  return [...p(41), ...p(48)];
});
export function Dial({ value, max = 100, label, children }: { value: number; max?: number; label: string; children?: ReactNode }) {
  const on = Math.round((pct(value, max) / 100) * 60);
  return (
    <div className="kc-dial" role="img" aria-label={label}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        {TICKS.map(([x1, y1, x2, y2], i) => <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className={i < on ? "kc-on" : undefined} />)}
        <circle cx="50" cy="50" r="35" />
      </svg>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

export function CardList({ children, ...p }: HTMLAttributes<HTMLUListElement>) {
  return <ul className="kc-list" {...p}>{children}</ul>;
}
export function ListRow({ title, sub, end, next, order = 0 }: { title: ReactNode; sub?: ReactNode; end?: ReactNode; next?: boolean; order?: number }) {
  return (
    <li style={vars({ "--kc-j": Math.min(order, 8) })}>
      <div className={cx("kc-row", next && "kc-next")}>
        <span className="kc-row-main"><span className="kc-row-title">{title}</span>{sub != null && <span className="kc-row-sub">{sub}</span>}</span>
        {end}
      </div>
    </li>
  );
}

export function Chip({ tone, children }: { tone?: "quiet" | "danger" | "warning" | "success"; children: ReactNode }) {
  return <span className={cx("kc-chip", tone && `kc-chip--${tone}`, tone === "danger" && "kc-static")}>{children}</span>;
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" className="kc-switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}><span /></button>;
}

/** The four honest states. `ready` renders the children; `stale` renders them with the stale notice. */
export function CardState({ state, loading, empty, error, stale, children }: { state: "loading" | "empty" | "error" | "stale" | "ready"; loading: string; empty: ReactNode; error: ReactNode; stale?: ReactNode; children: ReactNode }) {
  if (state === "loading") return <div role="status"><div className="kc-skeleton" /><span className="kc-sr">{loading}</span></div>;
  if (state === "error") return <div className="kc-error" role="alert">{error}</div>;
  if (state === "empty") return <p className="kc-sub">{empty}</p>;
  return <>{children}{state === "stale" && stale != null && <p className="kc-caption kc-stale" role="status">{stale}</p>}</>;
}
