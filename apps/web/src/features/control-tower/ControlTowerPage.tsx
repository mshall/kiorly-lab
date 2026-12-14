import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { num } from "@/lib/format";
import { Badge, Card, Field, Select, Table, Td } from "@/components/ui";
import { PageHeader, StatusBadge } from "@/components/common";
import { StatCard } from "@/brand/ui-kit";
import { Note, QState, useGet } from "@/features/lx/lx";

/** V5 Laboratory Control Tower: read-only snapshot from `GET /control-tower` (no reorder drafts; quality findings stay OFF until launch). */
export function ControlTowerPage() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const [windowHours, setWindowHours] = useState("4");
  const [labId, setLabId] = useState("");
  const qs = `windowHours=${windowHours}${labId ? `&labId=${labId}` : ""}`;
  const q = useGet<any>(["control-tower", windowHours, labId], `/control-tower?${qs}`);
  const tatKeys = ["ON_TRACK", "AT_RISK", "BREACHED", "NO_TARGET"] as const;
  return (
    <>
      <PageHeader title={t("tower.title")} sub={t("tower.sub")} />
      <div className="mb-4 space-y-2">
        <Note testId="tower-honesty">{t("tower.honesty")}</Note>
        <Note tone="warn">{t("tower.flagsOff")}</Note>
      </div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={t("tower.window")} className="max-w-xs">
          <Select value={windowHours} onChange={(e) => setWindowHours(e.target.value)}>
            {[["1", "tower.h1"], ["4", "tower.h4"], ["12", "tower.h12"], ["24", "tower.h24"]].map(([v, k]) => (
              <option key={v} value={v}>{t(k)}</option>
            ))}
          </Select>
        </Field>
        {(me?.labs.length ?? 0) > 1 ? (
          <Field label={t("tower.branch")} className="max-w-xs">
            <Select value={labId} onChange={(e) => setLabId(e.target.value)}>
              <option value="">{t("tower.allBranches")}</option>
              {me!.labs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
        ) : null}
      </div>
      <QState q={q} empty={t("tower.none")}>
        {(r) => (
          <div className="space-y-6" data-testid="control-tower-snapshot">
            <p className="text-xs text-muted-foreground">{t("tower.generated", { at: new Date(r.generatedAt).toLocaleString() })}</p>
            <section>
              <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{t("tower.turnaround")}</h2>
              <div className="mb-2 grid grid-cols-2 gap-3 md:grid-cols-4">
                {tatKeys.map((k) => (
                  <StatCard key={k} label={t(`status.${k}`)} value={num(r.turnaround?.[k] ?? 0)} tone={k === "BREACHED" ? "bad" : k === "AT_RISK" ? "warn" : "neutral"} />
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{r.turnaround?.method}</p>
              {r.turnaround?.truncated ? <p className="mt-1 text-xs font-medium text-[hsl(var(--warning-text))]">{t("tower.truncated", { n: r.turnaround.scanned })}</p> : null}
              {r.turnaround?.bySection?.length ? (
                <Table className="mt-3" head={[t("tower.section"), t("status.AT_RISK"), t("status.BREACHED")]}>
                  {r.turnaround.bySection.map((row: any) => (
                    <tr key={row.section}>
                      <Td>{t(`work.sections.${row.section}`, { defaultValue: row.section })}</Td>
                      <Td className="tabular-nums">{num(row.AT_RISK)}</Td>
                      <Td className="tabular-nums">{num(row.BREACHED)}</Td>
                    </tr>
                  ))}
                </Table>
              ) : null}
            </section>
            <section className="grid gap-4 lg:grid-cols-2">
              <Card>
                <h2 className="mb-3 text-sm font-semibold">{t("tower.specimens")}</h2>
                <CountRows data={r.specimens} />
              </Card>
              <Card>
                <h2 className="mb-3 text-sm font-semibold">{t("tower.orderItems")}</h2>
                <CountRows data={r.orderItems} />
              </Card>
            </section>
            <section>
              <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{t("tower.criticals")}</h2>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                <StatCard label={t("tower.unacknowledged")} value={num(r.criticals?.unacknowledged ?? 0)} tone={(r.criticals?.unacknowledged ?? 0) > 0 ? "bad" : "neutral"} />
                <StatCard label={t("tower.pastDeadline")} value={num(r.criticals?.pastDeadline ?? 0)} tone={(r.criticals?.pastDeadline ?? 0) > 0 ? "bad" : "neutral"} />
                <StatCard label={t("tower.escalated")} value={num(r.criticals?.escalated ?? 0)} tone={(r.criticals?.escalated ?? 0) > 0 ? "warn" : "neutral"} />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">{r.criticals?.note}</p>
              {(r.criticals?.unacknowledged ?? 0) > 0 ? <Link className="mt-2 inline-block text-sm text-primary" to="/critical">{t("tower.openCritical")}</Link> : null}
            </section>
            <section>
              <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{t("tower.analyzers")}</h2>
              <p className="mb-2 text-xs text-muted-foreground">{r.analyzers?.method}</p>
              {r.analyzers?.instruments?.length ? (
                <Table head={[t("tower.instrument"), t("tower.availability"), t("tower.recentResults")]}>
                  {r.analyzers.instruments.map((i: any) => (
                    <tr key={i.id}>
                      <Td>{i.name}</Td>
                      <Td>{i.available ? <Badge tone="ok">{t("tower.available")}</Badge> : <Badge tone="crit">{t(`tower.unavail.${i.unavailableBecause}`)}</Badge>}</Td>
                      <Td className="tabular-nums">{num(i.recentResults)}</Td>
                    </tr>
                  ))}
                </Table>
              ) : <p className="text-sm text-muted-foreground">{t("common.none")}</p>}
              {r.analyzers?.suggestions?.length ? (
                <div className="mt-4 space-y-2">
                  <h3 className="text-sm font-semibold">{t("tower.suggestions")}</h3>
                  {r.analyzers.suggestions.map((s: any, idx: number) => (
                    <Note key={idx} tone="warn">{s.reason} <Badge tone="warn">{t("tower.approvalOnly")}</Badge></Note>
                  ))}
                </div>
              ) : null}
            </section>
            <section>
              <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{t("tower.qualityFindings")}</h2>
              {r.qualityFindings?.enabled ? (
                <p className="text-sm">{t("tower.qualityOn")}</p>
              ) : (
                <p className="text-sm text-muted-foreground">{t("tower.qualityOff")}</p>
              )}
            </section>
            {r.honesty ? <p className="text-xs text-muted-foreground">{r.honesty}</p> : null}
          </div>
        )}
      </QState>
    </>
  );
}

function CountRows({ data }: { data?: Record<string, number> }) {
  const { t } = useTranslation();
  const entries = Object.entries(data ?? {}).filter(([, n]) => n > 0).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return <p className="text-sm text-muted-foreground">{t("common.none")}</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {entries.map(([status, n]) => (
        <span key={status} className="inline-flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm">
          <StatusBadge value={status} /><span className="tabular-nums font-medium">{n}</span>
        </span>
      ))}
    </div>
  );
}