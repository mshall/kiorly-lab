import { createContext, useCallback, useContext, useEffect, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { EmptyState } from "@/brand/ui-kit";
import { PulseLine } from "@/brand/PulseLine";

/** shadcn/ui-style primitives (hand-written, same token scheme as the Kiorly Clinical OS palette). */
const button = cva("inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-[background-color,box-shadow,transform] duration-150 ease-(--kx-ease-standard) active:translate-y-px focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50", {
  variants: {
    variant: {
      default: "bg-primary text-primary-foreground shadow-kx-1 hover:bg-(--kx-primary-hover)",
      secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
      outline: "border border-input bg-card shadow-kx-1 hover:bg-accent",
      ghost: "hover:bg-accent",
      destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90 dark:bg-[#c92a2a] dark:hover:bg-[#b32424]",
      pulse: "bg-primary text-primary-foreground shadow-kx-1 hover:bg-(--kx-primary-hover)",
    },
    size: { default: "h-10 px-4", sm: "h-9 px-3 text-xs", lg: "h-12 px-6 text-base", icon: "h-10 w-10" },
  },
  defaultVariants: { variant: "default", size: "default" },
});
export function Button({ className, variant, size, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button>) {
  return <button type="button" className={cn(button({ variant, size }), className)} {...p} />;
}

const field = "w-full rounded-lg border border-input bg-card px-3 text-sm shadow-kx-1 transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-invalid:border-[hsl(var(--danger-text))]";
/** Ref callback that focuses the element once, when it mounts (the keyboard-friendly replacement for the autoFocus attribute; a module-level function so React calls it on mount only, never on re-render). */
export const focusOnMount = (el: HTMLElement | null) => { el?.focus(); };

/** Scrollable area that keyboard users can reach (WCAG 2.1.1: a scroll container needs focus to be scrolled with the arrow keys), exposed as a labelled region. */
export function ScrollRegion({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- deliberate: a scrollable region must be focusable so the keyboard can scroll it
  return <div tabIndex={0} role="region" aria-label={label} className={className}>{children}</div>;
}

// ComponentProps<"input"> (not InputHTMLAttributes) so `ref` (React 19: a plain prop) type-checks, e.g. ref={focusOnMount}
export const Input = ({ className, ...p }: ComponentProps<"input">) => <input className={cn(field, "h-10", className)} {...p} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea className={cn(field, "py-2", className)} {...p} />;
export const Select = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select className={cn(field, "h-10", className)} {...p} />;
export const Label = ({ className, as, ...p }: React.LabelHTMLAttributes<HTMLLabelElement> & { as?: "span" }) => (as === "span" ? <span className={cn("mb-1 block text-xs font-medium text-muted-foreground", className)}>{p.children}</span> : <label htmlFor={p.htmlFor} className={cn("mb-1 block text-xs font-medium text-muted-foreground", className)} {...p} />);
export function Field({ label, children, hint, error, className }: { label: string; children: ReactNode; hint?: string; error?: ReactNode; className?: string }) {
  // implicit label association (control inside <label>) so screen readers and tests resolve the control by its label
  return (
    <div className={className}>
      <label className="block">
        <Label as="span">{label}</Label>
        {children}
      </label>
      {error ? <p role="alert" className="mt-1 text-xs text-[hsl(var(--danger-text))]">{error}</p> : hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export const Card = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn("rounded-xl border border-border/80 bg-card p-4 shadow-kx-1", className)} {...p} />;
export const CardTitle = ({ className, ...p }: React.HTMLAttributes<HTMLHeadingElement>) => <h3 className={cn("mb-3 text-sm font-semibold", className)} {...p}>{p.children}</h3>;

const tones = {
  ok: "bg-[hsl(var(--success)/0.12)] text-[hsl(var(--success))] ring-1 ring-inset ring-[hsl(var(--success)/0.25)]",
  warn: "bg-[hsl(var(--warning)/0.14)] text-[hsl(var(--warning))] ring-1 ring-inset ring-[hsl(var(--warning)/0.3)]",
  crit: "bg-[hsl(var(--danger-text)/0.1)] text-[color-mix(in_srgb,hsl(var(--danger-text))_82%,black)] dark:text-[color-mix(in_srgb,hsl(var(--danger-text))_75%,white)] ring-1 ring-inset ring-[hsl(var(--danger-text)/0.28)]",
  info: "bg-[hsl(var(--info)/0.1)] text-[color-mix(in_srgb,hsl(var(--info))_80%,black)] dark:text-[hsl(var(--info))] ring-1 ring-inset ring-[hsl(var(--info)/0.25)]",
  muted: "bg-muted text-muted-foreground ring-1 ring-inset ring-border",
  pulse: "bg-accent text-accent-foreground ring-1 ring-inset ring-primary/25",
} as const;
export type Tone = keyof typeof tones;
export const Badge = ({ tone = "muted", className, ...p }: React.HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) => (
  <span className={cn("inline-flex min-h-6 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium", tones[tone], className)} {...p} />
);

export const Spinner = () => <PulseLine size={14} loop label="loading" />;
export const Empty = ({ children }: { children: ReactNode }) => <EmptyState compact title={children} />;

export function Modal({ open, onClose, title, children, wide, xl }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; xl?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  // the close button is named in the page language (it was a hard-coded English "close"); `lx.pr.close` is the existing "Close" string in ar, en, fr and es (the en and ar bundles are hash-pinned, so no new common key was added)
  const { t } = useTranslation();
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const focusables = () => Array.from(box.current?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])') ?? []);
    // move focus into the dialog unless a child already took it (autoFocus)
    queueMicrotask(() => { if (!box.current?.contains(document.activeElement)) (focusables()[1] ?? focusables()[0] ?? box.current)?.focus(); });
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
      if (e.key !== "Tab") return;
      const f = focusables();
      if (!f.length) return;
      const first = f[0]!, last = f[f.length - 1]!;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", h);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", h); document.body.style.overflow = overflow; prev?.focus?.(); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="kx-modal-backdrop fixed inset-0 z-50 flex items-end justify-center bg-(--kx-overlay) backdrop-blur-[2px] p-0 sm:items-center sm:p-4" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={cn("kx-modal max-h-[92vh] w-full overflow-auto rounded-t-2xl bg-card p-5 shadow-kx-4 focus:outline-hidden sm:rounded-2xl", xl ? "sm:max-w-5xl" : wide ? "sm:max-w-3xl" : "sm:max-w-lg")}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("lx.pr.close")}><X className="h-4 w-4" /></Button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="mb-4 flex flex-wrap gap-1 border-b border-border" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)} className={cn("-mb-px border-b-2 px-3 py-2 text-sm", value === t.id ? "border-primary font-semibold text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Table({ head, children, className }: { head: ReactNode[]; children: ReactNode; className?: string }) {
  const { t } = useTranslation();
  return (
    <ScrollRegion label={head.filter((h) => typeof h === "string" && h).slice(0, 2).join(" / ") || "table"} className={cn("kx-sticky-head kx-table-wrap overflow-auto rounded-xl border border-border/80 shadow-kx-1", className)}>
      <table className="kx-table w-full text-sm">
        <thead className="bg-muted/60 text-xs uppercase tracking-wide text-muted-foreground rtl:normal-case rtl:tracking-normal">
          <tr>{head.map((h, i) => <th key={i} className="whitespace-nowrap px-3 py-2.5 text-start text-[11px] font-semibold">{h || <span className="sr-only">{t("common.actions")}</span>}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-border bg-card">{children}</tbody>
      </table>
    </ScrollRegion>
  );
}
export const Td = ({ className, ...p }: React.TdHTMLAttributes<HTMLTableCellElement>) => <td className={cn("px-3 py-2.5 align-middle", className)} {...p} />;

// ---- toasts
interface Toast { id: number; msg: string; tone: Tone }
const ToastCtx = createContext<(msg: string, tone?: Tone) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((msg: string, tone: Tone = "ok") => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, msg, tone }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 5000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-60 flex flex-col items-center gap-2 px-4" aria-live="polite">
        {items.map((t) => <div key={t.id} className={cn("pointer-events-auto rounded-lg px-4 py-2.5 text-sm font-medium shadow-kx-3", tones[t.tone])}>{t.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
