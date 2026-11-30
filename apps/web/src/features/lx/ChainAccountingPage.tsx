import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { dOnly, money, num } from "@/lib/format";
import { Badge, Button, Card, Field, Input, Table, Td } from "@/components/ui";
import { PageHeader } from "@/components/common";
import { Note, QState, useGet } from "./lx";
import { rangeBad } from "./chain-pure";
import { SwitchCard, switchKey } from "./SwitchCard";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const COLS = ["invoices", "grossSales", "discounts", "revenue", "vatLines", "refunds", "collectedTotal", "reagentCost", "expenses", "netBeforeUnallocated", "procurementCommitted"] as const;

/** ADR-093 consolidated accounting across branches: the same definitions as the organisation finance summary, one row per branch and a total. Not an audited statement; the screen says so. */
export function ChainAccountingPage() {
  const { t, i18n } = useTranslation();
  const { me } = useAuth();
  const sw = useGet<{ enabled: boolean }>(switchKey("chain"), "/chain-management/settings");
  const on = sw.data?.enabled === true;
  const now = new Date();
  const [from, setFrom] = useState(iso(new Date(now.getTime() - 30 * 86_400_000)));
  const [to, setTo] = useState(iso(now));
  const [applied, setApplied] = useState({ from, to });
  const bad = rangeBad(from, to);
  const q = useGet<any>(["accounting", applied.from, applied.to], `/reports/accounting-consolidated?from=${applied.from}&to=${applied.to}`, on);
  const cur = q.data?.currency ?? me?.tenant.currency;
  return (
    <>
      <PageHeader title={t("lx.ac.title")} sub={t("lx.ac.sub")} />
      <div className="space-y-4">
        <Note tone="warn" testId="ac-not-audited">{t("lx.ac.notAudited")}</Note>
        <SwitchCard kind="chain" data={sw.data} />
        {!on ? (sw.isSuccess ? <Note testId="ac-disabled">{t("lx.ac.disabled")}</Note> : null) : (
          <>
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!bad) setApplied({ from, to }); }}>
              <Field label={t("lx.cr.from")}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label={t("lx.cr.to")} error={bad ? t("lx.cr.badRange") : undefined}><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
              <Button type="submit" disabled={bad}>{t("lx.cr.apply")}</Button>
            </form>
            <QState q={q} isEmpty={(d) => !d.branches?.length} empty={t("lx.ac.none")}>
              {(r) => {
                const cell = (k: (typeof COLS)[number], o: any) => <Td key={k} className="tabular-nums">{k === "invoices" ? num(o[k], 0) : money(o[k], cur)}</Td>;
                const recDiff = r.reconciliation?.difference ?? 0;
                return (
                  <div className="space-y-3">
                    <p className="text-xs text-muted-foreground" data-testid="ac-period">{t("lx.ac.period", { from: dOnly(r.period?.from, i18n.language), to: dOnly(r.period?.to, i18n.language), cur })}</p>
                    <Table head={[t("lx.pr.branch"), ...COLS.map((c) => t(`lx.ac.cols.${c}`)), t("lx.ac.margin")]}>
                      {[
                        ...r.branches.map((b: any) => <tr key={b.labId} data-testid="ac-row"><Td className="font-medium">{b.branch}</Td>{COLS.map((c) => cell(c, b))}<Td className="tabular-nums">{b.marginPercent == null ? t("lx.kpi.noData") : `${num(b.marginPercent, 1)}%`}</Td></tr>),
                        <tr key="total" data-testid="ac-total" className="font-semibold"><Td>{t("lx.cr.total")}</Td>{COLS.map((c) => (c === "netBeforeUnallocated" ? <Td key={c} className="tabular-nums">{money(r.totals.netOperating, cur)}</Td> : cell(c, r.totals)))}<Td className="tabular-nums">{r.totals.marginPercent == null ? t("lx.kpi.noData") : `${num(r.totals.marginPercent, 1)}%`}</Td></tr>,
                      ]}
                    </Table>
                    <div className="grid gap-3 md:grid-cols-2">
                      <Card data-testid="ac-unallocated"><h3 className="mb-1 text-sm font-semibold">{t("lx.ac.unallocated")}</h3><p className="mb-2 text-xs text-muted-foreground">{t("lx.ac.unallocatedNote")}</p>
                        <dl className="space-y-1 text-sm"><div className="flex justify-between gap-2"><dt>{t("lx.ac.sendOut")}</dt><dd className="tabular-nums">{money(r.unallocated?.sendOut ?? 0, cur)}</dd></div><div className="flex justify-between gap-2"><dt>{t("lx.ac.commissions")}</dt><dd className="tabular-nums">{money(r.unallocated?.referrerCommissions ?? 0, cur)}</dd></div></dl></Card>
                      <Card data-testid="ac-reconciliation"><h3 className="mb-1 text-sm font-semibold">{t("lx.ac.reconciliation")}</h3>
                        <dl className="space-y-1 text-sm"><div className="flex justify-between gap-2"><dt>{t("lx.ac.orgRevenue")}</dt><dd className="tabular-nums">{money(r.reconciliation?.organisationRevenue ?? 0, cur)}</dd></div><div className="flex justify-between gap-2"><dt>{t("lx.ac.branchSum")}</dt><dd className="tabular-nums">{money(r.reconciliation?.branchRevenueSum ?? 0, cur)}</dd></div><div className="flex items-center justify-between gap-2"><dt>{t("lx.ac.difference")}</dt><dd><Badge tone={recDiff === 0 ? "ok" : "warn"}><span className="tabular-nums">{money(recDiff, cur)}</span></Badge></dd></div></dl>
                        {recDiff !== 0 ? <p className="mt-2 text-xs text-muted-foreground">{t("lx.ac.diffNote")}</p> : null}</Card>
                    </div>
                    <p className="text-xs text-muted-foreground">{t("lx.ac.definitions")}</p>
                  </div>
                );
              }}
            </QState>
          </>
        )}
      </div>
    </>
  );
}
