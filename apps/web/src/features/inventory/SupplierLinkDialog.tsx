import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dt } from "@/lib/format";
import { Badge, Button, Field, Input, Modal, Select, Table, Td, useToast } from "@/components/ui";
import { ErrorNote } from "@/components/common";

/**
 * Buyer side of the supplier order link (contracts 1.45.0, flag lab.supplier_order_link, launch-locked OFF): send or resend the signed link (whole-unit
 * orders only), withdraw it, see each view and the supplier's answer, and approve or reject a change proposal (po.approve).
 */
export function SupplierLinkDialog({ po, onClose }: { po: { id: string; number: string }; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [via, setVia] = useState("");
  const [reason, setReason] = useState("");
  const st = useQuery({ queryKey: ["supplier-link", po.id], queryFn: () => api<any>(`/inventory/purchase-orders/${po.id}/supplier-link`) });
  const done = (k: string) => { void qc.invalidateQueries({ queryKey: ["supplier-link", po.id] }); void qc.invalidateQueries({ queryKey: ["inv-pos"] }); toast(t(k)); };
  const issue = useMutation({ mutationFn: () => api(`/inventory/purchase-orders/${po.id}/supplier-link`, { body: via ? { via } : {} }), onSuccess: () => done("supLink.staff.sent") });
  const revoke = useMutation({ mutationFn: () => api(`/inventory/purchase-orders/${po.id}/supplier-link/revoke`, { body: { reason } }), onSuccess: () => { setReason(""); done("supLink.staff.revoked"); } });
  const decide = useMutation({ mutationFn: (v: { id: string; decision: "APPROVE" | "REJECT" }) => api(`/inventory/purchase-orders/supplier-responses/${v.id}/decision`, { body: { decision: v.decision } }), onSuccess: () => done("supLink.staff.decided") });
  const m = can("inventory.manage");
  const s = st.data;
  return (
    <Modal open onClose={onClose} title={`${t("supLink.staff.title")} · ${po.number}`}>
      <div className="space-y-4 text-sm" data-testid="supplier-link-dialog">
        {st.isError ? <ErrorNote error={st.error} /> : null}
        {s && !s.enabled ? <p className="rounded-lg bg-muted p-3">{t("supLink.staff.off")}</p> : null}
        {s && !s.wholeUnits ? <p className="rounded-lg bg-muted p-3" data-testid="supplier-link-fractional">{t("supLink.staff.fractional")}</p> : null}
        {s ? <p>{t("supLink.staff.status")}: <Badge tone={s.supplierStatus === "DECLINED" || s.supplierStatus === "CHANGES_REJECTED" ? "muted" : s.supplierStatus ? "ok" : "info"}>{t(`supLink.supplierStatus.${s.supplierStatus ?? "NONE"}`)}</Badge></p> : null}
        {m && s?.enabled && s.wholeUnits ? (
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t("supLink.staff.via")}><Select value={via} onChange={(e) => setVia(e.target.value)}><option value="">{t("supLink.staff.viaAuto")}</option><option value="EMAIL">{t("supLink.staff.EMAIL")}</option><option value="WHATSAPP">{t("supLink.staff.WHATSAPP")}</option></Select></Field>
            <Button onClick={() => issue.mutate()} disabled={issue.isPending}>{s.links.some((l: any) => l.status === "ACTIVE") ? t("supLink.staff.resend") : t("supLink.staff.send")}</Button>
          </div>
        ) : null}
        <ErrorNote error={issue.error ?? revoke.error ?? decide.error} />
        {s?.links?.length ? (
          <Table head={[t("supLink.staff.sentAt"), t("common.status"), t("supLink.staff.views"), t("supLink.validUntil")]}>
            {s.links.map((l: any) => <tr key={l.id} data-testid="supplier-link-row"><Td>{dt(l.createdAt, i18n.language)}</Td><Td>{t(`supLink.linkStatus.${l.status}`)}</Td><Td className="tabular-nums">{l.viewCount}</Td><Td>{dt(l.expiresAt, i18n.language)}</Td></tr>)}
          </Table>
        ) : null}
        {m && s?.links?.some((l: any) => l.status === "ACTIVE" || l.status === "RESPONDED") ? (
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t("supLink.staff.revokeReason")}><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <Button variant="outline" disabled={reason.trim().length < 3 || revoke.isPending} onClick={() => revoke.mutate()}>{t("supLink.staff.revoke")}</Button>
          </div>
        ) : null}
        {s?.responses?.map((r: any) => (
          <div key={r.id} className="space-y-1 rounded-lg border p-3" data-testid="supplier-response">
            <p className="font-medium">{t(`supLink.action.${r.action}`)} · {dt(r.at, i18n.language)}</p>
            {r.reason ? <p>{r.reason}</p> : null}
            {r.proposedDeliveryDate ? <p>{t("supLink.newDate")}: {r.proposedDeliveryDate}</p> : null}
            {r.lines?.length ? <p>{t("supLink.staff.changedLines", { n: r.lines.length })}</p> : null}
            {r.decision ? <p>{t(`supLink.decision.${r.decision}`)}</p> : null}
            {r.decision === "PENDING" && can("po.approve") ? <span className="inline-flex gap-2"><Button size="sm" onClick={() => decide.mutate({ id: r.id, decision: "APPROVE" })}>{t("supLink.staff.approve")}</Button><Button size="sm" variant="outline" onClick={() => decide.mutate({ id: r.id, decision: "REJECT" })}>{t("supLink.staff.reject")}</Button></span> : null}
          </div>
        ))}
        <div className="flex justify-end"><Button variant="outline" onClick={onClose}>{t("supLink.staff.close")}</Button></div>
      </div>
    </Modal>
  );
}
