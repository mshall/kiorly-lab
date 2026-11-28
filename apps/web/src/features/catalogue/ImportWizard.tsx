import { useId, useRef, useState, type DragEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { api, download, newKey } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Badge, Button, Input, Modal, ScrollRegion, Select, Table, Td, useToast } from "@/components/ui";
import { ErrorNote } from "@/components/common";
import { FIELDS, REQUIRED, bytesToBase64, canApply, confirmMatches, missingFields, type Field, type Mapping, type Mode, type PlanSummary } from "./catalogue-bulk.logic";

interface Uploaded { runId: string; filename: string; format: string; rows: number; mapping: Mapping; missing: Field[]; columns: { index: number; header: string; samples: string[] }[]; sameFileAppliedBefore: string | null; limits: { maxRows: number; maxBytes: number } }
interface Issue { row: number; field: string; level: "error" | "warning"; code: string; message: string }
interface PlanRow { row: number; action: "CREATE" | "UPDATE" | "UNCHANGED" | "SKIP" | "ERROR"; code: string; values: Record<string, unknown>; changes?: { field: string; from: unknown; to: unknown }[]; issues: Issue[] }
interface Preview { runId: string; mode: Mode; hash: string; summary: PlanSummary; issues: Issue[]; issuesTotal: number; rows: { total: number; items: PlanRow[] }; replace: { archiveTests: number; archivePanels: number; archivePrices: number; openOrders: number; confirmName: string; confirmWord: string; undoDays: number } | null }
interface Applied { created: number; updated: number; unchanged: number; skipped: number; skippedInvalid: number; reusedResultFields: number; archived: { tests: number; panels: number; prices: number } | null; replayed: boolean; batchId: string | null; mode: Mode }

const STEPS = ["upload", "map", "review", "done"] as const;
type Step = (typeof STEPS)[number];
const ACTION_TONE = { CREATE: "ok", UPDATE: "info", UNCHANGED: "muted", SKIP: "muted", ERROR: "crit" } as const;
const fmt = (n: number) => new Intl.NumberFormat(document.documentElement.lang === "ar" ? "ar-EG" : "en").format(n);

