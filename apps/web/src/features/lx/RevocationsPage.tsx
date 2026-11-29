import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { api } from "@/lib/api";
import { dt } from "@/lib/format";
import { Button, Field, Modal, Select, Table, Td, Textarea } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Confirm, Note, Pill, QState, call, useAct, useFields, useGet } from "./lx";
import { OrderPicker } from "./OrderPicker";

/** ADR-080: report revocation. A signed report is never deleted: a signatory requests revocation, a DIFFERENT signatory approves (two-person) unless the lab has no second signatory, in which case the single-signatory exception is recorded and shown. */
export function RevocationsPage() {
  const { t, i18n } = useTranslation();
  const { can, me } = useAuth();
  const [status, setStatus] = useState("");
  const q = useGet<any[]>(["revocations", status], `/report-revocations${status ? `?status=${status}` : ""}`);
  const pol = useGet<any>(["revoke-policy"], "/report-revocations/policy");
  const [req, setReq] = useState(false);
  const [appr, setAppr] = useState<any>(null);
  const [dec, setDec] = useState<any>(null);
  const approve = useAct((id: string) => call(`/report-revocations/${id}/approve`), { done: () => setAppr(null), okKey: "lx.rv.approved" });
  const decline = useAct((v: { id: string; note: string }) => call(`/report-revocations/${v.id}/decline`, { note: v.note || undefined }), { done: () => setDec(null) });
  const sign = can("reports.sign");
  return (
    <>
      <PageHeader title={t("lx.rv.title")} sub={t("lx.rv.sub")} actions={sign ? <Button onClick={() => setReq(true)}>{t("lx.rv.request")}</Button> : undefined} />
      <div className="mb-4 space-y-2">
        {pol.data ? <Note testId="revoke-policy">{pol.data.mode === "TWO_PERSON" ? t("lx.rv.policyTwo") : t("lx.rv.policySingle", { code: t(`lx.rv.exc.${pol.data.exceptionCode}`, { defaultValue: pol.data.exceptionCode ?? "" }) })}</Note> : null}
        <Note>{t("lx.rv.honesty")}</Note>
      </div>
      <Field label={t("common.status")} className="mb-3 max-w-xs"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("lx.all")}</option>{["PENDING", "APPROVED", "REJECTED", "CANCELLED"].map((s) => <option key={s} value={s}>{t(`lx.st.${s}`)}</option>)}</Select></Field>
      <QState q={q} empty={t("lx.rv.none")}>
        {(rows) => (
          <Table head={[t("lx.rv.report"), t("lx.rv.reasonCode"), t("lx.eo.reason"), t("common.status"), t("lx.rv.requestedAt"), t("lx.rv.decision"), ""]}>
            {rows.map((r) => (
              <tr key={r.id} data-testid="revocation-row">
                <Td className="font-mono text-xs">{String(r.reportVersionId).slice(-8)}</Td><Td>{t(`lx.rv.codes.${r.reasonCode}`, { defaultValue: r.reasonCode })}</Td><Td className="max-w-64">{r.reason}</Td><Td><Pill value={r.status} /></Td><Td>{dt(r.requestedAt, i18n.language)}</Td><Td className="max-w-48 text-xs">{r.decidedAt ? `${dt(r.decidedAt, i18n.language)}${r.decisionNote ? ` · ${r.decisionNote}` : ""}` : "-"}</Td>
                <Td className="text-end">{r.status === "PENDING" && sign ? (r.requestedBy === me?.user.id ? <span className="text-xs text-muted-foreground">{t("lx.rv.needsOther")}</span> : <span className="inline-flex gap-1.5"><Button size="sm" onClick={() => setAppr(r)}>{t("lx.pol.approve")}</Button><Button size="sm" variant="outline" onClick={() => setDec(r)}>{t("lx.rv.decline")}</Button></span>) : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      {req ? <RequestForm onClose={() => setReq(false)} /> : null}
      <Confirm open={Boolean(appr)} onClose={() => setAppr(null)} danger title={t("lx.rv.approveTitle")} body={t("lx.rv.approveBody")} confirmLabel={t("lx.rv.approveCta")} pending={approve.isPending} error={approve.error} onConfirm={() => appr && approve.mutate(appr.id)} />
      <Confirm open={Boolean(dec)} onClose={() => setDec(null)} title={t("lx.rv.declineTitle")} body={t("lx.rv.declineBody")} reason={t("lx.rv.declineNote")} confirmLabel={t("lx.rv.decline")} pending={decline.isPending} error={decline.error} onConfirm={(n) => dec && decline.mutate({ id: dec.id, note: n })} />
    </>
  );
}

function RequestForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [order, setOrder] = useState<any>(null);
  const [reports, setReports] = useState<any[] | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [rid, setRid] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const x = useFields({ reasonCode: "WRONG_PATIENT", reason: "" });
  const pick = async (o: any) => { setOrder(o); setRid(""); setErr(null); try { setReports(await api<any[]>(`/orders/${o.id}/reports`)); } catch (e) { setErr(e); } };
  const save = useAct(() => call(`/reports/${rid}/revoke`, { reason: x.f.reason, reasonCode: x.f.reasonCode }), { done: () => { setConfirmOpen(false); onClose(); }, okKey: "lx.rv.requested" });
  return (
    <Modal open onClose={onClose} title={t("lx.rv.request")} wide>
      <div className="space-y-3">
        <OrderPicker onPick={(o) => void pick(o)} />
        <ErrorNote error={err} />
        {order ? <p className="text-sm font-medium">{order.orderNumber}</p> : null}
        {reports ? (reports.length ? <Field label={t("lx.rv.report")}><Select value={rid} onChange={(e) => setRid(e.target.value)}><option value="">-</option>{reports.map((r) => <option key={r.id} value={r.id}>v{r.version} · {dt(r.signedAt)}{r.releases?.length ? ` · ${t("lx.rv.released")}` : ""}</option>)}</Select></Field> : <p className="text-sm text-muted-foreground">{t("lx.rv.noReports")}</p>) : null}
        {rid ? (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["reason"]).length) setConfirmOpen(true); }}>
            <Field label={t("lx.rv.reasonCode")}><Select value={x.f.reasonCode} onChange={x.set("reasonCode")}>{["WRONG_PATIENT", "WRONG_DOCUMENT", "CLERICAL_ERROR", "OTHER"].map((c) => <option key={c} value={c}>{t(`lx.rv.codes.${c}`)}</option>)}</Select></Field>
            <Field label={t("lx.eo.reason")} error={x.err("reason", true, t("lx.required"))}><Textarea rows={3} value={x.f.reason} onChange={x.set("reason")} /></Field>
            <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button variant="destructive" type="submit">{t("lx.rv.request")}</Button></div>
          </form>
        ) : null}
      </div>
      <Confirm open={confirmOpen} onClose={() => setConfirmOpen(false)} danger title={t("lx.rv.requestTitle")} body={t("lx.rv.requestBody")} confirmLabel={t("lx.rv.request")} pending={save.isPending} error={save.error} onConfirm={() => save.mutate()} />
    </Modal>
  );
}
