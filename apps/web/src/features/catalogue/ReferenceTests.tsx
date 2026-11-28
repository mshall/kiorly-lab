import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Badge, Button, Empty, Field, Input, Modal, Select, Spinner, Table, Td, useToast } from "@/components/ui";
import { ErrorNote } from "@/components/common";
import { adoptBody, emptyReason, type RefStatus, type RefTest } from "./reference-tests.logic";

interface ListPage { items: RefTest[]; nextCursor: string | null }
const Q = ["reference-tests"] as const;
const SECTIONS = ["GENERAL", "HEMATOLOGY", "CHEMISTRY", "IMMUNOLOGY", "SEROLOGY", "COAGULATION", "URINALYSIS", "MICROBIOLOGY", "HISTOPATHOLOGY", "CYTOLOGY", "MOLECULAR"];
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString(document.documentElement.lang || "en", { dateStyle: "medium", timeStyle: "short" }) : "");
const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : "");

/** The LOINC licence requires this wording wherever LOINC content is shown, plus the release in use. */
function LoincNotice({ s }: { s: RefStatus }) {
  const { t } = useTranslation();
  return (
    <aside className="rounded-lg border border-border bg-muted/50 p-3 text-xs text-muted-foreground" data-testid="loinc-notice" aria-label={t("refTests.notice")}>
      <p dir="ltr" lang="en">{s.loincNotice}</p>
      <p className="mt-1">{t("refTests.release", { version: s.loincVersion ?? t("refTests.none") })} <a className="underline" href="http://loinc.org/license" target="_blank" rel="noreferrer noopener">{t("refTests.licenceLink")}</a></p>
    </aside>
  );
}

function SyncLine({ s, canSync }: { s: RefStatus; canSync: boolean }) {
  const { t } = useTranslation(); const qc = useQueryClient(); const toast = useToast();
  const m = useMutation({ mutationFn: () => api<{ status: string }>("/catalogue/reference/sync", { method: "POST", body: {} }), onSuccess: (r) => { toast(t(`refTests.sync.${r.status}`, { defaultValue: t("refTests.sync.done") })); void qc.invalidateQueries({ queryKey: Q }); } });
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="ref-sync">
      <span>{s.lastStatus === "FAILED" ? <span className="text-[hsl(var(--danger-text))]" role="status">{t("refTests.sync.failed")} {s.lastSyncAt ? t("refTests.sync.keptFrom", { when: fmt(s.lastSyncAt) }) : ""}</span> : s.lastSyncAt ? t("refTests.sync.last", { when: fmt(s.lastSyncAt) }) : t("refTests.sync.never")}</span>
      {canSync && s.configured && <Button size="sm" variant="ghost" onClick={() => m.mutate()} disabled={m.isPending} data-testid="ref-sync-now">{t("refTests.sync.now")}</Button>}
    </div>
  );
}

function AdoptModal({ row, onClose }: { row: RefTest | null; onClose: () => void }) {
  const { t } = useTranslation();
  return <Modal open={!!row} onClose={onClose} title={t("refTests.adoptTitle")} wide>{row && <AdoptForm key={row.itemKey} row={row} onClose={onClose} />}</Modal>;
}

function AdoptForm({ row, onClose }: { row: RefTest; onClose: () => void }) {
  const { t, i18n } = useTranslation(); const qc = useQueryClient(); const toast = useToast();
  const [f, setF] = useState({ code: row.loincNum, nameEn: row.nameEn, nameAr: row.nameAr ?? "", specimenType: row.system ?? "", section: row.suggestedSection, price: "", tatMinutes: "", unit: row.exampleUcumUnits ?? "", fastingRequired: false });
  const m = useMutation({
    mutationFn: () => api(`/catalogue/reference/tests/${encodeURIComponent(row.itemKey)}/adopt`, { body: adoptBody(f) }),
    onSuccess: () => { toast(t("refTests.adopted")); void qc.invalidateQueries(); onClose(); },
  });
  const bad = !f.code.trim() || !f.specimenType.trim() || f.price.trim() === "" || Number.isNaN(Number(f.price)) || Number(f.price) < 0;
  void i18n;
  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!bad) m.mutate(); }} data-testid="adopt-form">
      <div className="rounded-lg bg-muted/60 p-3 text-sm sm:col-span-2">
        <div className="font-medium"><bdi className="font-mono">{row.loincNum}</bdi> {row.nameEn}</div>
        <p className="mt-1 text-xs text-muted-foreground">{t("refTests.adoptNote")}</p>
      </div>
      <Field label={t("refTests.ownCode")} hint={t("refTests.ownCodeHint")}><Input dir="ltr" value={f.code} maxLength={32} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} data-testid="adopt-code" /></Field>
      <Field label={t("cat.specimen")} hint={t("refTests.specimenHint")}><Input value={f.specimenType} onChange={(e) => setF({ ...f, specimenType: e.target.value })} data-testid="adopt-specimen" /></Field>
      <Field label={t("cat.nameEn")}><Input value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} /></Field>
      <Field label={t("cat.nameAr")} hint={row.nameAr ? t("refTests.arabicHint") : undefined}><Input dir="rtl" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} /></Field>
      <Field label={t("refTests.section")} hint={t("refTests.sectionHint")}><Select value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })}>{SECTIONS.map((s) => <option key={s} value={s}>{s}</option>)}</Select></Field>
      <Field label={t("common.price")} hint={t("refTests.priceHint")}><Input type="number" min="0" step="0.01" dir="ltr" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} data-testid="adopt-price" /></Field>
      <Field label={t("cat.tat")}><Input type="number" min="1" dir="ltr" value={f.tatMinutes} onChange={(e) => setF({ ...f, tatMinutes: e.target.value })} /></Field>
      <Field label={t("cat.unit")} hint={t("refTests.unitHint")}><Input dir="ltr" value={f.unit} maxLength={20} onChange={(e) => setF({ ...f, unit: e.target.value })} data-testid="adopt-unit" /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.fastingRequired} onChange={(e) => setF({ ...f, fastingRequired: e.target.checked })} />{t("orders.fasting")}</label>
      <p className="text-xs text-muted-foreground sm:col-span-2">{t("refTests.noIntervals")}</p>
      {row.externalCopyrightNotice && <p className="rounded border border-border bg-muted/50 p-2 text-xs sm:col-span-2" data-testid="third-party-notice">{row.externalCopyrightNotice}</p>}
      <div className="space-y-2 sm:col-span-2"><ErrorNote error={m.error} />{codeOf(m.error) === "ALREADY_ADOPTED" && <p className="text-sm">{t("refTests.alreadyAdopted")}</p>}</div>
      <div className="flex justify-end gap-2 sm:col-span-2"><Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={m.isPending || bad} data-testid="adopt-submit">{t("refTests.adopt")}</Button></div>
    </form>
  );
}

