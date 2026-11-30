import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { ApiError } from "@/lib/api";
import { dt, money, num } from "@/lib/format";
import { Badge, Button, Card, Field, Input, Modal, Select, Table, Tabs, Td, Textarea } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Confirm, Note, Pill, QState, call, useAct, useGet } from "./lx";
import { canCancel, canDecide, canSubmit, isOwnRequest, validateLines, type DraftLine } from "./chain-pure";
import { SwitchCard, switchKey } from "./SwitchCard";

/** ADR-093 central procurement: branches request stock, head office approves (never the requester), approved requests are consolidated into draft purchase orders. Every call is a real route under /procurement; switch default OFF. */
export function ProcurementPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const sw = useGet<{ enabled: boolean }>(switchKey("chain"), "/chain-management/settings");
  const on = sw.data?.enabled === true;
  const approver = can("procurement.approve");
  const [tab, setTab] = useState("requests");
  const tabs = [{ id: "requests", label: t("lx.pr.tabRequests") }, ...(approver ? [{ id: "queue", label: t("lx.pr.tabQueue") }, { id: "consolidated", label: t("lx.pr.tabConsolidated") }] : [])];
  return (
    <>
      <PageHeader title={t("lx.pr.title")} sub={t("lx.pr.sub")} />
      <div className="space-y-4">
        <SwitchCard kind="chain" data={sw.data} />
        {on ? (
          <>
            <Tabs tabs={tabs} value={tab} onChange={setTab} />
            {tab === "requests" ? <Requests canCreate={can("inventory.manage")} approver={approver} /> : tab === "queue" ? <Queue /> : <Consolidated />}
          </>
        ) : sw.isSuccess ? <Note testId="pr-disabled">{t("lx.pr.disabled")}</Note> : null}
      </div>
    </>
  );
}

