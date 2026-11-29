import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { download } from "@/lib/api";
import { dOnly, dt, money, num } from "@/lib/format";
import { Badge, Button, Field, Input, Modal, Select, Table, Tabs, Td, Textarea } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Note, QState, call, csv, put, useAct, useFields, useGet } from "./lx";

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** ADR-090: one report over all branches the signed-in person may see, plus scheduled CSV exports. Figures come from stored records; a branch with no activity shows zeros, not estimates. */
export function ConsolidatedPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [tab, setTab] = useState("report");
  return (
    <>
      <PageHeader title={t("lx.cr.title")} sub={t("lx.cr.sub")} />
      <Tabs tabs={[{ id: "report", label: t("lx.cr.report") }, { id: "scheduled", label: t("lx.cr.scheduled") }]} value={tab} onChange={setTab} />
      {tab === "report" ? <Report /> : <Scheduled canRun={can("exports.run")} />}
    </>
  );
}

function Report() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const now = new Date();
  const [from, setFrom] = useState(iso(new Date(now.getTime() - 30 * 86_400_000)));
  const [to, setTo] = useState(iso(now));
  const [applied, setApplied] = useState({ from, to });
  const [dlErr, setDlErr] = useState<unknown>(null);
  const bad = from > to;
  const q = useGet<any>(["consolidated", applied.from, applied.to], `/reports/consolidated?from=${applied.from}&to=${applied.to}`);
  const cur = me?.tenant.currency;
  return (
    <div className="space-y-3">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!bad) setApplied({ from, to }); }}>
        <Field label={t("lx.cr.from")}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label={t("lx.cr.to")} error={bad ? t("lx.cr.badRange") : undefined}><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Button type="submit" disabled={bad}>{t("lx.cr.apply")}</Button>
        <Button type="button" variant="outline" disabled={bad} onClick={() => { setDlErr(null); download(`/reports/consolidated?from=${applied.from}&to=${applied.to}&format=csv`, "consolidated.csv").catch(setDlErr); }}>{t("lx.cr.csv")}</Button>
      </form>
      <ErrorNote error={dlErr} />
      <QState q={q} isEmpty={(d) => !d.branches?.length} empty={t("lx.cr.none")}>
        {(r) => {
          const cols: [string, string][] = [["orders", "orders"], ["testsOrdered", "testsOrdered"], ["specimensCollected", "specimens"], ["specimensRejected", "rejected"], ["resultsReleased", "released"], ["reportsSigned", "signed"], ["criticalAlerts", "critical"]];
          const row = (b: any, total?: boolean) => <tr key={b.labId ?? "total"} data-testid={total ? "consolidated-total" : "consolidated-row"} className={total ? "font-semibold" : ""}><Td>{total ? t("lx.cr.total") : b.branch}</Td>{cols.map(([k]) => <Td key={k} className="tabular-nums">{num(b[k], 0)}</Td>)}<Td className="tabular-nums">{money(b.invoiced, cur)}</Td><Td className="tabular-nums">{money(b.collected, cur)}</Td><Td className="tabular-nums">{b.medianTatMinutes == null ? t("lx.kpi.noData") : `${b.medianTatMinutes} ${t("lx.cr.min")}`}</Td></tr>;
          return (
            <>
              <Table head={[t("lx.cr.branch"), ...cols.map(([, l]) => t(`lx.cr.cols.${l}`)), t("lx.cr.invoiced"), t("lx.cr.collected"), t("lx.cr.tat")]}>{[...r.branches.map((b: any) => row(b)), row(r.totals, true)]}</Table>
              <p className="text-xs text-muted-foreground">{r.note}</p>
            </>
          );
        }}
      </QState>
    </div>
  );
}

