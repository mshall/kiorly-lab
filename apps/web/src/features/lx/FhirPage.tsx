import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { api, download } from "@/lib/api";
import { Badge, Button, Card, Field, Input, ScrollRegion, Select } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Note, QState, useGet } from "./lx";
import { FHIR_PATIENT_FILTER, FHIR_TYPES, bundleSummary, fhirFileName, fhirSearchPath, previewJson, type FhirType } from "./chain-pure";
import { SwitchCard, switchKey } from "./SwitchCard";

/** L-P1-13 / ADR-093: read-only FHIR R4 export. The screen only calls the real routes (/fhir-export/settings, /fhir/metadata, /fhir/:type, /fhir/:type/:id) and says plainly that the mapping is not validated or certified. */
export function FhirPage() {
  const { t } = useTranslation();
  const st = useGet<any>(switchKey("fhir"), "/fhir-export/settings");
  const [type, setType] = useState<FhirType>("Patient");
  const [patient, setPatient] = useState("");
  const [count, setCount] = useState("50");
  const [page, setPage] = useState("1");
  const [rid, setRid] = useState("");
  const [shown, setShown] = useState<{ label: string; body: any; file: string; path: string } | null>(null);
  const [dlErr, setDlErr] = useState<unknown>(null);
  const on = st.data?.enabled === true;
  const bad = (v: string, min: number, max: number) => !/^\d+$/.test(v) || Number(v) < min || Number(v) > max;
  const countBad = bad(count, 1, 100), pageBad = bad(page, 1, 100000);
  const run = useMutation({
    mutationFn: async (a: { label: string; path: string; file: string }) => ({ ...a, body: await api(a.path) }),
    onSuccess: (r) => setShown({ label: r.label, body: r.body, file: r.file, path: r.path }),
  });
  const searchPath = fhirSearchPath(type, { patient, count, page });
  const summary = shown?.body?.resourceType === "Bundle" ? bundleSummary(shown.body) : null;
  const pv = shown ? previewJson(shown.body) : null;
  return (
    <>
      <PageHeader title={t("lx.fhir.title")} sub={t("lx.fhir.sub")} />
      <div className="space-y-4">
        <Note tone="warn" testId="fhir-not-certified">{t("lx.fhir.notCertified")}</Note>
        <SwitchCard kind="fhir" data={st.data} />
        <QState q={st}>
          {(s) => (
            <Card data-testid="fhir-status">
              <h2 className="mb-2 text-sm font-semibold">{t("lx.fhir.statusTitle")}</h2>
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <div><dt className="text-xs text-muted-foreground">{t("lx.fhir.version")}</dt><dd dir="ltr" className="text-start">{s.fhirVersion}</dd></div>
                <div><dt className="text-xs text-muted-foreground">{t("lx.fhir.access")}</dt><dd><Badge tone="info">{t("lx.fhir.readOnly")}</Badge></dd></div>
                <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">{t("lx.fhir.resources")}</dt><dd className="flex flex-wrap gap-1 pt-1">{(s.resources ?? []).map((r: string) => <Badge key={r} tone="muted"><span dir="ltr">{r}</span></Badge>)}</dd></div>
              </dl>
            </Card>
          )}
        </QState>
        <Card>
          <h2 className="mb-1 text-sm font-semibold">{t("lx.fhir.exportTitle")}</h2>
          <p className="mb-3 text-xs text-muted-foreground">{t("lx.fhir.scopeNote")}</p>
          {!on ? <Note testId="fhir-disabled">{t("lx.fhir.disabledNote")}</Note> : null}
          <form className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => { e.preventDefault(); if (on && !countBad && !pageBad) run.mutate({ label: type, path: searchPath, file: fhirFileName(type, page) }); }}>
            <Field label={t("lx.fhir.type")}><Select value={type} onChange={(e) => setType(e.target.value as FhirType)}>{FHIR_TYPES.map((x) => <option key={x} value={x}>{x}</option>)}</Select></Field>
            <Field label={t("lx.fhir.patient")} hint={FHIR_PATIENT_FILTER[type] ? t("lx.fhir.patientHint") : t("lx.fhir.patientNone")}><Input dir="ltr" value={patient} disabled={!FHIR_PATIENT_FILTER[type]} onChange={(e) => setPatient(e.target.value)} /></Field>
            <Field label={t("lx.fhir.count")} error={countBad ? t("lx.fhir.countBad") : undefined}><Input dir="ltr" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} /></Field>
            <Field label={t("lx.fhir.page")} error={pageBad ? t("lx.fhir.pageBad") : undefined}><Input dir="ltr" inputMode="numeric" value={page} onChange={(e) => setPage(e.target.value)} /></Field>
            <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-4">
              <Button type="submit" disabled={!on || countBad || pageBad || run.isPending}>{t("lx.fhir.request")}</Button>
              <Button type="button" variant="outline" disabled={!on || run.isPending} onClick={() => run.mutate({ label: "CapabilityStatement", path: "/fhir/metadata", file: "fhir-metadata.json" })}>{t("lx.fhir.metadata")}</Button>
            </div>
          </form>
          <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); const id = rid.trim(); if (on && id) run.mutate({ label: `${type}/${id}`, path: `/fhir/${type}/${encodeURIComponent(id)}`, file: fhirFileName(type, 1, id) }); }}>
            <Field label={t("lx.fhir.readOne", { type })}><Input dir="ltr" value={rid} onChange={(e) => setRid(e.target.value)} /></Field>
            <Button type="submit" variant="outline" disabled={!on || !rid.trim() || run.isPending}>{t("lx.fhir.readBtn")}</Button>
          </form>
          <div className="mt-3 space-y-2" aria-live="polite">
            {run.isPending ? <p role="status" className="text-sm text-muted-foreground">{t("lx.loading")}</p> : null}
            <ErrorNote error={run.error ?? dlErr} />
          </div>
        </Card>
        {shown && pv ? (
          <Card data-testid="fhir-result">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold"><span dir="ltr">{shown.label}</span></h2>
              <Button size="sm" variant="outline" onClick={() => { setDlErr(null); download(shown.path, shown.file).catch(setDlErr); }}>{t("lx.fhir.download")}</Button>
            </div>
            {summary ? <p data-testid="fhir-summary" className="mb-2 text-sm">{summary.count === 0 ? t("lx.fhir.emptyBundle") : t("lx.fhir.bundleCount", { n: summary.count })}{summary.hasNext ? ` · ${t("lx.fhir.hasNext")}` : ""}</p> : null}
            <ScrollRegion label={t("lx.fhir.jsonLabel")} className="max-h-96"><pre dir="ltr" data-testid="fhir-json" className="rounded-lg border border-border bg-muted/40 p-3 text-start text-xs">{pv.text}</pre></ScrollRegion>
            {pv.cut ? <p className="mt-1 text-xs text-muted-foreground">{t("lx.fhir.cut")}</p> : null}
          </Card>
        ) : null}
        <Card data-testid="fhir-mapping">
          <h2 className="mb-2 text-sm font-semibold">{t("lx.fhir.mappingTitle")}</h2>
          <ul className="list-disc space-y-1 ps-5 text-sm text-muted-foreground">
            {["released", "withdrawn", "units", "ids", "excluded", "scope", "audit"].map((k) => <li key={k}>{t(`lx.fhir.map.${k}`)}</li>)}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">{t("lx.fhir.mappingDoc")}</p>
        </Card>
      </div>
    </>
  );
}
