import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Archive, CheckCircle2, Download, Loader2, ShieldCheck, TriangleAlert, Undo2 } from "lucide-react";
import { ApiError, api, download, newKey } from "@/lib/api";
import { Button, Input, Modal, Spinner, useToast } from "@/components/ui";
import { ErrorNote } from "@/components/common";
import { canReset, confirmMatches, daysLeft, type ResetSummary } from "./catalogue-bulk.logic";

export const RESET_KEY = ["catalogue-reset-summary"] as const;
const fmt = (n: number) => new Intl.NumberFormat(document.documentElement.lang === "ar" ? "ar-EG" : "en").format(n);
const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(document.documentElement.lang || "en", { dateStyle: "medium" });

function Stat({ n, label, tone, id }: { n: number; label: string; tone: "danger" | "safe"; id: string }) {
  return (
    <li className="flex items-baseline justify-between gap-3 py-1.5 text-sm" data-testid={id}>
      <span className={tone === "danger" ? "text-foreground" : "text-muted-foreground"}>{label}</span>
      <bdi className={`text-base font-semibold tabular-nums ${tone === "danger" ? "text-[hsl(var(--danger-text))]" : "text-foreground"}`}>{fmt(n)}</bdi>
    </li>
  );
}

function ResetForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(); const qc = useQueryClient(); const toast = useToast();
  const inputId = useId(); const hintId = useId();
  const [typed, setTyped] = useState(""); const [ack, setAck] = useState(false); const [backedUp, setBackedUp] = useState(false); const [dlError, setDlError] = useState<unknown>(null);
  const [key] = useState(newKey);
  const q = useQuery({ queryKey: RESET_KEY, queryFn: () => api<ResetSummary>("/catalogue/reset/summary"), staleTime: 0, gcTime: 0 });
  const s = q.data;
  const m = useMutation({
    mutationFn: () => api<{ batchId: string; counts: { tests: number; panels: number; prices: number } }>("/catalogue/reset", { body: { confirmText: typed, acknowledgeOpenOrders: ack || undefined }, idempotencyKey: key }),
    onSuccess: () => { toast(t("catReset.done", { days: s?.undoDays ?? 30 })); void qc.invalidateQueries(); onClose(); },
  });
  const backup = async (kind: "tests" | "panels") => { setDlError(null); try { await download(`/catalogue/reset/backup.csv?kind=${kind}`, `catalogue-backup-${kind}.csv`); if (kind === "tests") setBackedUp(true); } catch (e) { setDlError(e); } };
  const matches = !!s && confirmMatches(typed, s.confirmName, s.confirmWord);
  const ok = canReset({ typed, summary: s, ackOpenOrders: ack, pending: m.isPending });
  const empty = !!s && s.remove.tests + s.remove.panels === 0;
  if (q.isLoading) return <div className="py-10 text-center" role="status" aria-live="polite"><Spinner /></div>;
  if (q.error || !s) return <ErrorNote error={q.error} />;
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (ok) m.mutate(); }} className="space-y-4" data-testid="reset-form" aria-busy={m.isPending}>
      <div className="flex gap-3 rounded-xl border border-[hsl(var(--danger-text)/0.4)] bg-[hsl(var(--danger-text)/0.08)] p-3.5" data-testid="reset-danger">
        <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-[hsl(var(--danger-text)/0.14)] text-[hsl(var(--danger-text))]"><TriangleAlert aria-hidden className="size-5" /></span>
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-semibold text-[hsl(var(--danger-text))]">{t("catReset.lead")}</p>
          <p className="text-sm text-foreground/80">{t("catReset.scope", { days: s.undoDays })}</p>
        </div>
      </div>

      {empty ? <p className="rounded-lg bg-muted p-3 text-sm" role="status" data-testid="reset-empty">{t("catReset.empty")}</p> : null}

      <div className="grid gap-3 sm:grid-cols-2" aria-live="polite">
        <section className="rounded-xl border border-[hsl(var(--danger-text)/0.3)] p-3.5" aria-labelledby={`${inputId}-rm`} data-testid="reset-remove">
          <h3 id={`${inputId}-rm`} className="mb-1 flex items-center gap-2 text-sm font-semibold text-[hsl(var(--danger-text))]"><Archive aria-hidden className="size-4" />{t("catReset.removeTitle")}</h3>
          <ul className="divide-y divide-border/60">
            <Stat id="rm-tests" tone="danger" n={s.remove.tests} label={t("catReset.tests")} />
            <Stat id="rm-panels" tone="danger" n={s.remove.panels} label={t("catReset.panels")} />
            <Stat id="rm-prices" tone="danger" n={s.remove.prices} label={t("catReset.prices")} />
          </ul>
        </section>
        <section className="rounded-xl border border-border bg-muted/40 p-3.5" aria-labelledby={`${inputId}-keep`} data-testid="reset-keep">
          <h3 id={`${inputId}-keep`} className="mb-1 flex items-center gap-2 text-sm font-semibold"><ShieldCheck aria-hidden className="size-4 text-[hsl(var(--success))]" />{t("catReset.keepTitle")}</h3>
          <ul className="divide-y divide-border/60">
            <Stat id="keep-orders" tone="safe" n={s.keep.orders} label={t("catReset.orders")} />
            <Stat id="keep-results" tone="safe" n={s.keep.results} label={t("catReset.results")} />
            <Stat id="keep-invoices" tone="safe" n={s.keep.invoices} label={t("catReset.invoices")} />
            <Stat id="keep-fields" tone="safe" n={s.keep.resultFields} label={t("catReset.fields")} />
            <Stat id="keep-reference" tone="safe" n={s.keep.referenceList} label={t("catReset.referenceList")} />
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">{t("catReset.keepNote")}</p>
        </section>
      </div>

      {s.openOrders.count > 0 ? (
        <div className="rounded-xl border border-[hsl(var(--warning)/0.5)] bg-[hsl(var(--warning)/0.1)] p-3.5" role="group" aria-labelledby={`${inputId}-open`} data-testid="reset-open-orders">
          <p id={`${inputId}-open`} className="text-sm font-semibold">{t("catReset.openTitle", { count: fmt(s.openOrders.count) })}</p>
          <p className="mt-1 text-sm text-foreground/80">{t("catReset.openBody")}</p>
          {s.openOrders.examples.length ? <p className="mt-1 text-xs text-muted-foreground" dir="ltr">{s.openOrders.examples.join(", ")}</p> : null}
          <label className="mt-2 flex min-h-11 items-start gap-2 text-sm"><input type="checkbox" className="mt-1 size-4" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="reset-ack" /><span>{t("catReset.openAck")}</span></label>
        </div>
      ) : null}

      {s.kiorexConnected ? <p className="rounded-lg bg-muted p-3 text-sm" data-testid="reset-kiorex">{t("catReset.kiorex")}</p> : null}

      <section className="rounded-xl border border-border p-3.5" aria-labelledby={`${inputId}-bk`}>
        <h3 id={`${inputId}-bk`} className="text-sm font-semibold">{t("catReset.backupTitle")}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{t("catReset.backupBody")}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void backup("tests")} data-testid="reset-backup"><Download aria-hidden className="size-4" />{t("catReset.backupTests")}</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => void backup("panels")} data-testid="reset-backup-panels">{t("catReset.backupPanels")}</Button>
          {backedUp ? <span className="inline-flex items-center gap-1 text-xs text-[hsl(var(--success))]" role="status" data-testid="reset-backed-up"><CheckCircle2 aria-hidden className="size-4" />{t("catReset.backedUp")}</span> : null}
        </div>
        <ErrorNote error={dlError} />
      </section>

      <div>
        <label htmlFor={inputId} className="mb-1 block text-sm font-medium">{t("catReset.confirmLabel", { word: s.confirmWord })}</label>
        <p id={hintId} className="mb-1.5 text-xs text-muted-foreground">{t("catReset.confirmHint")} <bdi className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground" data-testid="reset-name">{s.confirmName}</bdi></p>
        <Input id={inputId} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} aria-describedby={hintId} aria-invalid={typed !== "" && !matches} disabled={empty || m.isPending} data-testid="reset-confirm" />
        <p className={`mt-1 min-h-5 text-xs ${matches ? "text-[hsl(var(--success))]" : "text-muted-foreground"}`} role="status" data-testid="reset-match">{typed === "" ? "" : matches ? t("catReset.match") : t("catReset.noMatch")}</p>
      </div>

      <ErrorNote error={m.error} />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onClose} disabled={m.isPending} data-testid="reset-cancel">{t("common.cancel")}</Button>
        <Button type="submit" variant="destructive" disabled={!ok} data-testid="reset-submit" aria-busy={m.isPending}>
          {m.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Archive aria-hidden className="size-4" />}{m.isPending ? t("catReset.busy") : t("catReset.action")}
        </Button>
      </div>
    </form>
  );
}

