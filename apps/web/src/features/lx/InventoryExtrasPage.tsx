import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { dOnly, dt, num } from "@/lib/format";
import { Badge, Button, Field, Input, Modal, Select, Table, Tabs, Td, Textarea } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Confirm, Note, Pill, QState, call, put, useAct, useFields, useGet } from "./lx";

/** ADR-090 inventory additions: opened-vial stability, recall and quarantine, supplier returns and credits, branch-to-branch transfers. */
export function InventoryExtrasPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState("lots");
  return (
    <>
      <PageHeader title={t("lx.iv.title")} sub={t("lx.iv.sub")} />
      <Tabs tabs={[{ id: "lots", label: t("lx.iv.lots") }, { id: "recalls", label: t("lx.iv.recalls") }, { id: "returns", label: t("lx.iv.returns") }, { id: "transfers", label: t("lx.iv.transfers") }]} value={tab} onChange={setTab} />
      {tab === "lots" ? <Lots /> : tab === "recalls" ? <Recalls /> : tab === "returns" ? <Returns /> : <Transfers />}
    </>
  );
}

const useItems = () => useGet<any[]>(["inv-items"], "/inventory/stock");
const itemName = (items: any[] | undefined, id: string) => items?.find((i) => i.id === id)?.name ?? id;

function Lots() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const items = useItems();
  const [itemId, setItemId] = useState("");
  const lots = useGet<any[]>(["inv-lots", itemId], `/inventory/items/${itemId}/lots`, Boolean(itemId));
  const [days, setDays] = useState("");
  const [rel, setRel] = useState<any>(null);
  const [quar, setQuar] = useState<any>(null);
  const [openLot, setOpenLot] = useState<any>(null);
  const stab = useAct(() => put(`/inventory/items/${itemId}/opened-stability`, { days: days === "" ? null : Number(days) }));
  const open = useAct((id: string) => call(`/inventory/lots/${id}/open`), { done: () => setOpenLot(null), okKey: "lx.iv.opened" });
  const status = useAct((v: { id: string; status: string }) => put(`/inventory/lots/${v.id}/status`, { status: v.status }), { done: () => setQuar(null) });
  const release = useAct((v: { id: string; note: string }) => call(`/inventory/lots/${v.id}/release-quarantine`, { note: v.note }), { done: () => setRel(null), okKey: "lx.iv.lotReleased" });
  const manage = can("inventory.manage");
  return (
    <div className="space-y-3">
      <Note>{t("lx.iv.stabilityNote")}</Note>
      <Field label={t("lx.iv.item")} className="max-w-md"><Select value={itemId} onChange={(e) => setItemId(e.target.value)}><option value="">-</option>{(items.data ?? []).map((i) => <option key={i.id} value={i.id}>{i.code ? `${i.code} · ` : ""}{i.name}</option>)}</Select></Field>
      {itemId && manage ? <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); stab.mutate(); }}><Field label={t("lx.iv.stabilityDays")} hint={t("lx.iv.stabilityHint")}><Input className="w-32" type="number" min={1} max={3650} value={days} onChange={(e) => setDays(e.target.value)} /></Field><Button type="submit" variant="outline" disabled={stab.isPending}>{t("common.save")}</Button></form> : null}
      <ErrorNote error={stab.error ?? status.error} />
      {itemId ? (
        <QState q={lots} empty={t("lx.iv.noLots")}>
          {(rows) => (
            <Table head={[t("lx.iv.lot"), t("common.status"), t("lx.iv.expiry"), t("lx.iv.openedAt"), t("lx.iv.onHand"), ""]}>
              {rows.map((l) => (
                <tr key={l.id} data-testid="lot-row">
                  <Td className="font-mono text-xs">{l.lotNumber}</Td><Td><Pill value={l.expired ? "EXPIRED" : l.status} />{l.quarantineReason ? <div className="text-xs text-muted-foreground">{l.quarantineReason}</div> : null}</Td>
                  <Td>{dOnly(l.expiryDate, i18n.language)}{l.originalExpiryDate && l.openedAt ? <div className="text-xs text-muted-foreground">{t("lx.iv.originalExpiry", { d: dOnly(l.originalExpiryDate, i18n.language) })}</div> : null}</Td><Td>{l.openedAt ? dt(l.openedAt, i18n.language) : "-"}</Td><Td className="tabular-nums">{num(l.qtyOnHand, 3)}</Td>
                  <Td className="text-end">{manage ? <span className="inline-flex flex-wrap justify-end gap-1.5">
                    {!l.openedAt && l.status === "ACTIVE" ? <Button size="sm" variant="outline" onClick={() => setOpenLot(l)}>{t("lx.iv.markOpened")}</Button> : null}
                    {l.status === "ACTIVE" ? <Button size="sm" variant="outline" onClick={() => setQuar(l)}>{t("lx.iv.quarantine")}</Button> : null}
                    {l.status === "QUARANTINE" ? <Button size="sm" onClick={() => setRel(l)}>{t("lx.iv.releaseQ")}</Button> : null}
                  </span> : null}</Td>
                </tr>
              ))}
            </Table>
          )}
        </QState>
      ) : null}
      <Confirm open={Boolean(openLot)} onClose={() => setOpenLot(null)} title={t("lx.iv.markOpened")} body={t("lx.iv.openBody")} confirmLabel={t("lx.iv.markOpened")} pending={open.isPending} error={open.error} onConfirm={() => openLot && open.mutate(openLot.id)} />
      <Confirm open={Boolean(quar)} onClose={() => setQuar(null)} danger title={t("lx.iv.quarantine")} body={t("lx.iv.quarBody")} confirmLabel={t("lx.iv.quarantine")} pending={status.isPending} error={status.error} onConfirm={() => quar && status.mutate({ id: quar.id, status: "QUARANTINE" })} />
      <Confirm open={Boolean(rel)} onClose={() => setRel(null)} title={t("lx.iv.releaseQ")} body={t("lx.iv.releaseBody")} reason={t("lx.iv.releaseNote")} confirmLabel={t("lx.iv.releaseQ")} pending={release.isPending} error={release.error} onConfirm={(n) => rel && release.mutate({ id: rel.id, note: n })} />
    </div>
  );
}

