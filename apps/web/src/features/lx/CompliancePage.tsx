import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useAuth } from "@/lib/auth";
import { dOnly, dt } from "@/lib/format";
import { Badge, Button, Card, CardTitle, Field, Input, Modal, Select, Table, Tabs, Td, Textarea } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Confirm, Note, Pill, QState, call, csv, put, toIso, useAct, useFields, useGet } from "./lx";

const DAY = 86_400_000;

/** L-P0-2 / L-P0-3 / D-L05 (ADR-087): facility verification and accreditation, country policy rules, participation switches. The lab states and submits; two different Kiorex platform reviewers decide, so nothing here approves the lab itself. */
export function CompliancePage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const tabs = [{ id: "facility", label: t("lx.fac.tab") }, ...(can("settings.manage") ? [{ id: "policy", label: t("lx.pol.tab") }] : []), { id: "participation", label: t("lx.par.tab") }];
  const [tab, setTab] = useState("facility");
  return (
    <>
      <PageHeader title={t("lx.comp.title")} sub={t("lx.comp.sub")} />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === "facility" ? <FacilityTab /> : tab === "policy" ? <PolicyTab /> : <ParticipationTab />}
    </>
  );
}

function FacilityTab() {
  const { t, i18n } = useTranslation();
  const { can, me } = useAuth();
  const q = useGet<any[]>(["facility"], "/facility");
  const [edit, setEdit] = useState<{ labId: string | null } | null>(null);
  const [accr, setAccr] = useState(false);
  const [hist, setHist] = useState<any>(null);
  const [submit, setSubmit] = useState<any>(null);
  const sub = useAct((labId: string | null) => call("/facility/submit", { labId }), { done: () => setSubmit(null), okKey: "lx.fac.submitted" });
  const manage = can("settings.manage");
  const lang = i18n.language;
  const editable = (r: any) => ["PENDING", "REJECTED", "EXPIRED"].includes(r.storedState);
  return (
    <div className="space-y-4">
      <Note testId="facility-honesty">{t("lx.fac.honesty")}</Note>
      <div className="flex flex-wrap gap-2">
        {manage ? <Button onClick={() => setEdit({ labId: null })}>{t("lx.fac.editOrg")}</Button> : null}
        {manage ? <Button variant="outline" onClick={() => setAccr(true)}>{t("lx.fac.addAccr")}</Button> : null}
      </div>
      <QState q={q} empty={t("lx.fac.none")}>
        {(rows) => (
          <div className="grid gap-4 lg:grid-cols-2">
            {rows.map((r) => {
              const soon = r.licenceExpiresAt && new Date(r.licenceExpiresAt).getTime() - Date.now() < 30 * DAY;
              return (
                <Card key={r.id} data-testid="facility-card">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">{r.labId ? (me?.labs.find((l) => l.id === r.labId)?.name ?? r.labId) : t("lx.fac.org")}</h3>
                    <Pill value={r.state} />
                  </div>
                  <p className="mb-3 text-xs text-muted-foreground">{r.state === "VERIFIED" ? t("lx.fac.verifiedText") : t("lx.fac.notVerifiedText")}</p>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
                    <dt className="text-muted-foreground">{t("lx.fac.authority")}</dt><dd>{r.licenceAuthority ?? "-"}</dd>
                    <dt className="text-muted-foreground">{t("lx.fac.licenceNo")}</dt><dd>{r.licenceNo ?? "-"}</dd>
                    <dt className="text-muted-foreground">{t("lx.fac.licenceExpiry")}</dt><dd>{dOnly(r.licenceExpiresAt, lang)} {soon ? <Badge tone="warn">{t("lx.fac.expiresSoon")}</Badge> : null}</dd>
                    <dt className="text-muted-foreground">{t("lx.fac.director")}</dt><dd>{r.directorName ?? "-"} {r.directorLicenceNo ? `(${r.directorLicenceNo})` : ""}</dd>
                    <dt className="text-muted-foreground">{t("lx.fac.evidence")}</dt><dd>{r.evidenceRecorded ? t("lx.fac.evidenceYes") : t("lx.fac.evidenceNo")}</dd>
                    <dt className="text-muted-foreground">{t("lx.fac.validUntil")}</dt><dd>{dOnly(r.validUntil, lang)}</dd>
                    <dt className="text-muted-foreground">{t("lx.fac.submittedAt")}</dt><dd>{dt(r.submittedAt, lang)}</dd>
                    <dt className="text-muted-foreground">{t("lx.fac.decidedAt")}</dt><dd>{dt(r.decidedAt, lang)}</dd>
                  </dl>
                  {r.decisionNote ? <p className="mt-2 rounded-md bg-muted/60 px-3 py-2 text-sm"><span className="font-medium">{t("lx.fac.decisionNote")}: </span>{r.decisionNote}</p> : null}
                  {r.state === "UNDER_REVIEW" ? <p className="mt-2 text-xs text-muted-foreground">{t("lx.fac.underReviewText")}</p> : null}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {manage && editable(r) ? <Button size="sm" variant="outline" onClick={() => setEdit({ labId: r.labId })}>{t("lx.fac.edit")}</Button> : null}
                    {manage && editable(r) ? <Button size="sm" onClick={() => setSubmit(r)}>{t("lx.fac.submit")}</Button> : null}
                    {manage && !editable(r) ? <span className="text-xs text-muted-foreground">{t("lx.fac.locked")}</span> : null}
                    {can("audit.read") ? <Button size="sm" variant="ghost" onClick={() => setHist(r)}>{t("lx.fac.history")}</Button> : null}
                  </div>
                  <h4 className="mb-1 mt-4 text-xs font-semibold uppercase text-muted-foreground rtl:normal-case">{t("lx.fac.accreditations")}</h4>
                  {r.accreditations?.length ? (
                    <ul className="space-y-2">
                      {r.accreditations.map((a: any) => (
                        <li key={a.id} data-testid="accreditation-row" className="rounded-md border border-border px-3 py-2 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{a.body} · {a.standard}</span><Pill value={a.display} /></div>
                          <div className="text-xs text-muted-foreground">{t(`lx.fac.scope.${a.scope}`)} · {a.certificateNo} · {t("lx.fac.expires")} {dOnly(a.expiresAt, lang)}{a.testCodes?.length ? ` · ${a.testCodes.join(", ")}` : ""}</div>
                          {a.claimedByLab ? <div className="mt-1 text-xs text-[hsl(var(--warning))]">{t("lx.fac.claimedOnly")}</div> : null}
                        </li>
                      ))}
                    </ul>
                  ) : <p className="text-sm text-muted-foreground">{t("lx.fac.noAccr")}</p>}
                </Card>
              );
            })}
          </div>
        )}
      </QState>
      {edit ? <FacilityForm labId={edit.labId} existing={q.data?.find((x: any) => x.labId === edit.labId)} onClose={() => setEdit(null)} /> : null}
      {accr ? <AccreditationForm onClose={() => setAccr(false)} /> : null}
      <Modal open={Boolean(hist)} onClose={() => setHist(null)} title={t("lx.fac.history")}>{hist ? <History id={hist.id} /> : null}</Modal>
      <Confirm open={Boolean(submit)} onClose={() => setSubmit(null)} title={t("lx.fac.submitTitle")} body={t("lx.fac.submitBody")} confirmLabel={t("lx.fac.submit")} pending={sub.isPending} error={sub.error} onConfirm={() => sub.mutate(submit.labId ?? null)} />
    </div>
  );
}

