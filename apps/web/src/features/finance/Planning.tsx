import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "@/lib/api";
import { money, today } from "@/lib/format";
import { Button, Card, CardTitle, Field, Input, Select } from "@/components/ui";
import { ErrorNote } from "@/components/common";

type Briefing = { headline: string; lines: string[]; dir: "rtl" | "ltr" };
type Outcome = { servedUnits: number; revenueMinor: number; costMinor: number; marginMinor: number };
type Sim = { status: "OK" | "UNSUPPORTED"; missing: string[]; baseline: Outcome | null; scenario: Outcome | null; deltaMarginMinor: number | null; assumptions: string[]; limitations: string[]; projection?: Projection };
type Projection = { periods: { month: string; demandUnits: number | null; baselineMarginMinor: number | null; scenarioMarginMinor: number | null }[]; seasonality: "LAST_YEAR" | "NOT_ENOUGH_HISTORY"; backtest: { months: number; meanAbsErrorBps: number } | null };
const TYPES = ["PRICE", "STAFFING", "HOURS", "EQUIPMENT"] as const;

/** The briefing as it would read (nothing is sent) and a what-if estimate over the period's records (nothing changes). */
export function Planning({ from }: { from: string }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language.startsWith("ar") ? "ar" : "en", unit = 100;
  const [cadence, setCadence] = useState("daily");
  const [f, setF] = useState({ type: "PRICE", price: "", capacityDelta: "", costDelta: "", capacity: "", fixed: "", noShow: "" });
  const [periods, setPeriods] = useState("");
  const briefing = useQuery({ queryKey: ["fi-briefing", cadence, locale], queryFn: () => api<Briefing>(`/fi/briefing?cadence=${cadence}&locale=${locale}`) });
  const minor = (v: string) => Math.round(Number(v) * unit);
  const scenario = () => ({
    change: f.type === "PRICE" ? { type: f.type, priceMinor: minor(f.price) } : { type: f.type, capacityDeltaUnits: Math.round(Number(f.capacityDelta)), costDeltaMinor: minor(f.costDelta) },
    assumptions: { ...(f.capacity ? { capacityUnits: Math.round(Number(f.capacity)) } : {}), ...(f.fixed ? { fixedCostMinor: minor(f.fixed) } : {}), ...(f.noShow ? { noShowBps: Math.round(Number(f.noShow) * 100) } : {}) },
    ...(periods ? { periods: Number(periods) } : {}),
  });
  const run = useMutation({ mutationFn: () => api<Sim>(`/fi/simulate?from=${from}&to=${today()}`, { body: scenario() }) });
  const input = (k: keyof typeof f) => <Field key={k} label={t(`fi.plan.${k}`)}><Input inputMode="decimal" dir="ltr" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>;
  const cash = (v: number) => <bdi>{money(v / unit, undefined, i18n.language)}</bdi>;
  const r = run.data;
  return (
    <>
      <Card>
        <CardTitle>{t("fi.plan.briefing")}</CardTitle>
        <Field label={t("fi.plan.cadence")}><Select value={cadence} onChange={(e) => setCadence(e.target.value)}>{["daily", "weekly"].map((c) => <option key={c} value={c}>{t(`fi.plan.${c}`)}</option>)}</Select></Field>
        <ErrorNote error={briefing.error} />
        {briefing.data ? <div dir={briefing.data.dir} className="mt-2 text-sm"><p className="font-medium">{briefing.data.headline}</p><ul>{briefing.data.lines.map((l) => <li key={l}>{l}</li>)}</ul></div> : null}
        <p className="mt-2 text-xs text-muted-foreground">{t("fi.plan.notSent")}</p>
      </Card>
      <Card>
        <CardTitle>{t("fi.plan.whatIf")}</CardTitle>
        <form className="grid gap-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); run.mutate(); }}>
          <Field label={t("fi.plan.type")}><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{TYPES.map((x) => <option key={x} value={x}>{t(`fi.plan.t.${x}`)}</option>)}</Select></Field>
          {f.type === "PRICE" ? input("price") : <>{input("capacityDelta")}{input("costDelta")}</>}
          {(["capacity", "fixed", "noShow"] as const).map(input)}
          <Field label={t("fi.plan.months")}><Select value={periods} onChange={(e) => setPeriods(e.target.value)}>{["", "3", "6", "12"].map((n) => <option key={n} value={n}>{n || "—"}</option>)}</Select></Field>
          <Button type="submit" disabled={run.isPending}>{t("fi.plan.run")}</Button>
        </form>
        <ErrorNote error={run.error} />
        {r ? <div className="mt-2 text-sm" role="status">
          {r.status === "OK" && r.baseline && r.scenario ? <p>{t("fi.plan.margin")}: {cash(r.baseline.marginMinor)} → {cash(r.scenario.marginMinor)} ({cash(r.deltaMarginMinor ?? 0)})</p> : <p>{t("fi.plan.missing")}: <bdi>{r.missing.join(", ")}</bdi></p>}
          {r.projection ? <>
            <ul>{r.projection.periods.map((p) => <li key={p.month}><bdi dir="ltr">{p.month}</bdi> · {t("fi.plan.units", { n: p.demandUnits ?? "—" })} · {p.baselineMarginMinor === null ? "—" : cash(p.baselineMarginMinor)} → {p.scenarioMarginMinor === null ? "—" : cash(p.scenarioMarginMinor)}</li>)}</ul>
            <p className="text-xs text-muted-foreground">{t(`fi.plan.season.${r.projection.seasonality}`)} {r.projection.backtest ? t("fi.plan.backtest", { pct: Math.round(r.projection.backtest.meanAbsErrorBps / 100), n: r.projection.backtest.months }) : t("fi.plan.noBacktest")}</p>
          </> : null}
          <ul className="text-xs text-muted-foreground" dir="ltr">{[...r.assumptions, ...r.limitations].map((x) => <li key={x}>{x}</li>)}</ul>
        </div> : null}
      </Card>
    </>
  );
}
