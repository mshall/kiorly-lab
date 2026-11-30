import { PossibleExistingPatients } from "@/components/PossibleExistingPatients";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { dt } from "@/lib/format";
import { Badge, Button, Field, Input, Modal, Select, Table, Tabs, Td, Textarea } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Confirm, Note, Pill, QState, call, useAct, useFields, useGet } from "./lx";
import { OrderPicker } from "./OrderPicker";

const STATUSES = ["AVAILABLE", "ACCEPTED", "CANCELLED", "SUPERSEDED", "EXPIRED", "REJECTED", "FULFILLED"];
const testKey = (t: any): string => String(t.code ?? t.loincNum ?? t.nameEn).trim().toUpperCase();

/** ADR-088: electronic lab order intake queue and reflex authorisation. An order is accepted only when the issuer states the prescriber is verified; unverified orders are listed as refused with the reason, never actioned. Cancel and supersede notices are shown, never hidden. */
export function IntakePage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState("queue");
  return (
    <>
      <PageHeader title={t("lx.eo.title")} sub={t("lx.eo.sub")} />
      <Tabs tabs={[{ id: "queue", label: t("lx.eo.queue") }, { id: "reflex", label: t("lx.eo.reflex") }]} value={tab} onChange={setTab} />
      {tab === "queue" ? <Queue /> : <Reflex />}
    </>
  );
}

export function TrustBadge({ o }: { o: any }) {
  const { t } = useTranslation();
  const ok = o.prescriber?.licenceVerifiedByIssuer === true;
  return <span className="inline-flex flex-wrap items-center gap-1.5"><Badge tone={ok ? "ok" : "crit"} data-testid="prescriber-label">{ok ? t("lx.eo.verified") : t("lx.eo.unverified")}</Badge><span className="text-xs text-muted-foreground">{t(`lx.eo.trust.${o.trustLevel ?? "PLATFORM_ATTESTED"}`, { defaultValue: t("lx.eo.trust.PLATFORM_ATTESTED") })}</span></span>;
}