function Recalls() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const items = useItems();
  const q = useGet<any[]>(["recalls"], "/inventory/recalls");
  const [add, setAdd] = useState(false);
  const [impact, setImpact] = useState<any>(null);
  const [close, setClose] = useState<any>(null);
  const closeIt = useAct((id: string) => call(`/inventory/recalls/${id}/close`), { done: () => setClose(null), okKey: "lx.iv.closed" });
  return (
    <div className="space-y-3">
      <Note>{t("lx.iv.recallNote")}</Note>
      {can("inventory.manage") ? <Button variant="destructive" onClick={() => setAdd(true)}>{t("lx.iv.newRecall")}</Button> : null}
      <QState q={q} empty={t("lx.iv.noRecalls")}>
        {(rows) => (
          <Table head={[t("lx.iv.item"), t("lx.iv.lotNumbers"), t("lx.pol.source"), t("common.status"), t("lx.iv.quarantined"), t("lx.cf.when"), ""]}>
            {rows.map((r) => <tr key={r.id} data-testid="recall-row"><Td>{itemName(items.data, r.itemId)}<div className="text-xs text-muted-foreground">{r.reason}</div></Td><Td className="font-mono text-xs">{r.lotNumbers?.join(", ")}</Td><Td>{r.source ?? "-"}</Td><Td><Pill value={r.status} /></Td><Td>{r.lotsQuarantined}</Td><Td>{dt(r.createdAt, i18n.language)}</Td><Td className="text-end"><span className="inline-flex gap-1.5"><Button size="sm" variant="outline" onClick={() => setImpact(r)}>{t("lx.iv.impact")}</Button>{r.status === "OPEN" && can("inventory.manage") ? <Button size="sm" onClick={() => setClose(r)}>{t("lx.iv.closeRecall")}</Button> : null}</span></Td></tr>)}
          </Table>
        )}
      </QState>
      {add ? <RecallForm items={items.data ?? []} onClose={() => setAdd(false)} /> : null}
      {impact ? <Impact id={impact.id} onClose={() => setImpact(null)} /> : null}
      <Confirm open={Boolean(close)} onClose={() => setClose(null)} title={t("lx.iv.closeRecall")} body={t("lx.iv.closeRecallBody")} confirmLabel={t("lx.iv.closeRecall")} pending={closeIt.isPending} error={closeIt.error} onConfirm={() => close && closeIt.mutate(close.id)} />
    </div>
  );
}