function History({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const q = useGet<any[]>(["facility-history", id], `/facility/${id}/history`);
  return <QState q={q} empty={t("lx.fac.noHistory")}>{(rows) => <ol className="space-y-2 text-sm">{rows.map((e) => <li key={e.id} className="rounded-md border border-border px-3 py-2"><div className="flex flex-wrap items-center gap-2"><Pill value={e.fromState} /><span aria-hidden>→</span><Pill value={e.toState} /></div><div className="text-xs text-muted-foreground">{dt(e.at, i18n.language)} · {t(`lx.fac.actor.${e.actorKind}`, { defaultValue: e.actorKind })}{e.note ? ` · ${e.note}` : ""}</div></li>)}</ol>}</QState>;
}

function FacilityForm({ labId, existing, onClose }: { labId: string | null; existing?: any; onClose: () => void }) {
  const { t } = useTranslation();
  const day = (v?: string | null) => (v ? String(v).slice(0, 10) : "");
  const x = useFields({ licenceAuthority: existing?.licenceAuthority ?? "", licenceNo: existing?.licenceNo ?? "", licenceIssuedAt: "", licenceExpiresAt: day(existing?.licenceExpiresAt), directorName: existing?.directorName ?? "", directorLicenceNo: existing?.directorLicenceNo ?? "", directorLicenceExpiresAt: day(existing?.directorLicenceExpiresAt), licenceEvidenceRef: "" });
  const save = useAct(() => put("/facility", { labId, licenceAuthority: x.f.licenceAuthority, licenceNo: x.f.licenceNo, licenceIssuedAt: toIso(x.f.licenceIssuedAt), licenceExpiresAt: toIso(x.f.licenceExpiresAt), directorName: x.f.directorName, directorLicenceNo: x.f.directorLicenceNo, directorLicenceExpiresAt: toIso(x.f.directorLicenceExpiresAt), licenceEvidenceRef: x.f.licenceEvidenceRef || undefined }), { done: onClose });
  const need = ["licenceAuthority", "licenceNo", "licenceExpiresAt", "directorName", "directorLicenceNo"] as const;
  const r = t("lx.required");
  return (
    <Modal open onClose={onClose} title={t("lx.fac.formTitle")} wide>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!x.missing([...need]).length) save.mutate(); }}>
        <Field label={t("lx.fac.authority")} error={x.err("licenceAuthority", true, r)}><Input value={x.f.licenceAuthority} onChange={x.set("licenceAuthority")} /></Field>
        <Field label={t("lx.fac.licenceNo")} error={x.err("licenceNo", true, r)}><Input value={x.f.licenceNo} onChange={x.set("licenceNo")} /></Field>
        <Field label={t("lx.fac.licenceIssued")}><Input type="date" value={x.f.licenceIssuedAt} onChange={x.set("licenceIssuedAt")} /></Field>
        <Field label={t("lx.fac.licenceExpiry")} error={x.err("licenceExpiresAt", true, r)}><Input type="date" value={x.f.licenceExpiresAt} onChange={x.set("licenceExpiresAt")} /></Field>
        <Field label={t("lx.fac.director")} error={x.err("directorName", true, r)}><Input value={x.f.directorName} onChange={x.set("directorName")} /></Field>
        <Field label={t("lx.fac.directorLicence")} error={x.err("directorLicenceNo", true, r)}><Input value={x.f.directorLicenceNo} onChange={x.set("directorLicenceNo")} /></Field>
        <Field label={t("lx.fac.directorExpiry")}><Input type="date" value={x.f.directorLicenceExpiresAt} onChange={x.set("directorLicenceExpiresAt")} /></Field>
        <Field label={t("lx.fac.evidenceRef")} hint={t("lx.fac.evidenceHint")}><Input value={x.f.licenceEvidenceRef} onChange={x.set("licenceEvidenceRef")} /></Field>
        <div className="sm:col-span-2 space-y-2"><ErrorNote error={save.error} /><div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div></div>
      </form>
    </Modal>
  );
}

function AccreditationForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { me } = useAuth();
  const x = useFields({ scope: "FACILITY", labId: "", body: "", standard: "", certificateNo: "", testCodes: "", issuedAt: "", expiresAt: "", evidenceRef: "" });
  const save = useAct(() => call("/facility/accreditations", { scope: x.f.scope, labId: x.f.scope === "BRANCH" ? x.f.labId || undefined : undefined, body: x.f.body, standard: x.f.standard, certificateNo: x.f.certificateNo, testCodes: x.f.scope === "TEST_SCOPE" ? csv(x.f.testCodes) : undefined, issuedAt: toIso(x.f.issuedAt), expiresAt: toIso(x.f.expiresAt), evidenceRef: x.f.evidenceRef || undefined }), { done: onClose });
  const r = t("lx.required");
  return (
    <Modal open onClose={onClose} title={t("lx.fac.addAccr")} wide>
      <Note>{t("lx.fac.accrNote")}</Note>
      <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); const need: ("body" | "standard" | "certificateNo" | "expiresAt" | "labId" | "testCodes")[] = ["body", "standard", "certificateNo", "expiresAt"]; if (x.f.scope === "BRANCH") need.push("labId"); if (x.f.scope === "TEST_SCOPE") need.push("testCodes"); if (!x.missing(need).length) save.mutate(); }}>
        <Field label={t("lx.fac.scopeLabel")}><Select value={x.f.scope} onChange={x.set("scope")}>{["FACILITY", "BRANCH", "TEST_SCOPE"].map((s) => <option key={s} value={s}>{t(`lx.fac.scope.${s}`)}</option>)}</Select></Field>
        {x.f.scope === "BRANCH" ? <Field label={t("lx.fac.branch")} error={x.err("labId", true, r)}><Select value={x.f.labId} onChange={x.set("labId")}><option value="">-</option>{me?.labs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field> : null}
        {x.f.scope === "TEST_SCOPE" ? <Field label={t("lx.fac.testCodes")} hint={t("lx.fac.testCodesHint")} error={x.err("testCodes", true, r)}><Input value={x.f.testCodes} onChange={x.set("testCodes")} /></Field> : null}
        <Field label={t("lx.fac.accrBody")} error={x.err("body", true, r)}><Input value={x.f.body} onChange={x.set("body")} /></Field>
        <Field label={t("lx.fac.standard")} error={x.err("standard", true, r)}><Input value={x.f.standard} onChange={x.set("standard")} /></Field>
        <Field label={t("lx.fac.certificateNo")} error={x.err("certificateNo", true, r)}><Input value={x.f.certificateNo} onChange={x.set("certificateNo")} /></Field>
        <Field label={t("lx.fac.licenceIssued")}><Input type="date" value={x.f.issuedAt} onChange={x.set("issuedAt")} /></Field>
        <Field label={t("lx.fac.expires")} error={x.err("expiresAt", true, r)}><Input type="date" value={x.f.expiresAt} onChange={x.set("expiresAt")} /></Field>
        <Field label={t("lx.fac.evidenceRef")}><Input value={x.f.evidenceRef} onChange={x.set("evidenceRef")} /></Field>
        <div className="sm:col-span-2 space-y-2"><ErrorNote error={save.error} /><div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div></div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- policy rules
const KINDS = ["RESTRICTED_TEST", "HOME_COLLECTION_ALLOWED", "RETENTION", "CRITICAL_WINDOW"] as const;

function ruleValueText(t: TFunction, r: any): string {
  const v = r.value ?? {};
  if (v.retired === true) return t("lx.pol.retired");
  if (r.kind === "RESTRICTED_TEST") return v.requiresReferral ? t("lx.pol.needsReferral") : t("lx.pol.noReferral");
  if (r.kind === "HOME_COLLECTION_ALLOWED") return v.allowed ? t("lx.pol.homeYes") : t("lx.pol.homeNo");
  if (r.kind === "RETENTION") return t("lx.pol.days", { n: v.days });
  return t("lx.pol.minutes", { n: v.maxAckMinutes });
}

function PolicyTab() {
  const { t, i18n } = useTranslation();
  const { me } = useAuth();
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [add, setAdd] = useState(false);
  const [appr, setAppr] = useState<any>(null);
  const [rej, setRej] = useState<any>(null);
  const q = useGet<any[]>(["policy", kind, status], `/policy/rules?${new URLSearchParams({ ...(kind ? { kind } : {}), ...(status ? { status } : {}) })}`);
  const approve = useAct((id: string) => call(`/policy/rules/${id}/approve`), { done: () => setAppr(null), okKey: "lx.pol.approved" });
  const reject = useAct((v: { id: string; note: string }) => call(`/policy/rules/${v.id}/reject`, { note: v.note || undefined }), { done: () => setRej(null) });
  return (
    <div className="space-y-4">
      <Note testId="policy-honesty">{t("lx.pol.honesty")}</Note>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t("lx.pol.kind")}><Select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">{t("lx.all")}</option>{KINDS.map((k) => <option key={k} value={k}>{t(`lx.pol.kinds.${k}`)}</option>)}</Select></Field>
        <Field label={t("common.status")}><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("lx.all")}</option>{["PENDING_APPROVAL", "ACTIVE", "SUPERSEDED", "REJECTED"].map((s) => <option key={s} value={s}>{t(`lx.st.${s}`)}</option>)}</Select></Field>
        <Button onClick={() => setAdd(true)}>{t("lx.pol.propose")}</Button>
      </div>
      <QState q={q} empty={t("lx.pol.none")}>
        {(rows) => (
          <Table head={[t("lx.pol.kind"), t("lx.pol.subject"), t("lx.pol.value"), t("lx.pol.version"), t("common.status"), t("lx.pol.effective"), t("lx.pol.source"), ""]}>
            {rows.map((r) => (
              <tr key={r.id} data-testid="policy-row">
                <Td>{t(`lx.pol.kinds.${r.kind}`)}</Td><Td className="font-mono text-xs">{r.subjectKey}</Td><Td>{ruleValueText(t, r)}</Td><Td>v{r.version}</Td><Td><Pill value={r.status} /></Td>
                <Td className="text-xs">{dOnly(r.effectiveFrom, i18n.language)} → {r.effectiveTo ? dOnly(r.effectiveTo, i18n.language) : t("lx.pol.open")}</Td>
                <Td className="max-w-48 truncate text-xs" title={r.source ?? ""}>{r.source ?? "-"}</Td>
                <Td className="text-end">{r.status === "PENDING_APPROVAL" ? <span className="inline-flex flex-wrap justify-end gap-1.5">{r.createdBy === me?.user.id ? <span className="text-xs text-muted-foreground">{t("lx.pol.needsSecond")}</span> : <><Button size="sm" onClick={() => setAppr(r)}>{t("lx.pol.approve")}</Button><Button size="sm" variant="outline" onClick={() => setRej(r)}>{t("lx.pol.reject")}</Button></>}</span> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      {add ? <RuleForm onClose={() => setAdd(false)} /> : null}
      <Confirm open={Boolean(appr)} onClose={() => setAppr(null)} title={t("lx.pol.approveTitle")} body={appr ? <>{t("lx.pol.approveBody", { kind: t(`lx.pol.kinds.${appr.kind}`), subject: appr.subjectKey, value: ruleValueText(t, appr) })}</> : null} confirmLabel={t("lx.pol.approve")} pending={approve.isPending} error={approve.error} onConfirm={() => approve.mutate(appr.id)} />
      <Confirm open={Boolean(rej)} onClose={() => setRej(null)} title={t("lx.pol.rejectTitle")} body={t("lx.pol.rejectBody")} reason={t("lx.pol.rejectNote")} danger confirmLabel={t("lx.pol.reject")} pending={reject.isPending} error={reject.error} onConfirm={(n) => reject.mutate({ id: rej.id, note: n })} />
    </div>
  );
}

function RuleForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ kind: "RESTRICTED_TEST", subjectKey: "", flag: "true", days: "", minutes: "", effectiveFrom: "", effectiveTo: "", source: "", note: "", retire: "false" });
  const k = x.f.kind;
  const value = (): Record<string, unknown> => x.f.retire === "true" ? { retired: true } : k === "RESTRICTED_TEST" ? { requiresReferral: x.f.flag === "true" } : k === "HOME_COLLECTION_ALLOWED" ? { allowed: x.f.flag === "true" } : k === "RETENTION" ? { days: Number(x.f.days) } : { maxAckMinutes: Number(x.f.minutes) };
  const save = useAct(() => call("/policy/rules", { kind: k, subjectKey: k === "CRITICAL_WINDOW" ? "ALL" : x.f.subjectKey, value: value(), effectiveFrom: toIso(x.f.effectiveFrom), effectiveTo: x.f.effectiveTo ? toIso(x.f.effectiveTo) : undefined, source: x.f.source || undefined, note: x.f.note || undefined }), { done: onClose, okKey: "lx.pol.proposed" });
  const r = t("lx.required");
  return (
    <Modal open onClose={onClose} title={t("lx.pol.propose")} wide>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); const need: ("subjectKey" | "days" | "minutes")[] = []; if (k !== "CRITICAL_WINDOW") need.push("subjectKey"); if (x.f.retire !== "true") { if (k === "RETENTION") need.push("days"); if (k === "CRITICAL_WINDOW") need.push("minutes"); } if (x.missing(need).length) return; save.mutate(); }}>
        <Field label={t("lx.pol.kind")}><Select value={k} onChange={x.set("kind")}>{KINDS.map((s) => <option key={s} value={s}>{t(`lx.pol.kinds.${s}`)}</option>)}</Select></Field>
        {k === "RETENTION" ? <Field label={t("lx.pol.subject")}><Select value={x.f.subjectKey} onChange={x.set("subjectKey")}><option value="">-</option><option value="SPECIMEN">SPECIMEN</option><option value="REPORT">REPORT</option></Select></Field> : k !== "CRITICAL_WINDOW" ? <Field label={t("lx.pol.testCode")} error={x.err("subjectKey", true, r)}><Input value={x.f.subjectKey} onChange={x.set("subjectKey")} /></Field> : null}
        {x.f.retire !== "true" && (k === "RESTRICTED_TEST" || k === "HOME_COLLECTION_ALLOWED") ? <Field label={k === "RESTRICTED_TEST" ? t("lx.pol.needsReferral") : t("lx.pol.homeYes")}><Select value={x.f.flag} onChange={x.set("flag")}><option value="true">{t("lx.yes")}</option><option value="false">{t("lx.no")}</option></Select></Field> : null}
        {x.f.retire !== "true" && k === "RETENTION" ? <Field label={t("lx.pol.daysLabel")} error={x.err("days", true, r)}><Input type="number" min={1} max={36500} value={x.f.days} onChange={x.set("days")} /></Field> : null}
        {x.f.retire !== "true" && k === "CRITICAL_WINDOW" ? <Field label={t("lx.pol.minutesLabel")} error={x.err("minutes", true, r)}><Input type="number" min={1} max={1440} value={x.f.minutes} onChange={x.set("minutes")} /></Field> : null}
        <Field label={t("lx.pol.retireLabel")}><Select value={x.f.retire} onChange={x.set("retire")}><option value="false">{t("lx.no")}</option><option value="true">{t("lx.yes")}</option></Select></Field>
        <Field label={t("lx.pol.effectiveFrom")}><Input type="date" value={x.f.effectiveFrom} onChange={x.set("effectiveFrom")} /></Field>
        <Field label={t("lx.pol.effectiveTo")}><Input type="date" value={x.f.effectiveTo} onChange={x.set("effectiveTo")} /></Field>
        <Field label={t("lx.pol.source")} hint={t("lx.pol.sourceHint")} className="sm:col-span-2"><Input value={x.f.source} onChange={x.set("source")} /></Field>
        <Field label={t("lx.note")} className="sm:col-span-2"><Textarea rows={2} value={x.f.note} onChange={x.set("note")} /></Field>
        <div className="sm:col-span-2 space-y-2"><ErrorNote error={save.error} /><div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("lx.pol.propose")}</Button></div></div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- participation switches
