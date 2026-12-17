/**
 * Builds the options for the licensed Twinlit dashboard from the laboratory's own figures. Nothing here is invented: every number is read from
 * `/dashboard` and `/dashboard/trend`, an empty period is a real zero, and what cannot be known is left out rather than guessed.
 */
export type DashSnapshot = {
  ordersByStatus: Record<string, number>; openQcBlocks: number; openCriticalAlerts: number;
  resultsAwaitingTechValidation: number; resultsAwaitingMedicalValidation: number; signedNotReleased: number;
  tat: { total: number; ok: number; atRisk: number; breached: number; doneOnTime: number; doneLate: number };
};
export type DashTrend = { days: number; labels: string[]; orders: number[]; previous: number[] };
type T = (key: string, vars?: Record<string, string | number>) => string;

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const EMPTY_SLOT = { title: "", badge: "", items: [] as never[] };

export function twinlitOptions(snap: DashSnapshot, trend: DashTrend, t: T, lang: string, scheme: "light" | "dark" = "light"): Record<string, unknown> {
  const nf = lang === "ar" ? "ar-EG" : "en-US";
  const total = sum(trend.orders), before = sum(trend.previous);
  const day = new Intl.DateTimeFormat(nf, { day: "numeric", month: "short", timeZone: "UTC" });
  const labels = trend.labels.map((d) => day.format(new Date(`${d}T00:00:00Z`)));
  const delta = before > 0 ? `${total >= before ? "+" : "−"}${Math.round((Math.abs(total - before) / before) * 100)}%` : "–";
  const tat = snap.tat;
  const onTarget = tat.ok + tat.doneOnTime;
  const pct = tat.total > 0 ? Math.round((onTarget / tat.total) * 100) : 0;
  const attention = snap.openCriticalAlerts + snap.openQcBlocks;
  const statuses = Object.entries(snap.ordersByStatus).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const n = (v: number) => v.toLocaleString(nf);
  const kpi = {
    title: t("dashtw.ordersPerDay"), value: total, locale: nf, decimals: 0, delta, good: total >= before,
    note: t("dashtw.vsPrevious", { n: trend.days }), series: trend.orders, compare: trend.previous, compareLabel: t("dashtw.previousDays", { n: trend.days }), labels,
    breakdown: [[t("dashtw.today"), n(trend.orders.at(-1) ?? 0), "blue"], [t("dashtw.yesterday"), n(trend.orders.at(-2) ?? 0), "violet"]],
  };
  const gauge = {
    title: t("dashtw.tatOnTarget"), value: pct, label: tat.total > 0 ? t("dashtw.tatOf", { a: n(onTarget), b: n(tat.total) }) : t("dashtw.noTests"), action: "",
    stats: [[t("dash.tatAtRisk"), tat.atRisk, ""], [t("dash.tatBreached"), tat.breached, ""], [t("dashtw.doneLate"), tat.doneLate, ""]],
    status: [[t("dash.openCritical"), n(snap.openCriticalAlerts)], [t("dash.openBlocks"), n(snap.openQcBlocks)]],
  };
  const alert = { title: t("dashtw.attention"), big: String(attention), unit: t("dashtw.open"), line: t("dashtw.attentionLine", { a: snap.openCriticalAlerts, b: snap.openQcBlocks }), action: "" };
  const feed = { title: t("dash.ordersByStatus"), items: statuses.map(([s, c]) => ({ icon: "ClipboardList", color: "t1", title: t(`status.${s}`), sub: t("dashtw.orders"), time: n(c) })) };
  const insight = {
    title: t("dashtw.today2"),
    parts: [
      [n(snap.resultsAwaitingTechValidation + snap.resultsAwaitingMedicalValidation), "blue"], t("dashtw.awaitValidation"),
      [n(snap.signedNotReleased), "violet"], t("dashtw.awaitRelease"),
    ],
  };
  const both = <X,>(x: X) => ({ work: x, life: x });
  return {
    note: t("dashtw.note"), label: t("dashtw.label"), live: false, single: true, side: "life", scheme, hide: ["rings", "range", "sleep"],
    accent: { life: "#3730A3", work: "#3730A3" },
    ui: { work: t("dashtw.label"), life: t("dashtw.label"), side: t("dashtw.label"), edit: t("common.edit"), done: t("common.save"), widget: t("dashtw.widget"), remove: t("common.remove"), range: t("dashtw.range"), chart: t("dashtw.chart") },
    data: {
      greeting: both({ title: t("dashtw.label"), sub: t("dashtw.note") }),
      kpi: both(kpi), gauge: both(gauge), alert: both(alert), feed: both(feed), insight: both(insight),
      // present only because the dashboard expects every slot's data; these three slots are hidden and never shown
      rings: both(EMPTY_SLOT), range: both({ title: "", value: 0, unit: "", min: 0, max: 1, decimals: 0, note: "" }),
      sleep: { title: "", bed: 0, score: 0, stages: [{ k: "", tone: "t1" }, { k: "", tone: "t1" }, { k: "", tone: "t1" }, { k: "", tone: "t1" }], segs: [[0, 0, 1]] },
    },
  };
}
