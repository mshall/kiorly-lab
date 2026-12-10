import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dOnly, money } from "@/lib/format";
import { Badge, Button, Card, CardTitle, Input, Table, Td } from "@/components/ui";
import { EmptyState } from "@/brand/ui-kit";
import { ErrorNote, PageHeader } from "@/components/common";

interface Entry { id: string; payerRef: string; status: string; since: string; ageDays: number; currency?: string; openMinor?: number }
interface Queues { summary: { name: string; count: number; openMinor: Record<string, number> }[]; queues: Record<string, Entry[]> }
interface Claim { claimId: string; status: string; currency: string; items: { serviceRef: string; code?: string; quantity: number; amountMinor: number; approvedMinor?: number }[]; totalMinor: number; approvedMinor?: number; paidMinor?: number }

/** The claims desk (V4.3 34): the work queues, and the next step for one claim. Payers are recorded by hand; nothing is sent to an insurer from here. */
export function InsurancePage() {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState<{ queue: string; claimId: string | null }>({ queue: "toSubmit", claimId: null });
  const q = useQuery({ queryKey: ["insurance-queues"], queryFn: () => api<Queues>("/insurance/queues"), retry: false });
  const cash = (minor: number, currency?: string) => money(minor / 100, currency, i18n.language);
  if (q.error instanceof ApiError && q.error.code === "FEATURE_DISABLED") return <><PageHeader title={t("ins.title")} /><EmptyState title={t("ins.off")} /></>;
  const rows = q.data?.queues[open.queue] ?? [];
  return (
    <>
      <PageHeader title={t("ins.title")} sub={t("ins.sub")} />
      <ErrorNote error={q.error} />
      <div className="mb-4 flex flex-wrap gap-2">
        {q.data?.summary.filter((s) => s.name !== "approvalsPending").map((s) => (
          <Button key={s.name} variant={open.queue === s.name ? "default" : "outline"} aria-pressed={open.queue === s.name} onClick={() => setOpen({ queue: s.name, claimId: null })}>
            {t(`ins.q.${s.name}`)} ({s.count}){Object.entries(s.openMinor).map(([c, v]) => ` · ${cash(v, c)}`)}
          </Button>
        ))}
      </div>
      <Card>
        {q.data && !rows.length ? <EmptyState title={t("ins.empty")} /> : (
          <Table head={[t("ins.payer"), t("ins.status"), t("ins.since"), t("ins.days"), t("ins.amount"), ""]}>
            {rows.map((r) => (
              <tr key={r.id}>
                <Td>{r.payerRef}</Td><Td><Badge tone="muted">{t(`ins.s.${r.status}`)}</Badge></Td><Td>{dOnly(r.since)}</Td><Td>{r.ageDays}</Td><Td>{cash(r.openMinor ?? 0, r.currency)}</Td>
                <Td><Button size="sm" variant="outline" aria-expanded={open.claimId === r.id} onClick={() => setOpen({ ...open, claimId: open.claimId === r.id ? null : r.id })}>{t("ins.open")}</Button></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {open.claimId ? <ClaimPanel key={open.claimId} claimId={open.claimId} /> : null}
    </>
  );
}

function ClaimPanel({ claimId }: { claimId: string }) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const qc = useQueryClient();
  const claim = useQuery({ queryKey: ["insurance-claim", claimId], queryFn: () => api<Claim>(`/insurance/claims/${claimId}`) });
  const [approved, setApproved] = useState<Record<number, string>>({});
  const [code, setCode] = useState("");
  const [paid, setPaid] = useState("");
  const [reference, setReference] = useState("");
  const act = useMutation({
    mutationFn: ({ verb, body }: { verb: string; body?: object }) => api(`/insurance/claims/${claimId}/${verb}`, { method: "POST", body: body ?? {} }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["insurance-queues"] }); void qc.invalidateQueries({ queryKey: ["insurance-claim", claimId] }); },
  });
  const c = claim.data;
  if (!c) return <ErrorNote error={claim.error} />;
  const cash = (minor: number) => money(minor / 100, c.currency, i18n.language);
  const toMinor = (v: string) => Math.round(Number(v) * 100);
  const deciding = (c.status === "SUBMITTED" || c.status === "IN_REVIEW") && can("billing.pricing");
  const paying = (c.status === "APPROVED" || c.status === "PARTIALLY_APPROVED") && can("billing.payment");
  return (
    <Card className="mt-4">
      <CardTitle>{t("ins.claim")} <span className="font-mono text-xs" dir="ltr">{c.claimId}</span></CardTitle>
      <ul className="my-2 space-y-1 text-sm">
        {c.items.map((i, n) => (
          <li key={n} className="flex flex-wrap items-center gap-2">
            <span dir="ltr">{i.code ?? i.serviceRef}</span><span>× {i.quantity}</span><span>{cash(i.amountMinor)}</span>
            {i.approvedMinor != null ? <span className="opacity-70">{t("ins.approved")} {cash(i.approvedMinor)}</span> : null}
            {deciding ? <Input className="w-32" inputMode="decimal" aria-label={`${t("ins.approved")} ${i.code ?? i.serviceRef}`} value={approved[n] ?? ""} onChange={(e) => setApproved({ ...approved, [n]: e.target.value })} placeholder={t("ins.approved")} /> : null}
          </li>
        ))}
      </ul>
      <p className="text-sm">{t("ins.total")} {cash(c.totalMinor)} · {t("ins.approved")} {c.approvedMinor == null ? "—" : cash(c.approvedMinor)} · {t("ins.paid")} {cash(c.paidMinor ?? 0)}</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        {c.status === "DRAFT" && can("billing.invoice") ? <Button disabled={act.isPending} onClick={() => act.mutate({ verb: "submit" })}>{t("ins.submit")}</Button> : null}
        {c.status === "SUBMITTED" && can("billing.invoice") ? <Button variant="outline" disabled={act.isPending} onClick={() => act.mutate({ verb: "in-review" })}>{t("ins.review")}</Button> : null}
        {deciding ? (
          <>
            <Input className="w-40" aria-label={t("ins.rejection")} placeholder={t("ins.rejection")} value={code} onChange={(e) => setCode(e.target.value)} />
            <Button disabled={act.isPending || c.items.some((_, n) => !approved[n]?.trim())} onClick={() => act.mutate({ verb: "adjudicate", body: { approvedMinor: c.items.map((_, n) => toMinor(approved[n]!)), ...(code.trim() ? { rejectionCode: code.trim() } : {}) } })}>{t("ins.decide")}</Button>
          </>
        ) : null}
        {paying ? (
          <>
            <Input className="w-32" inputMode="decimal" aria-label={t("ins.paid")} placeholder={t("ins.paid")} value={paid} onChange={(e) => setPaid(e.target.value)} />
            <Input className="w-40" aria-label={t("ins.reference")} placeholder={t("ins.reference")} value={reference} onChange={(e) => setReference(e.target.value)} />
            <Button disabled={act.isPending || !paid.trim() || !reference.trim()} onClick={() => act.mutate({ verb: "remit", body: { paidMinor: toMinor(paid), remittanceRef: reference.trim() } })}>{t("ins.record")}</Button>
          </>
        ) : null}
      </div>
      <ErrorNote error={act.error} />
      {c.status === "REJECTED" || c.status === "PARTIALLY_APPROVED" ? <Appeals claimId={claimId} /> : null}
    </Card>
  );
}

interface Appeal { id: string; reason: string; filedAt: string; outcome: string | null }

/** A disputed answer is recorded and followed up; it never changes an amount by itself. */
function Appeals({ claimId }: { claimId: string }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["insurance-appeals", claimId], queryFn: () => api<Appeal[]>(`/insurance/claims/${claimId}/appeals`) });
  const [reason, setReason] = useState("");
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body: object }) => api(path, { method: "POST", body }),
    onSuccess: () => { setReason(""); void qc.invalidateQueries({ queryKey: ["insurance-appeals", claimId] }); void qc.invalidateQueries({ queryKey: ["insurance-queues"] }); },
  });
  const open = list.data?.find((a) => !a.outcome);
  return (
    <div className="mt-4 border-t pt-3 text-sm">
      <p className="font-medium">{t("ins.appeals")}</p>
      <ul className="my-2 space-y-1">{list.data?.map((a) => <li key={a.id}>{dOnly(a.filedAt)} · {a.reason} · {t(`ins.o.${a.outcome ?? "OPEN"}`)}</li>)}</ul>
      {open && can("billing.pricing") ? (
        <div className="flex flex-wrap gap-2">{(["UPHELD", "OVERTURNED", "WITHDRAWN"] as const).map((outcome) => <Button key={outcome} size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ path: `/insurance/appeals/${open.id}/decide`, body: { outcome } })}>{t(`ins.o.${outcome}`)}</Button>)}</div>
      ) : null}
      {!open && can("billing.invoice") ? (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: `/insurance/claims/${claimId}/appeals`, body: { reason } }); }}>
          <Input className="w-72" required minLength={5} aria-label={t("ins.appealReason")} placeholder={t("ins.appealReason")} value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button type="submit" size="sm" disabled={act.isPending}>{t("ins.fileAppeal")}</Button>
        </form>
      ) : null}
      <ErrorNote error={act.error} />
    </div>
  );
}
