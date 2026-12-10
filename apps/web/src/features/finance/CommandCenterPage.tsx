import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dOnly, money, today } from "@/lib/format";
import { Badge, Button, Card, CardTitle, Field, Input, Table, Td } from "@/components/ui";
import { EmptyState } from "@/brand/ui-kit";
import { ErrorNote, PageHeader } from "@/components/common";
import { SharedFinance } from "./SharedFinance";

type Metric = { id: string; value: number | null; unit: "money_minor" | "count" | "minutes" | "percent_bps"; currency: string | null; basis: string; kind: "ACTUAL" | "ESTIMATED" | "UNKNOWN"; formula: string; source: string; period: { from?: string; to?: string; asOf?: string }; freshness: string | null; coverage: { known: number; total: number }; knownPartMinor?: number };
const DRILL = new Set(["revenue.booked", "cash.collected", "receivables.open", "cost.reagents", "cost.sendout", "cost.per_test", "instrument.activity", "turnaround"]);
const key = (id: string) => id.replace(/\./g, "_");
const HIDDEN = new Set(["testId", "orderItemId", "nameAr"]);

/** Command center (what needs a person) and the financial read models with their formula, basis, source and freshness. */
export function CommandCenterPage() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const [from, setFrom] = useState(() => new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10));
  const [to, setTo] = useState(today());
  const [open, setOpen] = useState<string | null>(null);
  const finance = can("billing.read");
  const shared = can("fi.view");
  const attention = useQuery({ queryKey: ["command-center"], queryFn: () => api<{ items: { id: string; severity: string; count: number; oldestAt: string | null; route: string; hidden: boolean; mandatory: boolean }[] }>("/command-center"), refetchInterval: 60_000 });
  const intel = useQuery({ queryKey: ["intel", from, to], queryFn: () => api<{ truncated: boolean; metrics: Metric[] }>(`/finance/intelligence?from=${from}&to=${to}`), enabled: finance });
  const rows = useQuery({ queryKey: ["intel-rows", open, from, to], queryFn: () => api<{ currency: string; rows: Record<string, unknown>[] }>(`/finance/intelligence/${open}?from=${from}&to=${to}`), enabled: finance && !!open });
  const when = (v: string | null) => (v ? new Date(v).toLocaleString(i18n.language) : "-");
  const show = (m: Metric) => {
    if (m.value == null) return t("cc.unknown");
    if (m.unit === "money_minor") return money(m.value / 100, m.currency ?? undefined, i18n.language);
    if (m.unit === "percent_bps") return `${(m.value / 100).toLocaleString(i18n.language)}%`;
    return m.unit === "minutes" ? `${m.value.toLocaleString(i18n.language)} ${t("cc.minutes")}` : m.value.toLocaleString(i18n.language);
  };
  const cell = (k: string, v: unknown, currency: string) => {
    if (v == null) return k.endsWith("Minor") ? t("cc.unknown") : "-";
    if (k.endsWith("Minor")) return money(Number(v) / 100, currency, i18n.language);
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) return when(v);
    return String(v);
  };
  const [customize, setCustomize] = useState(false);
  const all = attention.data?.items ?? [];
  const waiting = all.filter((i) => i.count > 0 && !i.hidden);
  const save = async (order: string[], hidden: string[]) => { await api("/command-center/layout", { method: "PUT", body: { order, hidden } }); await attention.refetch(); };
  const hiddenIds = all.filter((i) => i.hidden).map((i) => i.id);
  const move = (at: number, by: number) => { const order = all.map((i) => i.id); [order[at], order[at + by]] = [order[at + by]!, order[at]!]; return save(order, hiddenIds); };
  return (
    <>
      <PageHeader title={t("cc.title")} sub={t("cc.sub")} />
      <Card>
        <CardTitle>{t("cc.attention")}</CardTitle>
        <Button variant="outline" size="sm" aria-expanded={customize} onClick={() => setCustomize(!customize)}>{customize ? t("cc.done") : t("cc.customize")}</Button>
        {customize ? (
          <ul className="my-2 divide-y">
            {all.map((i, at) => (
              <li key={i.id} className="flex flex-wrap items-center gap-2 py-1">
                <span className="flex-1">{t(`cc.item.${key(i.id)}`)}</span>
                <Button variant="outline" size="sm" disabled={at === 0} aria-label={`${t("cc.up")}: ${t(`cc.item.${key(i.id)}`)}`} onClick={() => move(at, -1)}>↑</Button>
                <Button variant="outline" size="sm" disabled={at === all.length - 1} aria-label={`${t("cc.down")}: ${t(`cc.item.${key(i.id)}`)}`} onClick={() => move(at, 1)}>↓</Button>
                {i.mandatory ? <Badge tone="muted">{t("cc.always")}</Badge> : <Button variant="outline" size="sm" onClick={() => save(all.map((x) => x.id), i.hidden ? hiddenIds.filter((x) => x !== i.id) : [...hiddenIds, i.id])}>{i.hidden ? t("cc.show") : t("cc.hide")}</Button>}
              </li>
            ))}
            <li className="py-1"><Button variant="outline" size="sm" onClick={() => save([], [])}>{t("cc.restore")}</Button></li>
          </ul>
        ) : null}
        <ErrorNote error={attention.error} />
        {attention.data && !waiting.length ? <EmptyState title={t("cc.none")} /> : null}
        <ul className="divide-y">
          {waiting.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-3 py-2">
              <Badge tone={i.severity === "CRITICAL" ? "crit" : i.severity === "HIGH" ? "warn" : "info"}>{i.count.toLocaleString(i18n.language)}</Badge>
              <span className="flex-1">{t(`cc.item.${key(i.id)}`)}</span>
              {i.oldestAt ? <span className="text-sm opacity-70">{t("cc.oldest")}: {dOnly(i.oldestAt)}</span> : null}
              <Link className="underline" to={i.route}>{t("cc.open")}</Link>
            </li>
          ))}
        </ul>
      </Card>
      {finance ? (
        <section className="mt-4 space-y-3">
          <h2 className="text-lg font-semibold">{t("cc.metrics")}</h2>
          <div className="flex flex-wrap items-end gap-3"><Field label={t("common.from")}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label={t("common.to")}><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field></div>
          <ErrorNote error={intel.error} />
          {intel.data?.truncated ? <p role="alert">{t("cc.truncated")}</p> : null}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {intel.data?.metrics.map((m) => (
              <Card key={m.id} data-testid={`metric-${m.id}`}>
                <CardTitle>{t(`cc.metric.${key(m.id)}`)}</CardTitle>
                <p className="text-2xl font-semibold">{show(m)}</p>
                <p className="mt-1"><Badge tone={m.kind === "UNKNOWN" ? "warn" : "muted"}>{t(`cc.${m.kind.toLowerCase()}`)}</Badge> <span className="text-sm">{t(`cc.basis.${m.basis}`)}</span></p>
                {m.knownPartMinor != null ? <p className="text-sm">{t("cc.known")}: {money(m.knownPartMinor / 100, m.currency ?? undefined, i18n.language)}</p> : null}
                <dl className="mt-2 text-xs opacity-80">
                  <div><dt className="inline font-medium">{t("cc.formula")}: </dt><dd className="inline">{t(`cc.how.${key(m.id)}`)}</dd></div>
                  <div><dt className="inline font-medium">{t("cc.source")}: </dt><dd className="inline" dir="ltr">{m.source}</dd></div>
                  <div><dt className="inline font-medium">{m.period.asOf ? t("cc.asOf") : t("cc.period")}: </dt><dd className="inline">{m.period.asOf ? when(m.period.asOf) : `${m.period.from} / ${m.period.to}`}</dd></div>
                  <div><dt className="inline font-medium">{t("cc.freshness")}: </dt><dd className="inline">{when(m.freshness)}</dd></div>
                  <div><dt className="inline font-medium">{t("cc.coverage")}: </dt><dd className="inline">{m.coverage.known} / {m.coverage.total}</dd></div>
                </dl>
                {DRILL.has(m.id) ? <Button variant="outline" size="sm" className="mt-2" onClick={() => setOpen(open === m.id ? null : m.id)}>{open === m.id ? t("cc.hide") : t("cc.details")}</Button> : null}
              </Card>
            ))}
          </div>
          {open && rows.data ? (
            <Card>
              <CardTitle>{t(`cc.metric.${key(open)}`)}</CardTitle>
              {rows.data.rows.length ? (
                <div className="overflow-x-auto">
                  <Table head={Object.keys(rows.data.rows[0]!).filter((k) => !HIDDEN.has(k)).map((k) => t(`cc.col.${k}`))}>
                    {rows.data.rows.map((r, n) => (
                      <tr key={n}>{Object.entries(r).filter(([k]) => !HIDDEN.has(k)).map(([k, v]) => <Td key={k}>{cell(k, v, rows.data!.currency)}</Td>)}</tr>
                    ))}
                  </Table>
                </div>
              ) : <EmptyState title={t("cc.noRows")} />}
              <ErrorNote error={rows.error} />
            </Card>
          ) : null}
        </section>
      ) : null}
      {shared ? <SharedFinance from={from} /> : null}
    </>
  );
}