function Queue() {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState("");
  const q = useGet<any[]>(["eo", status], `/electronic-orders${status ? `?status=${status}` : ""}`);
  const [open, setOpen] = useState<any>(null);
  return (
    <div className="space-y-3">
      <Note>{t("lx.eo.honesty")}</Note>
      <Field label={t("common.status")} className="max-w-xs"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("lx.all")}</option>{STATUSES.map((s) => <option key={s} value={s}>{t(`lx.st.${s}`)}</option>)}</Select></Field>
      <QState q={q} empty={t("lx.eo.none")}>
        {(rows) => (
          <Table head={[t("lx.eo.order"), t("common.status"), t("lx.eo.prescriber"), t("lx.eo.tests"), t("lx.eo.issued"), t("lx.eo.notice"), ""]}>
            {rows.map((o) => (
              <tr key={o.id} data-testid="eo-row">
                <Td className="font-mono text-xs" dir="ltr">{o.labOrderId}</Td><Td><Pill value={o.status} /></Td><Td><div>{o.prescriber?.name ?? "-"}</div><TrustBadge o={o} /></Td><Td>{o.tests?.length ?? 0}</Td><Td>{dt(o.issuedAt, i18n.language)}</Td>
                <Td className="max-w-56 text-xs">
                  {o.status === "CANCELLED" ? <Badge tone="crit">{t("lx.eo.cancelledNotice")}</Badge> : null}
                  {o.status === "SUPERSEDED" ? <Badge tone="warn">{t("lx.eo.supersededNotice", { n: o.supersededByVersion ?? "?" })}</Badge> : null}
                  {o.status === "REJECTED" ? <Badge tone="crit">{t(`lx.eo.reject.${o.rejectReason}`, { defaultValue: o.rejectReason ?? "" })}</Badge> : null}
                  {o.possibleDuplicateOfId ? <Badge tone="warn">{t("lx.eo.duplicate")}</Badge> : null}
                </Td>
                <Td className="text-end"><Button size="sm" variant="outline" onClick={() => setOpen(o)}>{t("lx.open")}</Button></Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      {open ? <Detail id={open.id} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const q = useGet<any>(["eo-one", id], `/electronic-orders/${id}`);
  const [accept, setAccept] = useState(false);
  const [amend, setAmend] = useState(false);
  const ap = useAct(() => call(`/electronic-orders/${id}/apply-amendment`), { done: () => setAmend(false), okKey: "lx.eo.amended" });
  return (
    <Modal open onClose={onClose} title={t("lx.eo.order")} wide>
      <QState q={q}>
        {(o) => (
          <div className="space-y-4 text-sm" data-testid="eo-detail">
            <div className="flex flex-wrap items-center gap-2"><Pill value={o.status} /><span className="font-medium">{o.prescriber?.name ?? "-"}{o.prescriber?.specialty ? ` · ${o.prescriber.specialty}` : ""}</span><TrustBadge o={o} />{o.prescriber?.licenceNo ? <span className="text-xs text-muted-foreground">{t("lx.eo.licence")}: {o.prescriber.licenceNo}</span> : null}</div>
            {o.status === "CANCELLED" ? <Note tone="warn">{t("lx.eo.cancelledBody")}</Note> : null}
            {o.status === "SUPERSEDED" ? <Note tone="warn">{t("lx.eo.supersededBody", { n: o.supersededByVersion ?? "?" })}</Note> : null}
            {o.status === "EXPIRED" ? <Note tone="warn">{t("lx.eo.expiredBody", { at: dt(o.validUntil, i18n.language) })}</Note> : null}
            {o.status === "REJECTED" ? <Note tone="warn">{t(`lx.eo.reject.${o.rejectReason}`, { defaultValue: o.rejectReason ?? "" })}</Note> : null}
            {o.possibleDuplicateOfId ? <Note tone="warn">{t("lx.eo.duplicateBody")}</Note> : null}
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
              <dt className="text-muted-foreground">{t("lx.eo.version")}</dt><dd>{o.version}</dd>
              <dt className="text-muted-foreground">{t("lx.eo.priority")}</dt><dd>{o.priority}</dd>
              <dt className="text-muted-foreground">{t("lx.eo.issued")}</dt><dd>{dt(o.issuedAt, i18n.language)}</dd>
              <dt className="text-muted-foreground">{t("lx.eo.validUntil")}</dt><dd>{dt(o.validUntil, i18n.language)}</dd>
            </dl>
            {o.clinicalInfo ? <p className="rounded-md bg-muted/60 px-3 py-2">{o.clinicalInfo}</p> : null}
            <ul className="list-disc ps-5">{(o.tests ?? []).map((x: any, i: number) => <li key={i}>{x.nameEn}{x.code ? ` (${x.code})` : ""}{x.loincNum ? ` · LOINC ${x.loincNum}` : ""}{x.fasting ? ` · ${t("lx.eo.fasting")}` : ""}</li>)}</ul>
            {o.amendment ? (
              <div className="rounded-md border border-[hsl(var(--warning)/0.4)] p-3" data-testid="amendment-box">
                <p className="mb-1 font-medium">{t("lx.eo.amendment", { n: o.amendment.newVersion })}</p>
                <p className="text-xs text-muted-foreground">{t("lx.eo.amendmentNote")}</p>
                <p className="mt-1 text-xs">{t("lx.eo.added")}: {(o.amendment.added ?? []).join(", ") || "-"} · {t("lx.eo.removed")}: {(o.amendment.removed ?? []).join(", ") || "-"}</p>
                {o.linkedLabOrderId && can("orders.edit") ? <div className="mt-2"><Button size="sm" onClick={() => setAmend(true)}>{t("lx.eo.applyAmendment")}</Button></div> : null}
              </div>
            ) : null}
            {o.linkedLabOrderId ? <Link className="text-primary underline" to={`/orders/${o.linkedLabOrderId}`}>{t("lx.eo.openOrder")}</Link> : null}
            <div className="flex justify-end gap-2">
              {o.status === "AVAILABLE" && can("orders.create") ? <Button onClick={() => setAccept(true)} disabled={o.prescriber?.licenceVerifiedByIssuer !== true}>{t("lx.eo.accept")}</Button> : null}
            </div>
            {accept ? <AcceptForm o={o} onClose={() => { setAccept(false); onClose(); }} /> : null}
            <Confirm open={amend} onClose={() => setAmend(false)} title={t("lx.eo.applyAmendment")} body={t("lx.eo.applyBody")} confirmLabel={t("lx.eo.applyAmendment")} pending={ap.isPending} error={ap.error} onConfirm={() => ap.mutate()} />
          </div>
        )}
      </QState>
    </Modal>
  );
}

function AcceptForm({ o, onClose }: { o: any; onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ fullName: "", dateOfBirth: "", sex: "UNKNOWN", phone: "" });
  const [ids, setIds] = useState<string[]>(["dateOfBirth", "phone"]);
  const [map, setMap] = useState<Record<string, string>>({});
  const [dup, setDup] = useState(false);
  const save = useAct(() => call(`/electronic-orders/${o.id}/accept`, { patient: { fullName: x.f.fullName, dateOfBirth: x.f.dateOfBirth || undefined, sex: x.f.sex, phone: x.f.phone || undefined }, identifiersChecked: ids, testMap: Object.fromEntries(Object.entries(map).filter(([, v]) => v.trim())), confirmNotDuplicate: dup || undefined, consentChannels: ["PRINTED"] }), { done: onClose, okKey: "lx.eo.accepted" });
  return (
    <Modal open onClose={onClose} title={t("lx.eo.accept")} wide>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["fullName"]).length && ids.length >= 2) save.mutate(); }}>
        <Note>{t("lx.eo.acceptNote")}</Note><span className="hidden sm:block" />
        <Field label={t("lx.eo.patientName")} error={x.err("fullName", true, t("lx.required"))}><Input value={x.f.fullName} onChange={x.set("fullName")} /></Field>
        <Field label={t("lx.eo.dob")}><Input type="date" value={x.f.dateOfBirth} onChange={x.set("dateOfBirth")} /></Field>
        <Field label={t("lx.eo.sex")}><Select value={x.f.sex} onChange={x.set("sex")}>{["F", "M", "OTHER", "UNKNOWN"].map((s) => <option key={s} value={s}>{s}</option>)}</Select></Field>
        <Field label={t("lx.dev.phone")}><Input dir="ltr" value={x.f.phone} onChange={x.set("phone")} /></Field>
        <PossibleExistingPatients form={{ fullName: x.f.fullName, phone: x.f.phone, nationalId: "", dateOfBirth: x.f.dateOfBirth, sex: x.f.sex }} />
        <fieldset className="sm:col-span-2"><legend className="mb-1 text-xs font-medium text-muted-foreground">{t("lx.eo.identifiers")}</legend><div className="flex flex-wrap gap-3 text-sm">{["dateOfBirth", "phone", "nationalId", "photoId"].map((c) => <label key={c} className="flex items-center gap-1.5"><input type="checkbox" checked={ids.includes(c)} onChange={(e) => setIds((v) => e.target.checked ? [...v, c] : v.filter((i) => i !== c))} />{t(`lx.eo.ids.${c}`)}</label>)}</div>{ids.length < 2 ? <p role="alert" className="mt-1 text-xs text-[hsl(var(--danger-text))]">{t("lx.eo.twoIds")}</p> : null}</fieldset>
        <div className="sm:col-span-2"><h4 className="mb-1 text-xs font-semibold text-muted-foreground">{t("lx.eo.mapTitle")}</h4><p className="mb-2 text-xs text-muted-foreground">{t("lx.eo.mapHint")}</p>
          <ul className="space-y-1.5">{(o.tests ?? []).map((tt: any, i: number) => <li key={i} className="flex flex-wrap items-center gap-2 text-sm"><span className="min-w-48 flex-1">{tt.nameEn}</span><Input aria-label={`${t("lx.eo.labCode")} ${tt.nameEn}`} className="w-40" placeholder={tt.code ?? t("lx.eo.labCode")} value={map[testKey(tt)] ?? ""} onChange={(e) => setMap((m) => ({ ...m, [testKey(tt)]: e.target.value }))} /></li>)}</ul></div>
        {o.possibleDuplicateOfId ? <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" className="mt-1" checked={dup} onChange={(e) => setDup(e.target.checked)} />{t("lx.eo.confirmNotDup")}</label> : null}
        <div className="sm:col-span-2 space-y-2"><ErrorNote error={save.error} /><div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("lx.eo.accept")}</Button></div></div>
      </form>
    </Modal>
  );
}

function Reflex() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const [order, setOrder] = useState<any>(null);
  const q = useGet<any[]>(["reflex", order?.id], `/orders/${order?.id}/reflex-authorisations`, Boolean(order));
  const [add, setAdd] = useState(false);
  const [rej, setRej] = useState<any>(null);
  const approve = useAct((id: string) => call(`/reflex-authorisations/${id}/approve`), { okKey: "lx.eo.reflexApproved" });
  const reject = useAct((id: string) => call(`/reflex-authorisations/${id}/reject`), { done: () => setRej(null) });
  return (
    <div className="space-y-3">
      <Note>{t("lx.eo.reflexNote")}</Note>
      <OrderPicker onPick={setOrder} />
      {order ? (
        <>
          <div className="flex flex-wrap items-center gap-3"><span className="font-medium">{order.orderNumber}</span>{can("orders.edit") ? <Button size="sm" onClick={() => setAdd(true)}>{t("lx.eo.requestReflex")}</Button> : null}</div>
          <ErrorNote error={approve.error} />
          <QState q={q} empty={t("lx.eo.noReflex")}>
            {(rows) => (
              <Table head={[t("lx.pol.testCode"), t("lx.eo.reason"), t("lx.eo.informed"), t("common.status"), t("lx.cf.when"), ""]}>
                {rows.map((r) => <tr key={r.id} data-testid="reflex-row"><Td>{r.testCode}</Td><Td className="max-w-64">{r.reason}</Td><Td>{r.patientInformedOfCharge ? t("lx.yes") : t("lx.no")}</Td><Td><Pill value={r.status} /></Td><Td>{dt(r.requestedAt, i18n.language)}</Td><Td className="text-end">{r.status === "PENDING" && can("results.medical_validate") ? <span className="inline-flex gap-1.5"><Button size="sm" onClick={() => approve.mutate(r.id)}>{t("lx.pol.approve")}</Button><Button size="sm" variant="outline" onClick={() => setRej(r)}>{t("lx.pol.reject")}</Button></span> : null}</Td></tr>)}
              </Table>
            )}
          </QState>
        </>
      ) : null}
      {add && order ? <ReflexForm orderId={order.id} onClose={() => setAdd(false)} /> : null}
      <Confirm open={Boolean(rej)} onClose={() => setRej(null)} danger title={t("lx.eo.rejectReflex")} body={t("lx.eo.rejectReflexBody")} confirmLabel={t("lx.pol.reject")} pending={reject.isPending} error={reject.error} onConfirm={() => rej && reject.mutate(rej.id)} />
    </div>
  );
}

function ReflexForm({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ testCode: "", reason: "" });
  const [informed, setInformed] = useState(false);
  const save = useAct(() => call(`/orders/${orderId}/reflex-authorisations`, { testCode: x.f.testCode.trim(), reason: x.f.reason, patientInformedOfCharge: informed }), { done: onClose, okKey: "lx.eo.reflexRequested" });
  return (
    <Modal open onClose={onClose} title={t("lx.eo.requestReflex")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["testCode", "reason"]).length) save.mutate(); }}>
        <Field label={t("lx.pol.testCode")} error={x.err("testCode", true, t("lx.required"))}><Input value={x.f.testCode} onChange={x.set("testCode")} /></Field>
        <Field label={t("lx.eo.reason")} error={x.err("reason", true, t("lx.required"))}><Textarea rows={2} value={x.f.reason} onChange={x.set("reason")} /></Field>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={informed} onChange={(e) => setInformed(e.target.checked)} />{t("lx.eo.informedBox")}</label>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("lx.eo.requestReflex")}</Button></div>
      </form>
    </Modal>
  );
}