const SWITCHES = [["marketplace", "marketplace"], ["verificationNetwork", "verification"], ["b2bReferral", "b2b"]] as const;

function ParticipationTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const q = useGet<any>(["participation"], "/participation");
  const [pending, setPending] = useState<{ key: string; on: boolean } | null>(null);
  const set = useAct((v: { key: string; on: boolean }) => put("/participation", { [v.key]: v.on }), { done: () => setPending(null) });
  return (
    <div className="space-y-4">
      <QState q={q}>
        {(p) => (
          <>
            <Note testId="participation-honesty">{p.facility?.state === "VERIFIED" ? t("lx.par.facilityOk") : t("lx.par.facilityNeeded", { state: t(`lx.st.${p.facility?.state ?? "NONE"}`, { defaultValue: p.facility?.state ?? "NONE" }) })}</Note>
            {p.marketplaceBlockedByFacility ? <Note tone="warn">{t("lx.par.blockedByFacility")}</Note> : null}
            {p.legacyDefault ? <Note>{t("lx.par.legacy")}</Note> : null}
            <div className="grid gap-4 lg:grid-cols-3">
              {SWITCHES.map(([key, id]) => {
                const on = Boolean(p.switches?.[key]);
                const lacking = !on && (p.facility?.state !== "VERIFIED" || (key === "marketplace" && p.integrationMode !== "INTEGRATED"));
                return (
                  <Card key={key} data-testid={`switch-${id}`}>
                    <div className="mb-1 flex items-center justify-between gap-2"><CardTitle className="mb-0">{t(`lx.par.${id}.title`)}</CardTitle><Badge tone={on ? "ok" : "muted"}>{on ? t("lx.par.on") : t("lx.par.off")}</Badge></div>
                    <p className="mb-3 text-sm text-muted-foreground">{t(`lx.par.${id}.desc`)}</p>
                    {lacking ? <p className="mb-2 text-xs text-muted-foreground">{key === "marketplace" && p.integrationMode !== "INTEGRATED" ? t("lx.par.needsConnected") : t("lx.par.needsVerified")}</p> : null}
                    {can("settings.manage") ? <Button size="sm" variant={on ? "outline" : "default"} disabled={lacking} aria-label={`${t(`lx.par.${id}.title`)}: ${on ? t("lx.par.turnOff") : t("lx.par.turnOn")}`} onClick={() => setPending({ key, on: !on })}>{on ? t("lx.par.turnOff") : t("lx.par.turnOn")}</Button> : null}
                  </Card>
                );
              })}
            </div>
            {p.inFlightMarketplaceOrders > 0 ? <Note>{t("lx.par.inFlight", { n: p.inFlightMarketplaceOrders })}</Note> : null}
            <Confirm
              open={Boolean(pending)} onClose={() => setPending(null)} danger={pending ? !pending.on : false}
              title={pending ? t(pending.on ? "lx.par.onTitle" : "lx.par.offTitle", { name: t(`lx.par.${SWITCHES.find((s) => s[0] === pending.key)?.[1]}.title`) }) : ""}
              body={pending ? <div className="space-y-2"><p>{pending.on ? t("lx.par.onBody") : t("lx.par.offBody")}</p>{!pending.on ? <ul className="list-disc ps-5 text-muted-foreground"><li>{t("lx.par.safe1")}</li><li>{t("lx.par.safe2")}</li><li>{t("lx.par.safe3")}</li></ul> : null}</div> : null}
              confirmLabel={pending?.on ? t("lx.par.turnOn") : t("lx.par.turnOff")} pending={set.isPending} error={set.error} onConfirm={() => pending && set.mutate(pending)}
            />
          </>
        )}
      </QState>
    </div>
  );
}