function Stepper({ step }: { step: Step }) {
  const { t } = useTranslation();
  const idx = STEPS.indexOf(step);
  return (
    <ol className="mb-4 flex items-center gap-1.5 text-xs" aria-label={t("catImport.steps")} data-testid="import-steps">
      {STEPS.map((s, i) => (
        <li key={s} className="flex flex-1 items-center gap-1.5" aria-current={i === idx ? "step" : undefined}>
          <span className={`grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${i < idx ? "bg-[hsl(var(--success))] text-white" : i === idx ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{i < idx ? <CheckCircle2 aria-hidden className="size-4" /> : fmt(i + 1)}</span>
          <span className={`hidden truncate sm:inline ${i === idx ? "font-semibold" : "text-muted-foreground"}`}>{t(`catImport.step.${s}`)}</span>
          {i < STEPS.length - 1 ? <span aria-hidden className="h-px flex-1 bg-border" /> : null}
        </li>
      ))}
    </ol>
  );
}

function Upload_({ onUploaded }: { onUploaded: (u: Uploaded) => void }) {
  const { t } = useTranslation(); const id = useId(); const ref = useRef<HTMLInputElement>(null); const [over, setOver] = useState(false); const [name, setName] = useState("");
  const [dlError, setDlError] = useState<unknown>(null);
  const up = useMutation({
    mutationFn: async (file: File) => api<Uploaded>("/catalogue/bulk-import/runs", { body: { filename: file.name, contentBase64: bytesToBase64(new Uint8Array(await file.arrayBuffer())) } }),
    onSuccess: onUploaded,
  });
  const pick = (f?: File) => { if (!f) return; setName(f.name); up.mutate(f); };
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files[0]); };
  const tpl = async (ext: "csv" | "xlsx") => { setDlError(null); try { await download(`/catalogue/bulk-import/template.${ext}`, `test-catalogue-template.${ext}`); } catch (e) { setDlError(e); } };
  return (
    <div className="space-y-4" data-testid="import-upload">
      <p className="text-sm text-muted-foreground">{t("catImport.lead")}</p>
      <section className="rounded-xl border border-border p-3.5" aria-labelledby={`${id}-t`}>
        <h3 id={`${id}-t`} className="text-sm font-semibold">{t("catImport.templateTitle")}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{t("catImport.templateBody")}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void tpl("xlsx")} data-testid="tpl-xlsx"><FileSpreadsheet aria-hidden className="size-4" />{t("catImport.templateXlsx")}</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void tpl("csv")} data-testid="tpl-csv"><Download aria-hidden className="size-4" />{t("catImport.templateCsv")}</Button>
        </div>
        <ErrorNote error={dlError} />
      </section>
      <div
        className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors ${over ? "border-primary bg-accent" : "border-border"}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}
      >
        <Upload aria-hidden className="mx-auto size-8 text-muted-foreground" />
        <p className="mt-2 text-sm font-medium">{t("catImport.drop")}</p>
        <p className="text-xs text-muted-foreground">{t("catImport.limits")}</p>
        <input ref={ref} id={id} type="file" className="sr-only" aria-label={t("catImport.choose")} accept=".csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} data-testid="import-file" />
        <Button type="button" className="mt-3" onClick={() => ref.current?.click()} disabled={up.isPending} data-testid="import-choose">{up.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Upload aria-hidden className="size-4" />}{up.isPending ? t("catImport.reading", { name }) : t("catImport.choose")}</Button>
      </div>
      <ErrorNote error={up.error} />
    </div>
  );
}

function MapColumns({ up, mapping, setMapping, onNext }: { up: Uploaded; mapping: Mapping; setMapping: (m: Mapping) => void; onNext: () => void }) {
  const { t } = useTranslation();
  const used = new Set(Object.values(mapping).filter((v): v is number => v != null));
  const miss = missingFields(mapping, "UPDATE");
  return (
    <div className="space-y-3" data-testid="import-map">
      <p className="text-sm text-muted-foreground">{t("catImport.mapLead", { name: up.filename, rows: fmt(up.rows) })}</p>
      <ul className="space-y-2">
        {FIELDS.map((f) => (
          <li key={f} className="grid grid-cols-1 gap-1 rounded-lg border border-border p-2.5 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:items-center sm:gap-3">
            <label htmlFor={`map-${f}`} className="text-sm font-medium">{t(`catImport.field.${f}`)}{REQUIRED.includes(f) ? <span aria-hidden className="text-[hsl(var(--danger-text))]"> *</span> : null}{REQUIRED.includes(f) ? <span className="sr-only"> {t("catImport.required")}</span> : null}</label>
            <div className="min-w-0">
              <Select id={`map-${f}`} value={mapping[f] ?? ""} onChange={(e) => setMapping({ ...mapping, [f]: e.target.value === "" ? null : Number(e.target.value) })} data-testid={`map-${f}`}>
                <option value="">{t("catImport.notMapped")}</option>
                {up.columns.map((c) => <option key={c.index} value={c.index} disabled={used.has(c.index) && mapping[f] !== c.index}>{c.header || t("catImport.column", { n: c.index + 1 })}</option>)}
              </Select>
              {mapping[f] != null ? <p className="mt-1 truncate text-xs text-muted-foreground" dir="auto"><bdi>{up.columns[mapping[f]!]?.samples.join(" · ")}</bdi></p> : null}
            </div>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{t("catImport.noIntervals")}</p>
      {miss.length ? <p className="text-sm text-[hsl(var(--danger-text))]" role="alert" data-testid="map-missing">{t("catImport.missing", { fields: miss.map((f) => t(`catImport.field.${f}`)).join(", ") })}</p> : null}
      <div className="flex justify-end"><Button onClick={onNext} disabled={miss.length > 0} data-testid="map-next">{t("catImport.next")}</Button></div>
    </div>
  );
}

interface ReviewProps { up: Uploaded; mode: Mode; pv: Preview | null; setPv: (f: (p: Preview | null) => Preview | null) => void; stale: boolean; setStale: (v: boolean) => void; run: { isPending: boolean; error: unknown; mutate: (m: Mode) => void }; onChoose: (m: Mode) => void; onBack: () => void; onApplied: (a: Applied) => void; onRemap: () => void }

function Review({ up, mode, pv, setPv, stale, setStale, run, onChoose, onBack, onApplied, onRemap }: ReviewProps) {
  const { t } = useTranslation(); const { can } = useAuth(); const id = useId();
  const [skipInvalid, setSkipInvalid] = useState(false); const [typed, setTyped] = useState(""); const [ack, setAck] = useState(false);
  const [filter, setFilter] = useState<"all" | "errors" | "changes">("all"); const [key] = useState(newKey); const [dlError, setDlError] = useState<unknown>(null);
  const rows = useMutation({ mutationFn: (f: string) => api<{ total: number; items: PlanRow[] }>(`/catalogue/bulk-import/runs/${up.runId}/rows?filter=${f}&limit=200`), onSuccess: (r) => setPv((p) => (p ? { ...p, rows: r } : p)) });
  const apply = useMutation({
    mutationFn: () => api<Applied>(`/catalogue/bulk-import/runs/${up.runId}/apply`, { body: { previewHash: pv!.hash, skipInvalid: skipInvalid || undefined, confirmText: mode === "REPLACE" ? typed : undefined, acknowledgeOpenOrders: ack || undefined }, idempotencyKey: key }),
    onSuccess: onApplied,
    onError: (e: unknown) => { if ((e as { code?: string }).code === "STALE_PREVIEW") setStale(true); },
  });
  const choose = (m: Mode) => { setTyped(""); setAck(false); setSkipInvalid(false); onChoose(m); };
  const s = pv?.summary;
  const ok = canApply({ summary: s, stale, pending: apply.isPending || run.isPending, skipInvalid, mode, typed, confirmName: pv?.replace?.confirmName ?? "", confirmWord: pv?.replace?.confirmWord ?? "RESET", ackOpenOrders: ack, openOrders: pv?.replace?.openOrders ?? 0 });
  const errReport = async () => { setDlError(null); try { await download(`/catalogue/bulk-import/runs/${up.runId}/errors.csv`, "catalogue-import-problems.csv"); } catch (e) { setDlError(e); } };
  const modes: { id: Mode; show: boolean }[] = [{ id: "ADD_ONLY", show: true }, { id: "UPDATE", show: true }, { id: "REPLACE", show: can("catalogue.reset") }];
  return (
    <div className="space-y-4" data-testid="import-review">
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-semibold">{t("catImport.modeTitle")}</legend>
        {modes.filter((m) => m.show).map((m) => (
          <div key={m.id} className={`flex items-start gap-3 rounded-xl border p-3 ${mode === m.id ? (m.id === "REPLACE" ? "border-[hsl(var(--danger-text))] bg-[hsl(var(--danger-text)/0.06)]" : "border-primary bg-accent/60") : "border-border"}`}>
            <input id={`${id}-m-${m.id}`} type="radio" name={`${id}-mode`} className="mt-1 size-4 shrink-0" checked={mode === m.id} onChange={() => choose(m.id)} aria-describedby={`${id}-d-${m.id}`} data-testid={`mode-${m.id}`} />
            <div className="min-w-0"><label htmlFor={`${id}-m-${m.id}`} className="block cursor-pointer text-sm font-medium">{t(`catImport.mode.${m.id}.title`)}</label><p id={`${id}-d-${m.id}`} className="text-xs text-muted-foreground">{t(`catImport.mode.${m.id}.body`)}</p></div>
          </div>
        ))}
      </fieldset>

      {run.isPending ? <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status" data-testid="import-checking"><Loader2 aria-hidden className="size-4 animate-spin" />{t("catImport.checking")}</div> : null}
      <ErrorNote error={run.error} />
      {run.error && (run.error as { code?: string }).code === "MAPPING_INCOMPLETE" ? <Button variant="outline" size="sm" onClick={onRemap}>{t("catImport.fixMapping")}</Button> : null}

      {pv && s ? (
        <div className="space-y-3" aria-live="polite">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("catImport.dryRun")}</p>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-5" data-testid="import-summary">
            {([["create", "ok"], ["update", "info"], ["unchanged", "muted"], ["skip", "muted"], ["errors", "crit"]] as const).map(([k, tone]) => (
              <li key={k} className="rounded-lg border border-border p-2.5 text-center"><bdi className="block text-xl font-semibold tabular-nums" data-testid={`sum-${k}`}>{fmt(s[k])}</bdi><Badge tone={tone}>{t(`catImport.sum.${k}`)}</Badge></li>
            ))}
          </ul>
          {pv.replace ? (
            <div className="rounded-xl border border-[hsl(var(--danger-text)/0.4)] bg-[hsl(var(--danger-text)/0.07)] p-3.5 text-sm" data-testid="replace-box">
              <p className="flex items-center gap-2 font-semibold text-[hsl(var(--danger-text))]"><AlertTriangle aria-hidden className="size-4" />{t("catImport.replaceTitle")}</p>
              <p className="mt-1">{t("catImport.replaceBody", { tests: fmt(pv.replace.archiveTests), panels: fmt(pv.replace.archivePanels), prices: fmt(pv.replace.archivePrices), days: pv.replace.undoDays })}</p>
              {pv.replace.openOrders > 0 ? <label className="mt-2 flex min-h-11 items-start gap-2"><input type="checkbox" className="mt-1 size-4" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="replace-ack" /><span>{t("catReset.openAck")} ({fmt(pv.replace.openOrders)})</span></label> : null}
              <label htmlFor={`${id}-c`} className="mt-2 block text-sm font-medium">{t("catReset.confirmLabel", { word: pv.replace.confirmWord })}</label>
              <p className="mb-1 text-xs text-muted-foreground"><bdi className="font-mono">{pv.replace.confirmName}</bdi></p>
              <Input id={`${id}-c`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" aria-invalid={typed !== "" && !confirmMatches(typed, pv.replace.confirmName, pv.replace.confirmWord)} data-testid="replace-confirm" />
            </div>
          ) : null}

          {s.errors + s.warnings > 0 || pv.rows.total > 0 ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label={t("catImport.filter")} className="inline-flex overflow-hidden rounded-lg border border-input">
                  {(["all", "errors", "changes"] as const).map((f) => <button key={f} type="button" aria-pressed={filter === f} onClick={() => { setFilter(f); rows.mutate(f); }} className={`min-h-9 px-3 text-xs font-medium ${filter === f ? "bg-primary text-primary-foreground" : "bg-card hover:bg-accent"}`} data-testid={`filter-${f}`}>{t(`catImport.filters.${f}`)}</button>)}
                </div>
                {s.errors + s.warnings > 0 ? <Button type="button" variant="outline" size="sm" onClick={() => void errReport()} data-testid="import-errors-csv"><Download aria-hidden className="size-4" />{t("catImport.errorReport")}</Button> : null}
              </div>
              <ErrorNote error={dlError} />
              <ScrollRegion label={t("catImport.rowsLabel")} className="max-h-72 rounded-lg border border-border">
                <Table head={[t("catImport.col.row"), t("catImport.col.code"), t("catImport.col.name"), t("catImport.col.action"), t("catImport.col.notes")]}>
                  {pv.rows.items.map((r) => (
                    <tr key={r.row} data-testid={`prow-${r.row}`}>
                      <Td className="tabular-nums" dir="ltr">{fmt(r.row)}</Td><Td className="font-mono" dir="ltr">{r.code}</Td><Td className="max-w-[12rem] truncate" dir="auto">{String(r.values.nameEn ?? r.values.nameAr ?? "")}</Td>
                      <Td><Badge tone={ACTION_TONE[r.action]}>{t(`catImport.action.${r.action}`)}</Badge></Td>
                      <Td className="text-xs">{r.issues.map((i) => <span key={i.code + i.field} className={`block ${i.level === "error" ? "text-[hsl(var(--danger-text))]" : "text-muted-foreground"}`} data-testid={`issue-${r.row}-${i.code}`}>{t(`catImport.issue.${i.code}`, { defaultValue: i.message })}</span>)}{r.changes?.length ? <span className="block text-muted-foreground">{r.changes.map((c) => t(`catImport.field.${c.field}`)).join(", ")}</span> : null}</Td>
                    </tr>
                  ))}
                </Table>
              </ScrollRegion>
              {pv.rows.total > pv.rows.items.length ? <p className="text-xs text-muted-foreground">{t("catImport.moreRows", { shown: fmt(pv.rows.items.length), total: fmt(pv.rows.total) })}</p> : null}
            </div>
          ) : null}

          {s.errors > 0 ? <label className="flex min-h-11 items-start gap-2 text-sm"><input type="checkbox" className="mt-1 size-4" checked={skipInvalid} onChange={(e) => setSkipInvalid(e.target.checked)} data-testid="import-skip-invalid" /><span>{t("catImport.skipInvalid", { n: fmt(s.errors) })}</span></label> : null}
          {stale ? <p className="rounded-lg bg-[hsl(var(--warning)/0.12)] p-2.5 text-sm" role="alert" data-testid="import-stale">{t("catImport.stale")} <Button size="sm" variant="outline" onClick={() => run.mutate(mode)}>{t("catImport.recheck")}</Button></p> : null}
        </div>
      ) : null}
      {!stale ? <ErrorNote error={apply.error} /> : null}
      {apply.isPending ? <div className="space-y-1.5" role="status" data-testid="import-progress"><div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full w-1/3 animate-pulse rounded-full bg-primary" /></div><p className="text-xs text-muted-foreground">{t("catImport.applying", { n: fmt((s?.create ?? 0) + (s?.update ?? 0)) })}</p></div> : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        <Button type="button" variant="ghost" onClick={onBack} disabled={apply.isPending}>{t("catImport.back")}</Button>
        <Button type="button" variant={mode === "REPLACE" ? "destructive" : "default"} disabled={!ok} onClick={() => apply.mutate()} data-testid="import-apply" aria-busy={apply.isPending}>
          {apply.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}{apply.isPending ? t("catImport.importing") : t("catImport.apply", { n: fmt(s ? s.create + s.update : 0) })}
        </Button>
      </div>
    </div>
  );
}

function Done({ a, onClose }: { a: Applied; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-4 text-center" data-testid="import-done">
      <span className="mx-auto grid size-12 place-items-center rounded-full bg-[hsl(var(--success)/0.14)] text-[hsl(var(--success))]"><CheckCircle2 aria-hidden className="size-7" /></span>
      <h3 className="text-lg font-semibold">{a.created + a.updated === 0 ? t("catImport.doneNothing") : t("catImport.doneTitle")}</h3>
      <ul className="mx-auto grid max-w-md grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        {([["created", a.created], ["updated", a.updated], ["unchanged", a.unchanged], ["skipped", a.skipped + a.skippedInvalid]] as const).map(([k, n]) => <li key={k} className="rounded-lg border border-border p-2"><bdi className="block text-lg font-semibold tabular-nums" data-testid={`done-${k}`}>{fmt(n)}</bdi><span className="text-xs text-muted-foreground">{t(`catImport.done.${k}`)}</span></li>)}
      </ul>
      {a.reusedResultFields > 0 ? <p className="text-xs text-muted-foreground">{t("catImport.reused", { n: fmt(a.reusedResultFields) })}</p> : null}
      {a.mode === "REPLACE" && a.archived ? <p className="text-sm">{t("catImport.replaceDone", { tests: fmt(a.archived.tests) })}</p> : null}
      <p className="text-xs text-muted-foreground">{t("catImport.nextSteps")}</p>
      <Button onClick={onClose} data-testid="import-close">{t("catImport.finish")}</Button>
    </div>
  );
}

function Wizard({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(); const qc = useQueryClient(); const toast = useToast();
  const [step, setStep] = useState<Step>("upload"); const [up, setUp] = useState<Uploaded | null>(null); const [mapping, setMapping] = useState<Mapping>({}); const [res, setRes] = useState<Applied | null>(null);
  const [mode, setMode] = useState<Mode>("ADD_ONLY"); const [pv, setPv] = useState<Preview | null>(null); const [stale, setStale] = useState(false);
  const run = useMutation({
    mutationFn: (m: Mode) => api<Preview>(`/catalogue/bulk-import/runs/${up!.runId}/preview`, { body: { mode: m, mapping } }),
    onSuccess: (r) => { setPv(r); setStale(false); },
  });
  const check = (m: Mode) => { setMode(m); setPv(null); run.mutate(m); };
  return (
    <div>
      <Stepper step={step} />
      {step === "upload" ? <Upload_ onUploaded={(u) => { setUp(u); setMapping(u.mapping); setStep("map"); }} /> : null}
      {step === "map" && up ? <MapColumns up={up} mapping={mapping} setMapping={setMapping} onNext={() => { setStep("review"); check("ADD_ONLY"); }} /> : null}
      {step === "review" && up ? <Review up={up} mode={mode} pv={pv} setPv={setPv} stale={stale} setStale={setStale} run={run} onChoose={check} onBack={() => setStep("map")} onRemap={() => setStep("map")} onApplied={(a) => { void qc.invalidateQueries(); toast(t("catImport.toast")); setRes(a); setStep("done"); }} /> : null}
      {step === "done" && res ? <Done a={res} onClose={onClose} /> : null}
    </div>
  );
}

export function ImportWizard({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  return <Modal open={open} onClose={onClose} title={t("catImport.title")} xl>{open ? <Wizard onClose={onClose} /> : null}</Modal>;
}
