import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { GitMerge, UserPlus } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dOnly } from "@/lib/format";
import { Badge, Button, Card, Field, Input, focusOnMount, Modal, Select, Table, Tabs, Td, Textarea, useToast } from "@/components/ui";
import { SearchBox } from "@/components/kit";
import { EmptyState, Surface, TableSkeleton } from "@/brand/ui-kit";
import { ErrorNote, PageHeader } from "@/components/common";
import { PossibleExistingPatients } from "@/components/PossibleExistingPatients";
import { PassportScanPanel } from "@/components/PassportScanPanel";
import { draftToForm } from "@/lib/kiorex-passport-scan";

const BLOOD = ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

/** M1 standalone patient registry: search, register, duplicate detection and merge. */
export function PatientsPage() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ fullName: "", dateOfBirth: "", sex: "UNKNOWN", phone: "", nationalId: "", email: "", city: "", bloodGroup: "", notes: "", regMode: "", guardianName: "", guardianRelation: "PARENT", docNumber: "", docCountry: "", approxAge: "" });
  const [passportRef, setPassportRef] = useState<string | null>(null);
  const [merge, setMerge] = useState<{ members: any[]; target: string } | null>(null);
  const list = useQuery({ queryKey: ["patient-registry", q], queryFn: () => api<any[]>(`/patient-registry?search=${encodeURIComponent(q)}&limit=100`) });
  const dups = useQuery({ queryKey: ["patient-dups"], queryFn: () => api<any[]>("/patient-registry/duplicates"), enabled: tab === "dups" && can("patients.merge") });
  const create = useMutation({
    mutationFn: async () => {
      const { regMode, guardianName, guardianRelation, docNumber, docCountry, approxAge, ...fields } = f;
      const registration = !regMode ? undefined : { mode: regMode, ...(regMode === "E_AUTHORIZED_REPRESENTATIVE" ? { representative: { name: guardianName, relationship: guardianRelation } } : {}), ...(regMode === "F_INTERNATIONAL" ? { travelDocument: { number: docNumber, issuingCountry: docCountry } } : {}), ...(regMode === "D_TEMPORARY_UNKNOWN" && approxAge ? { approxAgeYears: Number(approxAge) } : {}) };
      const draft = { ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== "")), ...(registration ? { registration } : {}) };
      if (!passportRef) return api<any>("/patients", { body: draft });
      const r = await api<{ patientId: string }>("/patients/identity/passport/confirm", { body: { action: "CREATE", kiorexPatientRef: passportRef, draft } });
      return { id: r.patientId };
    },
    onSuccess: (p) => { setOpen(false); setPassportRef(null); void qc.invalidateQueries({ queryKey: ["patient-registry"] }); nav(`/patients/${p.id}`); },
  });
  const doMerge = useMutation({
    mutationFn: async () => { for (const m of merge!.members.filter((x) => x.id !== merge!.target)) await api(`/patients/${m.id}/merge`, { body: { targetId: merge!.target } }); },
    onSuccess: () => { setMerge(null); void qc.invalidateQueries(); toast(t("pat.merged")); },
  });
  const tabs = [{ id: "all", label: t("pat.all") }, ...(can("patients.merge") ? [{ id: "dups", label: t("pat.duplicates") }] : [])];
  return (
    <>
      <PageHeader title={t("pat.title")} sub={t("pat.sub")} actions={can("patients.write") ? <Button onClick={() => setOpen(true)}><UserPlus aria-hidden className="size-4" />{t("pat.new")}</Button> : null} />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === "all" ? (
        <>
          <div className="mb-3"><SearchBox value={q} onChange={setQ} placeholder={t("pat.searchHint")} /></div>
          {list.isLoading ? <Surface><TableSkeleton rows={8} cols={6} /></Surface> : !list.data?.length ? <EmptyState title={t("common.none")} /> : (
            <Table head={[t("pat.mrn"), t("orders.fullName"), t("orders.dob"), t("orders.sex"), t("orders.phone"), t("pat.visits")]}>
              {list.data.map((p) => (
                <tr key={p.id} className="hover:bg-accent/40">
                  <Td><Link className="font-mono text-xs font-semibold text-primary hover:underline" to={`/patients/${p.id}`}>{p.mrn ?? "-"}</Link></Td>
                  <Td><Link to={`/patients/${p.id}`} className="font-medium hover:underline" dir="auto">{p.fullName}</Link>{p.conditions?.length ? <Badge tone="info" className="ms-2">{p.conditions.join(", ")}</Badge> : null}</Td>
                  <Td>{p.dateOfBirth ? dOnly(p.dateOfBirth, i18n.language) : "-"}</Td>
                  <Td>{t(`orders.sexes.${p.sex}`, { defaultValue: p.sex })}</Td>
                  <Td><bdi dir="ltr" className="tabular-nums">{p.phone ?? "-"}</bdi></Td>
                  <Td className="tabular-nums">{p._count?.orders ?? 0}</Td>
                </tr>
              ))}
            </Table>
          )}
        </>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t("pat.dupNote")}</p>
          {dups.isLoading ? <Surface><TableSkeleton rows={3} cols={4} /></Surface> : !dups.data?.length ? <EmptyState title={t("pat.noDups")} /> : dups.data.map((g, i) => (
            <Card key={i} className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={g.outcome === "VERIFIED_EXISTING" ? "ok" : "warn"}>{t(`pat.dup.outcome.${g.outcome}`, { defaultValue: g.outcome })}</Badge>
                <span className="text-xs text-muted-foreground">{t("pat.dup.score")}: <strong className="tabular-nums">{Math.round((g.score ?? 0) * 100)}%</strong></span>
                {g.reasons.map((r: string) => <Badge key={r} tone="muted">{t(`pat.reason.${r}`, { defaultValue: r })}</Badge>)}
              </div>
              {g.pairs?.slice(0, 3).map((pr: any, k: number) => (
                <p key={k} className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground"><span>{t("pat.dup.pairReasons")}:</span>{pr.reasons.filter((x: any) => x.result === "agree" || x.result === "disagree").map((x: any) => <span key={x.attribute} className="rounded-full border border-border px-2 py-0.5">{t(`pat.pe.attr.${x.attribute}`, { defaultValue: x.attribute })} {x.result === "agree" ? "✓" : "✗"}<span className="sr-only"> {t(x.result === "agree" ? "pat.dup.agree" : "pat.dup.disagree")}</span></span>)}</p>
              ))}
              <ul className="divide-y divide-border text-sm">{g.members.map((m: any) => <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><Link className="font-medium hover:underline" to={`/patients/${m.id}`} dir="auto">{m.fullName}</Link> <span className="font-mono text-xs text-muted-foreground">{m.mrn}</span></span><span className="text-xs text-muted-foreground">{m.dateOfBirth ? dOnly(m.dateOfBirth, i18n.language) : ""} · <bdi dir="ltr">{m.phone ?? ""}</bdi></span></li>)}</ul>
              <Button size="sm" variant="outline" onClick={() => setMerge({ members: g.members, target: g.members[0].id })}><GitMerge aria-hidden className="size-4" />{t("pat.merge")}</Button>
            </Card>
          ))}
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={t("pat.new")} wide>
        <div className="grid gap-3 sm:grid-cols-2">
          <PassportScanPanel onCreate={(d, ref) => { setF({ ...f, ...draftToForm(d) }); setPassportRef(ref); }} onLinked={(id) => { setOpen(false); void qc.invalidateQueries({ queryKey: ["patient-registry"] }); nav(`/patients/${id}`); }} />
          {passportRef && <p role="status" className="rounded-lg bg-muted/60 p-2 text-xs sm:col-span-2">{t("pat.passport.fill")}</p>}
          <Field label={t("orders.fullName")} className="sm:col-span-2"><Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} ref={focusOnMount} /></Field>
          <Field label={t("orders.dob")}><Input type="date" value={f.dateOfBirth} onChange={(e) => setF({ ...f, dateOfBirth: e.target.value })} /></Field>
          <Field label={t("orders.sex")}><Select value={f.sex} onChange={(e) => setF({ ...f, sex: e.target.value })}>{["F", "M", "OTHER", "UNKNOWN"].map((s) => <option key={s} value={s}>{t(`orders.sexes.${s}`)}</option>)}</Select></Field>
          <Field label={t("pat.reg.type")}><Select value={f.regMode} onChange={(e) => setF({ ...f, regMode: e.target.value })}><option value="">{t("pat.reg.routine")}</option>{["E_AUTHORIZED_REPRESENTATIVE", "F_INTERNATIONAL", "D_TEMPORARY_UNKNOWN"].map((m) => <option key={m} value={m}>{t(`pat.reg.${m}`)}</option>)}</Select></Field>
          {f.regMode === "E_AUTHORIZED_REPRESENTATIVE" && <><Field label={t("pat.reg.guardian")}><Input value={f.guardianName} onChange={(e) => setF({ ...f, guardianName: e.target.value })} /></Field><Field label={t("pat.reg.relation")}><Select value={f.guardianRelation} onChange={(e) => setF({ ...f, guardianRelation: e.target.value })}>{["PARENT", "LEGAL_GUARDIAN", "CAREGIVER", "SPOUSE", "CHILD", "REPRESENTATIVE"].map((r) => <option key={r} value={r}>{t(`pat.reg.rel.${r}`)}</option>)}</Select></Field></>}
          {f.regMode === "F_INTERNATIONAL" && <><Field label={t("pat.reg.passport")}><Input dir="ltr" value={f.docNumber} onChange={(e) => setF({ ...f, docNumber: e.target.value })} /></Field><Field label={t("pat.reg.country")}><Input dir="ltr" maxLength={3} value={f.docCountry} onChange={(e) => setF({ ...f, docCountry: e.target.value })} /></Field></>}
          {f.regMode === "D_TEMPORARY_UNKNOWN" && <Field label={t("pat.reg.age")}><Input dir="ltr" inputMode="numeric" value={f.approxAge} onChange={(e) => setF({ ...f, approxAge: e.target.value })} /></Field>}
          <Field label={t("orders.phone")}><Input value={f.phone} inputMode="tel" onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label={t("orders.nationalId")}><Input value={f.nationalId} inputMode="numeric" onChange={(e) => setF({ ...f, nationalId: e.target.value })} /></Field>
          <PossibleExistingPatients form={f} onOpen={(id) => { setOpen(false); nav(`/patients/${id}`); }} />
          <Field label={t("pat.email")}><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label={t("pat.city")}><Input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
          <Field label={t("pat.blood")}><Select value={f.bloodGroup} onChange={(e) => setF({ ...f, bloodGroup: e.target.value })}>{BLOOD.map((b) => <option key={b} value={b}>{b || "-"}</option>)}</Select></Field>
          <Field label={t("pat.notes")} className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
        <div className="mt-4 space-y-2"><ErrorNote error={create.error} /><Button disabled={f.fullName.length < 2 || create.isPending} onClick={() => create.mutate()}>{t("common.save")}</Button></div>
      </Modal>
      <Modal open={Boolean(merge)} onClose={() => setMerge(null)} title={t("pat.merge")}>
        {merge ? (
          <div className="space-y-3 text-sm">
            <p>{t("pat.mergeNote")}</p>
            <div className="space-y-1">{merge.members.map((m) => <label key={m.id} className="flex items-center gap-2"><input type="radio" name="keep" checked={merge.target === m.id} onChange={() => setMerge({ ...merge, target: m.id })} /><span dir="auto">{m.fullName}</span><span className="font-mono text-xs text-muted-foreground">{m.mrn}</span></label>)}</div>
            <ErrorNote error={doMerge.error} />
            <Button disabled={doMerge.isPending} onClick={() => doMerge.mutate()}>{t("pat.mergeConfirm")}</Button>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