function RecallForm({ items, onClose }: { items: any[]; onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ itemId: "", lots: "", reason: "", source: "" });
  const [sure, setSure] = useState(false);
  const lots = x.f.lots.split(/[\s,;]+/).filter(Boolean);
  const save = useAct(() => call("/inventory/recalls", { itemId: x.f.itemId, lotNumbers: lots, reason: x.f.reason, source: x.f.source || undefined }), { done: onClose, okKey: "lx.iv.recallOpened" });
  return (
    <Modal open onClose={onClose} title={t("lx.iv.newRecall")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["itemId", "lots", "reason"]).length) setSure(true); }}>
        <Field label={t("lx.iv.item")} error={x.err("itemId", true, t("lx.required"))}><Select value={x.f.itemId} onChange={x.set("itemId")}><option value="">-</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></Field>
        <Field label={t("lx.iv.lotNumbers")} hint={t("lx.iv.lotNumbersHint")} error={x.err("lots", true, t("lx.required"))}><Input dir="ltr" value={x.f.lots} onChange={x.set("lots")} /></Field>
        <Field label={t("lx.eo.reason")} error={x.err("reason", true, t("lx.required"))}><Textarea rows={2} value={x.f.reason} onChange={x.set("reason")} /></Field>
        <Field label={t("lx.pol.source")} hint={t("lx.iv.sourceHint")}><Input value={x.f.source} onChange={x.set("source")} /></Field>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button variant="destructive" type="submit">{t("lx.iv.newRecall")}</Button></div>
      </form>
      <Confirm open={sure} onClose={() => setSure(false)} danger title={t("lx.iv.newRecall")} body={t("lx.iv.recallConfirm")} confirmLabel={t("lx.iv.newRecall")} pending={save.isPending} error={save.error} onConfirm={() => save.mutate()} />
    </Modal>
  );
}