function Scheduled({ canRun }: { canRun: boolean }) {
  const { t, i18n } = useTranslation();
  const q = useGet<any[]>(["scheduled"], "/scheduled-reports");
  const [add, setAdd] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const toggle = useAct((v: { id: string; active: boolean }) => put(`/scheduled-reports/${v.id}/active`, { active: v.active }));
  const runDue = useAct(() => call("/scheduled-reports/run-due"), { okKey: "lx.cr.ran" });
  return (
    <div className="space-y-3">
      <Note>{t("lx.cr.scheduleNote")}</Note>
      {canRun ? <div className="flex flex-wrap gap-2"><Button onClick={() => setAdd(true)}>{t("lx.cr.newSchedule")}</Button><Button variant="outline" disabled={runDue.isPending} onClick={() => runDue.mutate()}>{t("lx.cr.runDue")}</Button></div> : null}
      <ErrorNote error={toggle.error ?? runDue.error ?? err} />
      <QState q={q} empty={t("lx.cr.noSchedules")}>
        {(rows) => (
          <Table head={[t("lx.pol.kind"), t("lx.cr.frequency"), t("lx.cr.recipients"), t("lx.cr.next"), t("lx.cr.last"), t("lx.cr.lastRuns"), t("common.status"), ""]}>
            {rows.map((s) => (
              <tr key={s.id} data-testid="schedule-row">
                <Td className="font-medium">{s.name}</Td><Td>{t(`lx.cr.freq.${s.frequency}`)}</Td><Td className="max-w-48 text-xs">{s.recipients?.join(", ")}</Td><Td>{dOnly(s.nextRunAt, i18n.language)}</Td><Td>{s.lastRunAt ? dt(s.lastRunAt, i18n.language) : t("lx.cr.never")}</Td>
                <Td>{(s.runs ?? []).length ? <span className="flex flex-col gap-1">{s.runs.map((r: any) => <Button key={r.id} size="sm" variant="ghost" onClick={() => download(`/scheduled-reports/runs/${r.id}/download`, `export-${String(r.ranAt).slice(0, 10)}.csv`).catch(setErr)}>{dOnly(r.ranAt, i18n.language)} · {t("lx.cr.rows", { n: r.rows })}</Button>)}</span> : "-"}</Td>
                <Td><Badge tone={s.active ? "ok" : "muted"}>{s.active ? t("lx.par.on") : t("lx.par.off")}</Badge></Td>
                <Td className="text-end">{canRun ? <Button size="sm" variant="outline" onClick={() => toggle.mutate({ id: s.id, active: !s.active })}>{s.active ? t("lx.cr.pause") : t("lx.net.activate")}</Button> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      {add ? <ScheduleForm onClose={() => setAdd(false)} /> : null}
    </div>
  );
}

function ScheduleForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ name: "", frequency: "WEEKLY", recipients: "" });
  const emails = csv(x.f.recipients);
  const badMail = x.shown && (!emails.length || emails.some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)));
  const save = useAct(() => call("/scheduled-reports", { name: x.f.name, frequency: x.f.frequency, recipients: emails }), { done: onClose });
  return (
    <Modal open onClose={onClose} title={t("lx.cr.newSchedule")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); const m = x.missing(["name", "recipients"]); if (!m.length && emails.every((e2) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e2))) save.mutate(); }}>
        <Field label={t("lx.cr.name")} error={x.err("name", true, t("lx.required"))}><Input value={x.f.name} onChange={x.set("name")} /></Field>
        <Field label={t("lx.cr.frequency")}><Select value={x.f.frequency} onChange={x.set("frequency")}>{["DAILY", "WEEKLY", "MONTHLY"].map((f) => <option key={f} value={f}>{t(`lx.cr.freq.${f}`)}</option>)}</Select></Field>
        <Field label={t("lx.cr.recipients")} hint={t("lx.cr.recipientsHint")} error={badMail ? t("lx.cr.badMail") : undefined}><Textarea rows={2} dir="ltr" value={x.f.recipients} onChange={x.set("recipients")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div>
      </form>
    </Modal>
  );
}