function ChangesPanel() {
  const { t } = useTranslation(); const qc = useQueryClient();
  const q = useQuery({ queryKey: [...Q, "changes"], queryFn: () => api<{ items: Array<{ testId: string; code: string; testName: string; itemKey: string; withdrawn: boolean; deprecated: boolean; currentVersion: number; adoptedVersion: number }> }>("/catalogue/reference/changes") });
  const ack = useMutation({ mutationFn: (id: string) => api(`/catalogue/reference/changes/${id}/acknowledge`, { method: "POST", body: {} }), onSuccess: () => void qc.invalidateQueries({ queryKey: Q }) });
  if (!q.data?.items.length) return null;
  return (
    <section className="rounded-xl border border-border p-3" aria-label={t("refTests.changes.title")} data-testid="changes-panel">
      <h3 className="text-sm font-semibold">{t("refTests.changes.title")}</h3><p className="mb-2 text-xs text-muted-foreground">{t("refTests.changes.hint")}</p>
      <ErrorNote error={ack.error} />
      <ul className="space-y-1 text-sm">{q.data.items.map((c) => <li key={c.testId} className="flex flex-wrap items-center justify-between gap-2"><span><bdi className="font-mono">{c.code}</bdi> {c.testName} {c.deprecated && <Badge tone="warn">{t("refTests.deprecated")}</Badge>} {c.withdrawn && <Badge tone="crit">{t("refTests.withdrawn")}</Badge>}</span><Button size="sm" variant="outline" onClick={() => ack.mutate(c.testId)}>{t("refTests.changes.ack")}</Button></li>)}</ul>
    </section>
  );
}

