// Shell pieces shared by the React apps: collapsible navigation rail, command palette, density preference. Styles: shell.css. Vendored: edit _brand/cards, not the copy.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { filterCommands, type Command } from "./command-filter";

export type { Command };

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, v: string) => { try { localStorage.setItem(key, v); } catch { /* storage may be blocked */ } };

/** Collapsed by default; an explicit choice is remembered. Put `data-kx-rail={rail.state}` on the <aside>. Applies from 1024px up (shell.css). */
/** Collapsed unless the person expanded it; pass `false` where users already know a wide sidebar. */
export function useRail(key = "kx-rail", collapsedByDefault = true) {
  const [collapsed, setCollapsed] = useState(() => { const v = read(key); return v ? v === "collapsed" : collapsedByDefault; });
  const toggle = useCallback(() => setCollapsed((c) => { write(key, c ? "expanded" : "collapsed"); return !c; }), [key]);
  return { collapsed, state: collapsed ? "collapsed" : "expanded", toggle } as const;
}

export function RailToggle({ collapsed, onToggle, expandLabel, collapseLabel }: { collapsed: boolean; onToggle: () => void; expandLabel: string; collapseLabel: string }) {
  const label = collapsed ? expandLabel : collapseLabel;
  return (
    <button type="button" className="kx-rail-toggle" aria-expanded={!collapsed} aria-label={label} title={label} onClick={onToggle}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /><path d={collapsed ? "M13 9l3 3-3 3" : "M16 9l-3 3 3 3"} />
      </svg>
    </button>
  );
}

export type Density = "comfortable" | "compact";
/** Stored per browser; sets <html data-density>. Compact tightens rows and cards only; it never hides information. */
export function useDensity(key = "kx-density") {
  const [density, set] = useState<Density>(() => (read(key) === "compact" ? "compact" : "comfortable"));
  useEffect(() => { document.documentElement.dataset.density = density; }, [density]);
  const toggle = useCallback(() => set((d) => { const n = d === "compact" ? "comfortable" : "compact"; write(key, n); return n; }), [key]);
  return { density, toggle } as const;
}

export interface PaletteLabels { title: string; placeholder: string; empty: string }

/** Ctrl/Cmd+K (or Ctrl/Cmd+Shift+K where K already means search). Native modal dialog: focus is trapped, Escape closes, focus returns. */
export function CommandPalette({ commands, labels, shift = false }: { commands: Command[]; labels: PaletteLabels; shift?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const items = open ? filterCommands(commands, query) : [];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.shiftKey === shift && e.code === "KeyK") { e.preventDefault(); setOpen((o) => !o); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shift]);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { setQuery(""); setAt(0); if (d.showModal) d.showModal(); else d.setAttribute("open", ""); input.current?.focus(); }
    else if (!open && d.open) { if (d.close) d.close(); else d.removeAttribute("open"); }
  }, [open]);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => { // a click on the backdrop closes; keyboard users have Escape (native dialog)
    const d = ref.current;
    const onClick = (e: MouseEvent) => { if (e.target === d) setOpen(false); };
    d?.addEventListener("click", onClick);
    return () => d?.removeEventListener("click", onClick);
  }, []);
  const pick = (c: Command | undefined) => { if (!c) return; setOpen(false); c.run(); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((i) => (items.length ? (i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length : 0)); }
    else if (e.key === "Enter") { e.preventDefault(); pick(items[at]); }
  };
  return (
    <dialog ref={ref} className="kx-palette" aria-label={labels.title} onClose={() => setOpen(false)}>
      {open ? (
        <div className="kx-palette-body">
          <input ref={input} role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={items[at] ? `${id}-${at}` : undefined} aria-label={labels.title}
            placeholder={labels.placeholder} value={query} onChange={(e) => { setQuery(e.target.value); setAt(0); }} onKeyDown={onKeyDown} />
          <ul role="listbox" id={`${id}-list`} aria-label={labels.title}>
            {items.map((c, i) => (
              <li key={c.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onMouseMove={() => setAt(i)} onClick={() => pick(c)} onKeyDown={onKeyDown}
                ref={i === at ? (el) => el?.scrollIntoView?.({ block: "nearest" }) : undefined}>
                <span>{c.label}</span>{c.group ? <small>{c.group}</small> : null}
              </li>
            ))}
          </ul>
          {items.length ? null : <p role="status">{labels.empty}</p>}
        </div>
      ) : null}
    </dialog>
  );
}
