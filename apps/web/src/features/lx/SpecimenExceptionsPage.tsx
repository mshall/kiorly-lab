import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { dt } from "@/lib/format";
import { Button, Card, Field, Input, Select, Table, Td, Textarea } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Note, Pill, QState, call, useAct, useFields, useGet } from "./lx";
import { OrderPicker } from "./OrderPicker";

const REASONS = ["LABEL_UNREADABLE", "LABEL_DAMAGED", "WRONG_LABEL_PRINTED", "DUPLICATE_ACCESSION", "PRE_PRINTED_LABEL_SWAP", "OTHER"];

/** ADR-084 (L-P0-7): look a specimen up by its global id, relabel it or move it to another order of the SAME patient. Needs a reason, a note of 10+ characters and a different person as witness; never across patients. */
export function SpecimenExceptionsPage() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const [gid, setGid] = useState("");
  const [look, setLook] = useState("");
  const q = useGet<any>(["spec-global", look], `/specimens/global/${encodeURIComponent(look)}`, Boolean(look));
  const hist = useGet<any[]>(["spec-exc", q.data?.id], `/specimens/${q.data?.id}/exceptions`, Boolean(q.data?.id));
  const [mode, setMode] = useState<"relabel" | "reassign" | null>(null);
  return (
    <>
      <PageHeader title={t("lx.sx.title")} sub={t("lx.sx.sub")} />
      <div className="mb-4"><Note>{t("lx.sx.honesty")}</Note></div>
      <form className="mb-4 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setLook(gid.trim()); setMode(null); }}>
        <Field label={t("lx.net.globalId")} hint={t("lx.sx.globalHint")}><Input value={gid} onChange={(e) => setGid(e.target.value)} /></Field>
        <Button type="submit" variant="outline" disabled={!gid.trim()}>{t("lx.net.find")}</Button>
      </form>
      {look ? (
        <QState q={q}>
          {(s) => (
            <div className="space-y-4" data-testid="specimen-card">
              <Card>
                <div className="mb-2 flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold" dir="ltr">{s.globalId}</h3><Pill value={s.status} /></div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm sm:grid-cols-4"><dt className="text-muted-foreground">{t("lx.sx.accession")}</dt><dd dir="ltr">{s.accessionNumber}</dd><dt className="text-muted-foreground">{t("lx.dev.barcode")}</dt><dd dir="ltr">{s.barcode}</dd><dt className="text-muted-foreground">{t("lx.net.specType")}</dt><dd>{s.specimenType}</dd></dl>
                {can("specimens.exception") ? <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" onClick={() => setMode("relabel")}>{t("lx.sx.relabel")}</Button><Button size="sm" variant="outline" onClick={() => setMode("reassign")}>{t("lx.sx.reassign")}</Button></div> : <p className="mt-3 text-xs text-muted-foreground">{t("lx.sx.noPermission")}</p>}
              </Card>
              {mode ? <ExceptionForm specimen={s} mode={mode} onDone={() => setMode(null)} /> : null}
              <h4 className="text-sm font-semibold">{t("lx.sx.history")}</h4>
              <QState q={hist} empty={t("lx.sx.noHistory")}>
                {(rows) => <Table head={[t("lx.cf.when"), t("lx.sx.kind"), t("lx.sx.reason"), t("lx.sx.change"), t("lx.note")]}>{rows.map((e) => <tr key={e.id} data-testid="exception-row"><Td>{dt(e.at, i18n.language)}</Td><Td>{t(`lx.sx.kinds.${e.kind}`, { defaultValue: e.kind })}</Td><Td>{t(`lx.sx.reasons.${e.reason}`, { defaultValue: e.reason })}</Td><Td dir="ltr" className="text-start text-xs">{e.fromBarcode ? `${e.fromBarcode} → ${e.toBarcode}` : e.toOrderId ? `${e.fromOrderId} → ${e.toOrderId}` : "-"}</Td><Td className="max-w-64">{e.note}</Td></tr>)}</Table>}
              </QState>
            </div>
          )}
        </QState>
      ) : null}
    </>
  );
}

function ExceptionForm({ specimen, mode, onDone }: { specimen: any; mode: "relabel" | "reassign"; onDone: () => void }) {
  const { t } = useTranslation();
  const { me } = useAuth();
  const staff = useGet<any[]>(["staff-witness"], "/staff");
  const [order, setOrder] = useState<any>(null);
  const x = useFields({ newBarcode: "", reason: "LABEL_UNREADABLE", note: "", witnessId: "" });
  const save = useAct(() => call(`/specimens/${specimen.id}/exception/${mode}`, mode === "relabel" ? { newBarcode: x.f.newBarcode.trim(), reason: x.f.reason, note: x.f.note, witnessId: x.f.witnessId.trim() } : { toOrderId: order.id, reason: x.f.reason, note: x.f.note, witnessId: x.f.witnessId.trim() }), { done: onDone, okKey: "lx.sx.done" });
  const r = t("lx.required");
  const shortNote = x.shown && x.f.note.trim().length < 10;
  const witnesses = (staff.data ?? []).filter((s) => s.id !== me?.user.id && s.active !== false);
  return (
    <Card>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); const miss = x.missing(mode === "relabel" ? ["newBarcode", "note", "witnessId"] : ["note", "witnessId"]); if (!miss.length && x.f.note.trim().length >= 10 && (mode === "relabel" || order)) save.mutate(); }}>
        <h4 className="text-sm font-semibold sm:col-span-2">{t(mode === "relabel" ? "lx.sx.relabel" : "lx.sx.reassign")}</h4>
        {mode === "relabel" ? <Field label={t("lx.sx.newBarcode")} error={x.err("newBarcode", true, r)}><Input dir="ltr" value={x.f.newBarcode} onChange={x.set("newBarcode")} /></Field> : <div className="sm:col-span-2"><OrderPicker label={t("lx.sx.targetOrder")} onPick={setOrder} />{order ? <p className="mt-1 text-sm font-medium">{order.orderNumber}</p> : x.shown ? <p role="alert" className="text-xs text-[hsl(var(--danger-text))]">{r}</p> : null}<p className="text-xs text-muted-foreground">{t("lx.sx.samePatient")}</p></div>}
        <Field label={t("lx.sx.reason")}><Select value={x.f.reason} onChange={x.set("reason")}>{REASONS.map((s) => <option key={s} value={s}>{t(`lx.sx.reasons.${s}`)}</option>)}</Select></Field>
        <Field label={t("lx.sx.witness")} hint={t("lx.sx.witnessHint")} error={x.err("witnessId", true, r)}>{staff.isSuccess ? <Select value={x.f.witnessId} onChange={x.set("witnessId")}><option value="">-</option>{witnesses.map((s) => <option key={s.id} value={s.id}>{s.displayName}</option>)}</Select> : <Input dir="ltr" value={x.f.witnessId} onChange={x.set("witnessId")} />}</Field>
        <Field label={t("lx.note")} className="sm:col-span-2" error={shortNote ? t("lx.sx.noteShort") : undefined} hint={t("lx.sx.noteHint")}><Textarea rows={3} value={x.f.note} onChange={x.set("note")} /></Field>
        <div className="space-y-2 sm:col-span-2"><ErrorNote error={save.error} /><div className="flex justify-end gap-2"><Button variant="outline" onClick={onDone}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div></div>
      </form>
    </Card>
  );
}