/** The LOINC based reference tests inside the Test catalogue: read-only for every lab, default view. */
export function ReferenceTests() {
  const { t, i18n } = useTranslation(); const { can, flagOn } = useAuth();
  const [q, setQ] = useState(""); const [applied, setApplied] = useState(""); const [cls, setCls] = useState(""); const [sys, setSys] = useState(""); const [adopted, setAdopted] = useState(""); const [dep, setDep] = useState(false); const [open, setOpen] = useState<RefTest | null>(null);
  useEffect(() => { const id = setTimeout(() => setApplied(q), 300); return () => clearTimeout(id); }, [q]);
  const st = useQuery({ queryKey: [...Q, "status"], queryFn: () => api<RefStatus>("/catalogue/reference/status"), refetchInterval: 60_000 });
  const facets = useQuery({ queryKey: [...Q, "facets"], queryFn: () => api<{ class: string[]; system: string[] }>("/catalogue/reference/facets") });
  const list = useInfiniteQuery({
    queryKey: [...Q, "tests", applied, cls, sys, adopted, dep], initialPageParam: "" as string,
    queryFn: ({ pageParam }) => { const p = new URLSearchParams(); if (applied) p.set("q", applied); if (cls) p.set("class", cls); if (sys) p.set("system", sys); if (adopted) p.set("adopted", adopted); if (dep) p.set("deprecated", "true"); if (pageParam) p.set("cursor", pageParam); p.set("limit", "50"); return api<ListPage>(`/catalogue/reference/tests?${p}`); },
    getNextPageParam: (l) => l.nextCursor ?? undefined,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const s = st.data; const reason = emptyReason(s);
  const writable = can("catalogue.write") && flagOn("lab.module");
  const name = (r: RefTest) => (i18n.language === "ar" && r.nameAr ? r.nameAr : r.nameEn);
  return (
    <div className="mt-3 space-y-4" data-testid="reference-tests">
      {s && (
        <div className="space-y-2 rounded-xl border border-border p-3">
          <div className="flex flex-wrap items-center gap-2"><h2 className="text-base font-semibold">{t("refTests.title")}</h2><Badge tone="info" data-testid="read-only-badge">{t("refTests.readOnly")}</Badge><Badge tone="pulse">LOINC</Badge>
            <Badge tone={s.licenceCode === "TEST_FIXTURE" ? "crit" : s.licenceCode ? "ok" : "warn"}>{s.licenceCode ? t(`refTests.licence.${s.licenceCode}`, { defaultValue: s.licenceCode }) : t("refTests.licence.PENDING")}</Badge>
            {s.asOf && <span className="text-xs text-muted-foreground" data-testid="ref-asof">{t("refTests.asOf")}: <bdi>{s.asOf}</bdi></span>}
            {s.loincVersion && <span className="text-xs text-muted-foreground" data-testid="ref-version">{t("refTests.version")}: <bdi>{s.loincVersion}</bdi></span>}</div>
          <SyncLine s={s} canSync={writable} /><LoincNotice s={s} />
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[14rem] flex-1"><label className="sr-only" htmlFor="rt-q">{t("common.search")}</label><Input id="rt-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("refTests.searchHint")} data-testid="ref-search" /></div>
        <Select aria-label={t("refTests.class")} value={cls} onChange={(e) => setCls(e.target.value)} className="w-44"><option value="">{t("refTests.allClasses")}</option>{facets.data?.class.map((x) => <option key={x} value={x}>{x}</option>)}</Select>
        <Select aria-label={t("refTests.system")} value={sys} onChange={(e) => setSys(e.target.value)} className="w-44"><option value="">{t("refTests.allSystems")}</option>{facets.data?.system.map((x) => <option key={x} value={x}>{x}</option>)}</Select>
        <Select aria-label={t("refTests.adoptFilter")} value={adopted} onChange={(e) => setAdopted(e.target.value)} className="w-44"><option value="">{t("common.all")}</option><option value="true">{t("refTests.inMyCatalogue")}</option><option value="false">{t("refTests.notAdopted")}</option></Select>
        <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={dep} onChange={(e) => setDep(e.target.checked)} />{t("refTests.showDeprecated")}</label>
      </div>
      <ErrorNote error={list.error} />
      {list.isLoading ? <Spinner /> : rows.length === 0 ? (reason ? <div data-testid="ref-empty"><Empty>{t(`refTests.empty.${reason}.title`)}</Empty><p className="mt-1 text-center text-sm text-muted-foreground">{t(`refTests.empty.${reason}.hint`)}</p></div> : <Empty>{t("refTests.noMatch")}</Empty>) : (
        <Table head={[t("refTests.col.loinc"), t("common.name"), t("refTests.col.component"), t("cat.specimen"), t("refTests.col.unit"), t("refTests.col.state"), ""]}>
          {rows.map((r) => (
            <tr key={r.itemKey} data-testid={`ref-row-${r.itemKey}`}>
              <Td className="font-mono" dir="ltr">{r.loincNum}</Td>
              <Td><div className="font-medium leading-tight">{name(r)}</div>{r.nameAr && i18n.language !== "ar" && <div className="text-xs text-muted-foreground" dir="rtl" lang="ar">{r.nameAr}</div>}{r.externalCopyrightNotice && <div className="mt-0.5 text-[11px] text-muted-foreground" data-testid={`third-party-${r.itemKey}`}>{r.externalCopyrightNotice}</div>}</Td>
              <Td className="text-muted-foreground">{r.component ?? ""}</Td><Td className="text-muted-foreground">{r.system ?? ""}</Td><Td dir="ltr">{r.exampleUcumUnits ?? ""}</Td>
              <Td><div className="flex flex-wrap gap-1">{r.status === "WITHDRAWN" ? <Badge tone="crit">{t("refTests.withdrawn")}</Badge> : r.loincStatus === "DEPRECATED" ? <Badge tone="warn">{t("refTests.deprecated")}</Badge> : <Badge tone="ok">{t("refTests.active")}</Badge>}{r.adoptedTestId && <Badge tone="info">{t("refTests.inMyCatalogue")}</Badge>}</div><div className="text-[11px] text-muted-foreground" dir="ltr">v{r.version} · {r.sourceAsOf}</div></Td>
              <Td className="text-end">{writable && r.status === "ACTIVE" && r.loincStatus !== "DEPRECATED" && !r.adoptedTestId && <Button size="sm" onClick={() => setOpen(r)} data-testid={`adopt-${r.itemKey}`}>{t("refTests.adopt")}</Button>}</Td>
            </tr>
          ))}
        </Table>
      )}
      {list.hasNextPage && <div className="text-center"><Button variant="outline" size="sm" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} data-testid="ref-more">{t("refTests.loadMore")}</Button></div>}
      <ChangesPanel />
      <AdoptModal row={open} onClose={() => setOpen(null)} />
    </div>
  );
}