export function ResetCatalogueDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  return <Modal open={open} onClose={onClose} title={t("catReset.title")} wide>{open ? <ResetForm onClose={onClose} /> : null}</Modal>;
}

/** The undo window after a reset: a persistent banner (not a toast that disappears) with the days left. Shown only to people who may reset. */
export function UndoResetBanner() {
  const { t } = useTranslation(); const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: RESET_KEY, queryFn: () => api<ResetSummary>("/catalogue/reset/summary"), staleTime: 15_000 });
  const u = q.data?.undo;
  const m = useMutation({
    mutationFn: (id: string) => api<{ restored: { tests: number; panels: number }; skipped: { tests: number; panels: number; codes: string[] } }>(`/catalogue/reset/${id}/undo`, { body: {} }),
    onSuccess: (r) => { toast(r.skipped.tests + r.skipped.panels ? t("catReset.undoPartial", { codes: r.skipped.codes.join(", ") }) : t("catReset.undoDone")); void qc.invalidateQueries(); },
  });
  if (!u || !u.undoable) return null;
  const when = dateFmt(u.createdAt), until = dateFmt(u.expiresAt);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-muted/60 p-3" role="status" data-testid="undo-banner">
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground"><Undo2 aria-hidden className="size-4" /></span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">{t(u.kind === "RESET" ? "catReset.undoTitle" : "catReset.undoTitleReplace", { date: when })}</p>
        <p className="text-xs text-muted-foreground">{t("catReset.undoBody", { tests: fmt(u.counts.tests), panels: fmt(u.counts.panels), prices: fmt(u.counts.prices), date: until, days: daysLeft(u.expiresAt) })}</p>
      </div>
      <Button size="sm" variant="outline" onClick={() => m.mutate(u.id)} disabled={m.isPending} data-testid="undo-reset">{m.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Undo2 aria-hidden className="size-4" />}{t("catReset.undo")}</Button>
      {m.error instanceof ApiError ? <div className="basis-full"><ErrorNote error={m.error} /></div> : null}
    </div>
  );
}
