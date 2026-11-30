import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Card, Field, Select } from "@/components/ui";
import { PageHeader } from "@/components/common";
import { Note, QState, useGet } from "./lx";

const unitOf = (u?: string) => (u === "percent" ? "%" : u === "minutes" ? "min" : u === "ms" ? "ms" : u === "seconds" ? "s" : "");

/** ADR-085 / KPI_DEFINITIONS.md: every indicator with its exact definition, source and honesty status. Values come only from the API; an empty window says "no data yet", process-local figures say so, and targets are shown as unvalidated proposals. */
export function KpiPage() {
  const { t } = useTranslation();
  const [hours, setHours] = useState("24");
  const defs = useGet<{ definitions: any[] }>(["sli-defs"], "/ops/sli/definitions");
  const q = useGet<any>(["sli", hours], `/ops/sli?windowHours=${hours}`);
  const def = (id: string) => (defs.data?.definitions ?? []).find((d) => d.id === id);
  return (
    <>
      <PageHeader title={t("lx.kpi.title")} sub={t("lx.kpi.sub")} />
      <div className="mb-4 space-y-2"><Note testId="kpi-honesty">{t("lx.kpi.honesty")}</Note></div>
      <Field label={t("lx.kpi.window")} className="mb-4 max-w-xs"><Select value={hours} onChange={(e) => setHours(e.target.value)}>{[["1", "lx.kpi.h1"], ["24", "lx.kpi.h24"], ["168", "lx.kpi.h168"], ["720", "lx.kpi.h720"]].map(([v, k]) => <option key={v} value={v}>{t(k as string)}</option>)}</Select></Field>
      <QState q={q} isEmpty={(d) => !d.indicators?.length} empty={t("lx.kpi.noneAtAll")}>
        {(r) => (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {r.indicators.map((i: any) => {
              const d = def(i.id);
              const entries = Object.entries(i.value ?? {}) as [string, number | string | null][];
              return (
                <Card key={i.id} data-testid="kpi-card" data-status={i.status}>
                  <div className="mb-1 flex flex-wrap items-start justify-between gap-2"><h3 className="text-sm font-semibold">{d?.title ?? i.id}</h3><Badge tone={i.status === "MEASURED" ? "ok" : "muted"}>{t(`lx.kpi.status.${i.status}`)}</Badge></div>
                  {i.status === "MEASURED" ? (
                    <dl className="mb-2 grid grid-cols-2 gap-x-2 gap-y-0.5 text-sm">{entries.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="tabular-nums font-medium">{v == null ? t("lx.kpi.na") : `${v}${/Percent$/.test(k) ? "%" : /Minutes$/.test(k) ? " min" : /Ms$/.test(k) ? " ms" : ""}`}</dd></div>)}</dl>
                  ) : i.status === "NO_DATA" ? <p className="mb-2 text-sm font-medium text-muted-foreground" data-testid="kpi-nodata">{t("lx.kpi.noData")}</p> : <p className="mb-2 text-sm text-muted-foreground">{t("lx.kpi.notHere")}</p>}
                  <p className="text-xs text-muted-foreground">{t("lx.kpi.sample", { n: i.sample })}{i.note ? ` · ${i.note}` : ""}</p>
                  {d ? <details className="mt-2 text-xs"><summary className="cursor-pointer text-primary">{t("lx.kpi.definition")}</summary><p className="mt-1">{d.definition}</p><p className="mt-1 text-muted-foreground">{t("lx.kpi.source")}: {t(`lx.kpi.src.${d.source}`)} · {d.measuredBy}</p><p className="mt-1 text-muted-foreground">{t("lx.kpi.target")}: {d.proposedTarget} <Badge tone="warn">{t("lx.kpi.unvalidated")}</Badge></p><p className="text-muted-foreground">{t("lx.kpi.unit")}: {unitOf(d.unit) || d.unit} · {d.direction === "higher_is_better" ? t("lx.kpi.higher") : t("lx.kpi.lower")}</p></details> : null}
                </Card>
              );
            })}
          </div>
        )}
      </QState>
      {q.data?.honesty ? <p className="mt-4 text-xs text-muted-foreground">{q.data.honesty}</p> : null}
    </>
  );
}