const STATUSES = ["", "DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "ORDERED", "CANCELLED"];

function useItems() {
  const q = useGet<any[]>(["stock-items"], "/inventory/stock");
  const name = (id: string) => { const i = (q.data ?? []).find((x) => x.id === id); return i ? `${i.code} · ${i.name}` : id; };
  const unit = (id: string) => (q.data ?? []).find((x) => x.id === id)?.unit ?? "";
  return { q, name, unit };
}
const useBranches = () => { const { me } = useAuth(); const labs = me?.labs ?? []; return { labs, name: (id: string) => labs.find((l) => l.id === id)?.name ?? id }; };

function Requests({ canCreate, approver }: { canCreate: boolean; approver: boolean }) {
  const { t, i18n } = useTranslation();
  const { me } = useAuth();
  const [status, setStatus] = useState("");
  const [add, setAdd] = useState(false);
  const [view, setView] = useState<any>(null);
  const q = useGet<any[]>(["proc-requests", status], `/procurement/requests${status ? `?status=${status}` : ""}`);
  const br = useBranches();
  const submit = useAct((id: string) => call(`/procurement/requests/${id}/submit`), { okKey: "lx.pr.submitted" });
  const cancel = useAct((id: string) => call(`/procurement/requests/${id}/cancel`), { okKey: "lx.pr.cancelled" });
  return (
    <div className="space-y-3">
      <Note>{t("lx.pr.flowNote")}</Note>
      <div className="flex flex-wrap items-end gap-2">
        {canCreate ? <Button onClick={() => setAdd(true)}>{t("lx.pr.new")}</Button> : <Note>{t("lx.pr.noCreate")}</Note>}
        <Field label={t("common.status")} className="w-48"><Select value={status} onChange={(e) => setStatus(e.target.value)}>{STATUSES.map((s) => <option key={s} value={s}>{s ? t(`lx.st.${s}`) : t("lx.all")}</option>)}</Select></Field>
      </div>
      <ErrorNote error={submit.error ?? cancel.error} />
      <QState q={q} empty={t("lx.pr.none")}>
        {(rows) => (
          <Table head={[t("lx.pr.number"), t("lx.pr.branch"), t("lx.pr.lines"), t("common.status"), t("lx.pr.created"), ""]}>
            {rows.map((r) => (
              <tr key={r.id} data-testid="pr-row" data-status={r.status}>
                <Td className="font-medium"><span dir="ltr">{r.number}</span></Td><Td>{br.name(r.labId)}</Td><Td className="tabular-nums">{r.lines?.length ?? 0}</Td><Td><Pill value={r.status} /></Td><Td>{dt(r.createdAt, i18n.language)}</Td>
                <Td className="text-end"><span className="flex flex-wrap justify-end gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setView(r)}>{t("lx.pr.view")}</Button>
                  {canCreate && canSubmit(r) ? <Button size="sm" disabled={submit.isPending} onClick={() => submit.mutate(r.id)}>{t("lx.pr.submit")}</Button> : null}
                  {canCancel(r) && (canCreate || approver) && (r.requestedBy === me?.user.id || approver) ? <Button size="sm" variant="outline" disabled={cancel.isPending} onClick={() => cancel.mutate(r.id)}>{t("lx.pr.cancel")}</Button> : null}
                </span></Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      {add ? <NewRequest onClose={() => setAdd(false)} /> : null}
      {view ? <Detail r={view} onClose={() => setView(null)} /> : null}
    </div>
  );
}

function Detail({ r, onClose }: { r: any; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const items = useItems(); const br = useBranches();
  return (
    <Modal open onClose={onClose} title={r.number}>
      <div className="space-y-3 text-sm" data-testid="pr-detail">
        <div className="flex flex-wrap gap-2"><Pill value={r.status} /><Badge tone="muted">{br.name(r.labId)}</Badge></div>
        {r.note ? <p><span className="text-xs text-muted-foreground">{t("lx.pr.note")}: </span>{r.note}</p> : null}
        <Table head={[t("lx.pr.item"), t("lx.pr.qty")]}>{(r.lines ?? []).map((l: any) => <tr key={l.id}><Td>{items.name(l.itemId)}</Td><Td className="tabular-nums">{num(l.qty, 3)} {items.unit(l.itemId)}</Td></tr>)}</Table>
        {r.decidedAt ? <p className="text-xs text-muted-foreground">{t("lx.pr.decided", { when: dt(r.decidedAt, i18n.language) })}{r.decisionNote ? ` · ${r.decisionNote}` : ""}</p> : null}
        <div className="flex justify-end"><Button variant="outline" onClick={onClose}>{t("lx.pr.close")}</Button></div>
      </div>
    </Modal>
  );
}

function NewRequest({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const br = useBranches(); const items = useItems();
  const [lab, setLab] = useState(br.labs[0]?.id ?? "");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([{ itemId: "", qty: "" }]);
  const [shown, setShown] = useState(false);
  const v = validateLines(lines);
  const save = useAct(() => call("/procurement/requests", { labId: lab || undefined, note: note.trim() || undefined, lines: v.ok ? v.lines : [] }), { okKey: "lx.pr.created", done: onClose });
  const setLine = (i: number, p: Partial<DraftLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  return (
    <Modal open onClose={onClose} title={t("lx.pr.new")} wide>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setShown(true); if (v.ok) save.mutate(); }}>
        <Field label={t("lx.pr.branch")}><Select value={lab} onChange={(e) => setLab(e.target.value)}>{br.labs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
        <fieldset className="space-y-2"><legend className="mb-1 text-xs font-medium text-muted-foreground">{t("lx.pr.lines")}</legend>
          {items.q.isError ? <ErrorNote error={items.q.error} /> : null}
          {lines.map((l, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2" data-testid="pr-line">
              <Field label={t("lx.pr.item")} className="min-w-0 flex-1 basis-48"><Select value={l.itemId} onChange={(e) => setLine(i, { itemId: e.target.value })}><option value="">-</option>{(items.q.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</Select></Field>
              <Field label={t("lx.pr.qty")} className="w-28"><Input dir="ltr" inputMode="decimal" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></Field>
              <Button type="button" size="sm" variant="ghost" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} aria-label={t("lx.pr.removeLine")}>{t("lx.pr.removeLine")}</Button>
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" disabled={lines.length >= 100} onClick={() => setLines((ls) => [...ls, { itemId: "", qty: "" }])}>{t("lx.pr.addLine")}</Button>
          {shown && !v.ok ? <p role="alert" className="text-xs text-[hsl(var(--danger-text))]">{t(v.error === "none" ? "lx.pr.needLine" : "lx.pr.badQty")}</p> : null}
        </fieldset>
        <Field label={t("lx.pr.note")}><Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("lx.pr.saveDraft")}</Button></div>
      </form>
    </Modal>
  );
}

function Queue() {
  const { t, i18n } = useTranslation();
  const { me } = useAuth();
  const q = useGet<any[]>(["proc-requests", "SUBMITTED"], "/procurement/requests?status=SUBMITTED");
  const br = useBranches(); const items = useItems();
  const [act, setAct] = useState<{ r: any; kind: "approve" | "reject" } | null>(null);
  const [note, setNote] = useState("");
  const go = useAct((v: { id: string; kind: "approve" | "reject"; text: string }) => call(`/procurement/requests/${v.id}/${v.kind}`, v.kind === "approve" ? (v.text ? { note: v.text } : {}) : { reason: v.text }), { okKey: "lx.pr.decidedOk", done: () => setAct(null) });
  const tooShort = act?.kind === "reject" && note.trim().length < 5;
  return (
    <div className="space-y-3">
      <Note testId="pr-maker-checker">{t("lx.pr.makerChecker")}</Note>
      <QState q={q} empty={t("lx.pr.queueEmpty")}>
        {(rows) => (
          <div className="grid gap-3 lg:grid-cols-2">
            {rows.map((r) => {
              const own = isOwnRequest(r, me?.user.id);
              return (
                <Card key={r.id} data-testid="pr-queue-item">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold"><span dir="ltr">{r.number}</span></h3><Badge tone="muted">{br.name(r.labId)}</Badge></div>
                  <ul className="mb-2 space-y-0.5 text-sm">{(r.lines ?? []).map((l: any) => <li key={l.id}>{items.name(l.itemId)} <span className="tabular-nums text-muted-foreground">× {num(l.qty, 3)} {items.unit(l.itemId)}</span></li>)}</ul>
                  {r.note ? <p className="mb-2 text-xs text-muted-foreground">{r.note}</p> : null}
                  <p className="mb-2 text-xs text-muted-foreground">{t("lx.pr.submittedAt", { when: dt(r.submittedAt, i18n.language) })}</p>
                  {own ? <Note tone="warn" testId="pr-own">{t("lx.pr.ownRequest")}</Note> : null}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" disabled={!canDecide(r, me?.user.id, true)} onClick={() => { setNote(""); setAct({ r, kind: "approve" }); }}>{t("lx.pr.approve")}</Button>
                    <Button size="sm" variant="outline" disabled={!canDecide(r, me?.user.id, true)} onClick={() => { setNote(""); setAct({ r, kind: "reject" }); }}>{t("lx.pr.reject")}</Button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </QState>
      {act ? (
        <Modal open onClose={() => setAct(null)} title={`${t(act.kind === "approve" ? "lx.pr.approve" : "lx.pr.reject")} · ${act.r.number}`}>
          <div className="space-y-3">
            <Field label={t(act.kind === "approve" ? "lx.pr.approveNote" : "lx.pr.rejectReason")} error={tooShort && note.length > 0 ? t("lx.pr.reasonShort") : undefined}><Textarea rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <ErrorNote error={go.error} />
            <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setAct(null)}>{t("common.cancel")}</Button><Button variant={act.kind === "reject" ? "destructive" : "default"} disabled={go.isPending || tooShort} onClick={() => go.mutate({ id: act.r.id, kind: act.kind, text: note.trim() })}>{t(act.kind === "approve" ? "lx.pr.approve" : "lx.pr.reject")}</Button></div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function Consolidated() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const cur = me?.tenant.currency;
  const q = useGet<any>(["proc-consolidated"], "/procurement/consolidated");
  const [ask, setAsk] = useState(false);
  const [made, setMade] = useState<any>(null);
  const order = useAct(() => call("/procurement/order", {}), { okKey: "lx.pr.ordered", done: (r) => { setAsk(false); setMade(r); } });
  const noSupplier = order.error instanceof ApiError && order.error.code === "ITEM_HAS_NO_SUPPLIER" ? (order.error.body?.items as string[] | undefined) ?? [] : null;
  return (
    <div className="space-y-3">
      <Note>{t("lx.pr.consNote")}</Note>
      {made ? <Note testId="pr-made">{t("lx.pr.madeDrafts", { n: made.purchaseOrders?.length ?? 0 })}: {(made.purchaseOrders ?? []).map((p: any) => p.number).join(", ")}</Note> : null}
      <QState q={q} isEmpty={(d) => !d.items?.length && !d.pendingApproval} empty={t("lx.pr.consEmpty")}>
        {(r) => (
          <>
            <p data-testid="pr-pending" className="text-sm">{t("lx.pr.pendingApproval", { n: r.pendingApproval })}</p>
            {r.items.length ? (
              <>
                <Table head={[t("lx.pr.item"), t("lx.pr.supplier"), t("lx.pr.totalQty"), t("lx.pr.byBranch"), t("lx.pr.onHand"), t("lx.pr.estCost")]}>
                  {r.items.map((i: any) => (
                    <tr key={i.itemId} data-testid="pr-cons-row">
                      <Td><span dir="ltr">{i.code}</span> · {i.name}</Td>
                      <Td>{i.supplier?.name ?? <Badge tone="warn">{t("lx.pr.noSupplier")}</Badge>}</Td>
                      <Td className="tabular-nums">{num(i.totalQty, 3)} {i.unit}</Td>
                      <Td className="text-xs">{(i.byBranch ?? []).map((b: any) => `${b.branch}: ${num(b.qty, 3)}`).join(" · ")}</Td>
                      <Td className="tabular-nums">{num(i.onHandAllBranches, 3)}</Td>
                      <Td className="tabular-nums">{money(i.estCost, cur)}</Td>
                    </tr>
                  ))}
                </Table>
                <Table head={[t("lx.pr.supplier"), t("lx.pr.items"), t("lx.pr.estCost")]}>
                  {(r.bySupplier ?? []).map((s: any) => <tr key={s.supplierId ?? "none"} data-testid="pr-supplier-row"><Td>{s.supplierId ? s.supplier : t("lx.pr.noSupplier")}</Td><Td className="tabular-nums">{s.items}</Td><Td className="tabular-nums">{money(s.estCost, cur)}</Td></tr>)}
                </Table>
                <p data-testid="pr-est-total" className="text-sm font-semibold">{t("lx.pr.estTotal")}: <span className="tabular-nums">{money(r.estTotal, cur)}</span></p>
                <p className="text-xs text-muted-foreground">{t("lx.pr.estNote")}</p>
                <div><Button disabled={order.isPending} onClick={() => { order.reset(); setAsk(true); }}>{t("lx.pr.makeOrders")}</Button></div>
              </>
            ) : <p className="text-sm text-muted-foreground">{t("lx.pr.nothingApproved")}</p>}
          </>
        )}
      </QState>
      {ask ? <Confirm open onClose={() => setAsk(false)} title={t("lx.pr.makeOrders")} body={<div className="space-y-2"><p>{t("lx.pr.makeOrdersBody")}</p>{noSupplier ? <Note tone="warn" testId="pr-no-supplier">{t("lx.pr.noSupplierItems", { items: noSupplier.join(", ") })}</Note> : null}</div>} confirmLabel={t("lx.pr.makeOrders")} pending={order.isPending} error={noSupplier ? undefined : order.error} onConfirm={() => order.mutate()} /> : null}
    </div>
  );
}