function Impact({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const q = useGet<any>(["recall-impact", id], `/inventory/recalls/${id}/impact`);
  return (
    <Modal open onClose={onClose} title={t("lx.iv.impact")} wide>
      <QState q={q}>
        {(r) => (
          <div className="space-y-3 text-sm" data-testid="recall-impact">
            <Note tone="warn">{r.note}</Note>
            <p>{t("lx.iv.consumed", { n: num(r.consumedQty, 3) })}</p>
            <Table head={[t("lx.iv.lot"), t("common.status"), t("lx.iv.onHand")]}>{(r.lots ?? []).map((l: any) => <tr key={l.id}><Td className="font-mono text-xs">{l.lotNumber}</Td><Td><Pill value={l.status} /></Td><Td>{num(l.qtyOnHand, 3)}</Td></tr>)}</Table>
            <h4 className="text-xs font-semibold uppercase text-muted-foreground rtl:normal-case">{t("lx.iv.affected")}</h4>
            {r.affected?.length ? <Table head={[t("lx.net.number"), t("lx.pol.testCode"), t("lx.iv.released")]}>{r.affected.map((a: any, i: number) => <tr key={i}><Td>{a.orderNumber}</Td><Td>{a.testCode}</Td><Td>{a.released ? <Badge tone="warn">{t("lx.yes")}</Badge> : t("lx.no")}</Td></tr>)}</Table> : <p className="text-muted-foreground">{t("lx.iv.noAffected")}</p>}
          </div>
        )}
      </QState>
    </Modal>
  );
}

function Returns() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const items = useItems();
  const q = useGet<any[]>(["sup-returns"], "/inventory/supplier-returns");
  const [add, setAdd] = useState(false);
  const [credit, setCredit] = useState<any>(null);
  const [amount, setAmount] = useState("");
  const cr = useAct(() => call(`/inventory/supplier-returns/${credit.id}/credit`, { amount: Number(amount) }), { done: () => { setCredit(null); setAmount(""); }, okKey: "lx.iv.credited" });
  return (
    <div className="space-y-3">
      {can("inventory.manage") ? <Button onClick={() => setAdd(true)}>{t("lx.iv.newReturn")}</Button> : null}
      <QState q={q} empty={t("lx.iv.noReturns")}>
        {(rows) => <Table head={[t("lx.iv.item"), t("lx.iv.qty"), t("lx.eo.reason"), t("common.status"), t("lx.iv.credit"), t("lx.cf.when"), ""]}>{rows.map((r) => <tr key={r.id} data-testid="return-row"><Td>{itemName(items.data, r.itemId)}</Td><Td className="tabular-nums">{num(r.qty, 3)}</Td><Td className="max-w-64">{r.reason}</Td><Td><Pill value={r.status} /></Td><Td>{r.creditAmount != null ? num(r.creditAmount) : "-"}</Td><Td>{dt(r.createdAt, i18n.language)}</Td><Td className="text-end">{r.status === "RETURNED" && can("inventory.manage") ? <Button size="sm" onClick={() => setCredit(r)}>{t("lx.iv.recordCredit")}</Button> : null}</Td></tr>)}</Table>}
      </QState>
      {add ? <ReturnForm onClose={() => setAdd(false)} /> : null}
      <Modal open={Boolean(credit)} onClose={() => setCredit(null)} title={t("lx.iv.recordCredit")}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (amount !== "" && Number(amount) >= 0) cr.mutate(); }}>
          <Field label={t("lx.net.amount")}><Input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <ErrorNote error={cr.error} />
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setCredit(null)}>{t("common.cancel")}</Button><Button type="submit" disabled={amount === "" || cr.isPending}>{t("common.save")}</Button></div>
        </form>
      </Modal>
    </div>
  );
}

/** Lot picker shared by returns and transfers: item first, then one of its lots. */
function LotPick({ lotId, setLotId, labId }: { lotId: string; setLotId: (v: string) => void; labId?: string }) {
  const { t } = useTranslation();
  const items = useItems();
  const [itemId, setItemId] = useState("");
  const lots = useGet<any[]>(["inv-lots", itemId, labId], `/inventory/items/${itemId}/lots${labId ? `?labId=${labId}` : ""}`, Boolean(itemId));
  return (
    <>
      <Field label={t("lx.iv.item")}><Select value={itemId} onChange={(e) => { setItemId(e.target.value); setLotId(""); }}><option value="">-</option>{(items.data ?? []).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></Field>
      <Field label={t("lx.iv.lot")}><Select value={lotId} onChange={(e) => setLotId(e.target.value)}><option value="">-</option>{(lots.data ?? []).filter((l) => Number(l.qtyOnHand) > 0).map((l) => <option key={l.id} value={l.id}>{l.lotNumber} · {num(l.qtyOnHand, 3)}</option>)}</Select></Field>
    </>
  );
}

function ReturnForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [lotId, setLotId] = useState("");
  const x = useFields({ qty: "", reason: "" });
  const save = useAct(() => call("/inventory/supplier-returns", { lotId, qty: Number(x.f.qty), reason: x.f.reason }), { done: onClose, okKey: "lx.iv.returned" });
  return (
    <Modal open onClose={onClose} title={t("lx.iv.newReturn")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["qty", "reason"]).length && lotId) save.mutate(); }}>
        <LotPick lotId={lotId} setLotId={setLotId} />
        <Field label={t("lx.iv.qty")} error={x.err("qty", true, t("lx.required"))}><Input type="number" min={0} step="0.001" value={x.f.qty} onChange={x.set("qty")} /></Field>
        <Field label={t("lx.eo.reason")} error={x.err("reason", true, t("lx.required"))}><Textarea rows={2} value={x.f.reason} onChange={x.set("reason")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending || !lotId}>{t("common.save")}</Button></div>
      </form>
    </Modal>
  );
}

