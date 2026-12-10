import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, ApiError } from "@/lib/api";
import { money, today } from "@/lib/format";
import { Card, CardBoard, CardLabel, Stat } from "@/brand/cards/Cards";
import { ErrorNote } from "@/components/common";
import { Planning } from "./Planning";

type Text = { facts: string[]; possibleCauses: string[]; recommendedActions: string[] };
type Finding = Text & { ar: Text; ruleId: string; dedupeKey: string; title: { en: string; ar: string }; evidence: { sourceType: string; sourceId: string }[]; impact: { amountMinor: number; currency: string; kind: string } | null };
type Metric = { id: string; label: string; status: "OK" | "INSUFFICIENT_DATA" | "UNSUPPORTED"; valueMinor: number | null; currency: string; nature: "ACTUAL" | "ESTIMATED"; formula: string; from: string; to: string; completenessBps: number; freshAsOf: string | null; sources: { sourceType: string; sourceId: string }[] };
type View = {
  dir: "rtl" | "ltr"; notChecked: string[];
  sections: {
    howIsBusiness: Metric[]; whatChanged: { id: string; label: string; deltaMinor: number | null; comparable: boolean }[];
    moneyLost: Finding[]; waste: Finding[]; needsAttention: Finding[];
    actions: { id: string; ruleId: string; status: string; ownerRole: string; dueAt: string | null; facts: string[] }[];
    valueDelivered: Record<string, unknown>;
  };
};

/** The shared Financial Intelligence view (@kiorex/engines), the same blocks in every product. Hidden while its flag is off. Read only here. */
export function SharedFinance({ from }: { from: string }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const q = useQuery({
    queryKey: ["fi", from, ar],
    queryFn: () => api<View>(`/fi/command-center?from=${from}&to=${today()}&locale=${ar ? "ar" : "en"}`).catch((e) => { if (e instanceof ApiError && e.status === 403) return null; throw e; }),
  });
  if (q.error) return <ErrorNote error={q.error} />;
  if (!q.data) return null;
  const s = q.data.sections, cash = (minor: number, c: string) => money(minor / 100, c, i18n.language);
  const findings: [string, Finding[]][] = [["fi.moneyLost", s.moneyLost], ["fi.waste", s.waste], ["fi.attention", s.needsAttention]];
  return (
    <section className="mt-4 space-y-3" data-testid="shared-finance" aria-labelledby="fi-title">
      <h2 id="fi-title" className="text-lg font-semibold">{t("fi.title")}</h2>
      <CardBoard>
        {s.howIsBusiness.map((m, i) => {
          const change = s.whatChanged.find((c) => c.id === m.id);
          return (
            <Card key={m.id} index={i} size="dense">
              <CardLabel>{m.label}</CardLabel>
              <Stat value={m.valueMinor} unknownLabel={t("fi.unavailable")} format={(n) => cash(n, m.currency)} />
              <p className="text-xs">{m.status === "OK" ? t(`fi.${m.nature.toLowerCase()}`) : t(`fi.status.${m.status}`)} · {t("fi.completeness")} {(m.completenessBps / 100).toLocaleString(i18n.language)}%</p>
              {change?.comparable && change.deltaMinor != null ? <p className="text-xs">{t("fi.change")}: <bdi>{cash(change.deltaMinor, m.currency)}</bdi></p> : null}
              <details className="text-xs"><summary>{t("fi.how")}</summary><p dir="ltr">{m.formula}</p><p>{m.from} / {m.to} · {m.freshAsOf ? new Date(m.freshAsOf).toLocaleString(i18n.language) : "-"}</p><p dir="ltr">{m.sources.slice(0, 5).map((x) => `${x.sourceType}:${x.sourceId}`).join(", ")}</p></details>
            </Card>
          );
        })}
      </CardBoard>
      {findings.map(([title, list]) => (
        <Card key={title} critical>
          <CardLabel>{t(title)}</CardLabel>
          {list.length ? (
            <ul className="divide-y">
              {list.map((f) => { const text = ar ? f.ar : f; return (
                <li key={f.dedupeKey} className="py-2 text-sm">
                  <p className="font-medium">{ar ? f.title.ar : f.title.en}{f.impact ? <> · <bdi>{cash(f.impact.amountMinor, f.impact.currency)}</bdi></> : null}</p>
                  <p>{text.facts.join(" ")}</p>
                  <p>{t("fi.causes")}: {text.possibleCauses.join(" · ")}</p>
                  <p>{t("fi.suggested")}: {text.recommendedActions.join(" · ")}</p>
                  <p className="text-xs" dir="ltr">{f.evidence.slice(0, 5).map((x) => `${x.sourceType}:${x.sourceId}`).join(", ")}</p>
                </li>
              ); })}
            </ul>
          ) : <p className="text-sm">{t("fi.noneFound")}</p>}
        </Card>
      ))}
      <Card>
        <CardLabel>{t("fi.actions")}</CardLabel>
        {s.actions.length ? <ul className="divide-y">{s.actions.map((a) => <li key={a.id} className="py-2 text-sm"><bdi>{a.ruleId}</bdi> · {t(`fi.state.${a.status}`)} · <bdi>{a.ownerRole}</bdi>{a.dueAt ? ` · ${new Date(a.dueAt).toLocaleDateString(i18n.language)}` : ""}</li>)}</ul> : <p className="text-sm">{t("fi.noActions")}</p>}
      </Card>
      <Planning from={from} />
      {q.data.notChecked.length ? <p className="text-sm">{t("fi.notChecked")}: <bdi>{q.data.notChecked.join(", ")}</bdi></p> : null}
    </section>
  );
}