function Transfers() {
  const { t, i18n } = useTranslation();
  const { can, me } = useAuth();
  const q = useGet<any[]>(["transfers"], "/inventory/transfers");
  const items = useItems();
  const [add, setAdd] = useState(false);
  const [cancel, setCancel] = useState<any>(null);
  const lab = (id: string) => me?.labs.find((l) => l.id === id)?.name ?? id;
  const recv = useAct((id: string) => call(`/inventory/transfers/${id}/receive`), { okKey: "lx.iv.transferReceived" });
  const canc = useAct((id: string) => call(`/inventory/transfers/${id}/cancel`), { done: () => setCancel(null) });
  return (
    <div className="space-y-3">
      {can("inventory.manage") ? <Button onClick={() => setAdd(true)}>{t("lx.iv.newTransfer")}</Button> : null}
      <ErrorNote error={recv.error} />
      <QState q={q} empty={t("lx.iv.noTransfers")}>
        {(rows) => <Table head={[t("lx.iv.item"), t("lx.iv.from"), t("lx.iv.to"), t("lx.iv.qty"), t("common.status"), t("lx.cf.when"), ""]}>{rows.map((r) => <tr key={r.id} data-testid="transfer-row"><Td>{itemName(items.data, r.itemId)}</Td><Td>{lab(r.fromLabId)}</Td><Td>{lab(r.toLabId)}</Td><Td className="tabular-nums">{num(r.qty, 3)}</Td><Td><Pill value={r.status} /></Td><Td>{dt(r.createdAt, i18n.language)}</Td><Td className="text-end">{r.status === "IN_TRANSIT" && can("inventory.manage") ? <span className="inline-flex gap-1.5"><Button size="sm" disabled={recv.isPending} onClick={() => recv.mutate(r.id)}>{t("lx.iv.receive")}</Button><Button size="sm" variant="outline" onClick={() => setCancel(r)}>{t("lx.iv.cancelTransfer")}</Button></span> : null}</Td></tr>)}</Table>}
      </QState>
      {add ? <TransferForm onClose={() => setAdd(false)} /> : null}
      <Confirm open={Boolean(cancel)} onClose={() => setCancel(null)} danger title={t("lx.iv.cancelTransfer")} body={t("lx.iv.cancelTransferBody")} confirmLabel={t("lx.iv.cancelTransfer")} pending={canc.isPending} error={canc.error} onConfirm={() => cancel && canc.mutate(cancel.id)} />
    </div>
  );
}

function TransferForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { me } = useAuth();
  const [lotId, setLotId] = useState("");
  const x = useFields({ from: me?.labs[0]?.id ?? "", toLabId: "", qty: "", note: "" });
  const save = useAct(() => call("/inventory/transfers", { lotId, toLabId: x.f.toLabId, qty: Number(x.f.qty), note: x.f.note || undefined }), { done: onClose, okKey: "lx.iv.dispatched" });
  const same = x.f.toLabId !== "" && x.f.toLabId === x.f.from;
  return (
    <Modal open onClose={onClose} title={t("lx.iv.newTransfer")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["toLabId", "qty"]).length && lotId && !same) save.mutate(); }}>
        <Field label={t("lx.iv.from")}><Select value={x.f.from} onChange={(e) => { x.set("from")(e); setLotId(""); }}>{me?.labs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
        <LotPick lotId={lotId} setLotId={setLotId} labId={x.f.from} />
        <Field label={t("lx.iv.to")} error={same ? t("lx.iv.sameBranch") : x.err("toLabId", true, t("lx.required"))}><Select value={x.f.toLabId} onChange={x.set("toLabId")}><option value="">-</option>{me?.labs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
        <Field label={t("lx.iv.qty")} error={x.err("qty", true, t("lx.required"))}><Input type="number" min={0} step="0.001" value={x.f.qty} onChange={x.set("qty")} /></Field>
        <Field label={t("lx.note")}><Input value={x.f.note} onChange={x.set("note")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending || !lotId}>{t("lx.iv.dispatch")}</Button></div>
      </form>
    </Modal>
  );
}
