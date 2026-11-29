import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { dOnly, dt } from "@/lib/format";
import { Badge, Button, Card, Field, Input, Modal, Select, Table, Tabs, Td, Textarea } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Confirm, Note, Pill, QState, StaffSelect, call, csv, toIso, useAct, useFields, useGet } from "./lx";

/** ADR-090 quality additions: internal audits whose findings raise NCRs, management review with frozen inputs, competency records, accreditation evidence. The evidence coverage is the lab's own and is never presented as accreditation. */
export function QualityExtrasPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState("audits");
  return (
    <>
      <PageHeader title={t("lx.qx.title")} sub={t("lx.qx.sub")} />
      <Tabs tabs={[{ id: "audits", label: t("lx.qx.audits") }, { id: "review", label: t("lx.qx.review") }, { id: "competency", label: t("lx.qx.competency") }, { id: "evidence", label: t("lx.qx.evidence") }]} value={tab} onChange={setTab} />
      {tab === "audits" ? <Audits /> : tab === "review" ? <Review /> : tab === "competency" ? <Competency /> : <Evidence />}
    </>
  );
}

function Audits() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const q = useGet<any[]>(["audits"], "/quality/audits");
  const [plan, setPlan] = useState(false);
  const [find, setFind] = useState<any>(null);
  const [done, setDone] = useState<any>(null);
  const start = useAct((id: string) => call(`/quality/audits/${id}/start`), { okKey: "lx.qx.started" });
  const complete = useAct((v: { id: string; summary: string }) => call(`/quality/audits/${v.id}/complete`, { summary: v.summary }), { done: () => setDone(null), okKey: "lx.qx.completed" });
  return (
    <div className="space-y-3">
      {can("quality.manage") ? <Button onClick={() => setPlan(true)}>{t("lx.qx.planAudit")}</Button> : null}
      <ErrorNote error={start.error} />
      <QState q={q} empty={t("lx.qx.noAudits")}>
        {(rows) => (
          <ul className="space-y-3">
            {rows.map((a) => (
              <li key={a.id}><Card data-testid="audit-card">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">{a.title}</h3><Pill value={a.status} /></div>
                <p className="text-xs text-muted-foreground">{a.scope} · {t("lx.qx.planned")} {dOnly(a.plannedAt, i18n.language)}{a.completedAt ? ` · ${t("lx.qx.completedAt")} ${dOnly(a.completedAt, i18n.language)}` : ""}</p>
                {a.summary ? <p className="mt-1 text-sm">{a.summary}</p> : null}
                {a.findings?.length ? <ul className="mt-2 space-y-1 text-sm">{a.findings.map((f: any) => <li key={f.id} className="flex flex-wrap items-center gap-2"><Pill value={f.severity} /><span className="font-mono text-xs">{f.clause}</span><span>{f.description}</span>{f.ncrId ? <Badge tone="info">{t("lx.qx.ncrRaised")}</Badge> : null}</li>)}</ul> : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  {a.status === "PLANNED" && can("quality.log") ? <Button size="sm" onClick={() => start.mutate(a.id)}>{t("lx.qx.start")}</Button> : null}
                  {a.status === "IN_PROGRESS" && can("quality.log") ? <><Button size="sm" variant="outline" onClick={() => setFind(a)}>{t("lx.qx.addFinding")}</Button><Button size="sm" onClick={() => setDone(a)}>{t("lx.qx.complete")}</Button></> : null}
                </div>
              </Card></li>
            ))}
          </ul>
        )}
      </QState>
      {plan ? <PlanForm onClose={() => setPlan(false)} /> : null}
      {find ? <FindingForm a={find} onClose={() => setFind(null)} /> : null}
      <Confirm open={Boolean(done)} onClose={() => setDone(null)} title={t("lx.qx.complete")} body={t("lx.qx.completeBody")} reason={t("lx.qx.summary")} confirmLabel={t("lx.qx.complete")} pending={complete.isPending} error={complete.error} onConfirm={(s) => done && complete.mutate({ id: done.id, summary: s })} />
    </div>
  );
}

function PlanForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ title: "", scope: "", plannedAt: "", auditorId: "" });
  const save = useAct(() => call("/quality/audits", { title: x.f.title, scope: x.f.scope, plannedAt: toIso(x.f.plannedAt), auditorId: x.f.auditorId }), { done: onClose });
  const r = t("lx.required");
  return (
    <Modal open onClose={onClose} title={t("lx.qx.planAudit")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["title", "scope", "plannedAt", "auditorId"]).length) save.mutate(); }}>
        <Field label={t("lx.qx.auditTitle")} error={x.err("title", true, r)}><Input value={x.f.title} onChange={x.set("title")} /></Field>
        <Field label={t("lx.qx.scope")} error={x.err("scope", true, r)}><Input value={x.f.scope} onChange={x.set("scope")} /></Field>
        <Field label={t("lx.qx.planned")} error={x.err("plannedAt", true, r)}><Input type="date" value={x.f.plannedAt} onChange={x.set("plannedAt")} /></Field>
        <StaffSelect label={t("lx.qx.auditor")} value={x.f.auditorId} onChange={(v) => x.set("auditorId")({ target: { value: v } })} error={x.err("auditorId", true, r)} />
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div>
      </form>
    </Modal>
  );
}

function FindingForm({ a, onClose }: { a: any; onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ clause: "", severity: "MINOR", description: "" });
  const save = useAct(() => call(`/quality/audits/${a.id}/findings`, { clause: x.f.clause, severity: x.f.severity, description: x.f.description }), { done: onClose, okKey: "lx.qx.findingAdded" });
  const r = t("lx.required");
  return (
    <Modal open onClose={onClose} title={`${t("lx.qx.addFinding")} · ${a.title}`}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["clause", "description"]).length) save.mutate(); }}>
        <Note>{t("lx.qx.findingNote")}</Note>
        <Field label={t("lx.qx.clause")} error={x.err("clause", true, r)}><Input dir="ltr" value={x.f.clause} onChange={x.set("clause")} /></Field>
        <Field label={t("lx.qx.severity")}><Select value={x.f.severity} onChange={x.set("severity")}>{["MAJOR", "MINOR", "OBSERVATION"].map((s) => <option key={s} value={s}>{t(`lx.st.${s}`)}</option>)}</Select></Field>
        <Field label={t("lx.qx.description")} error={x.err("description", true, r)}><Textarea rows={3} value={x.f.description} onChange={x.set("description")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div>
      </form>
    </Modal>
  );
}

function Review() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const inputs = useGet<any>(["mr-inputs"], "/quality/management-reviews/inputs");
  const list = useGet<any[]>(["mr-list"], "/quality/management-reviews");
  const [add, setAdd] = useState(false);
  return (
    <div className="space-y-4">
      <Note>{t("lx.qx.reviewNote")}</Note>
      <QState q={inputs}>
        {(i) => (
          <Card data-testid="review-inputs"><h3 className="mb-2 text-sm font-semibold">{t("lx.qx.inputs")}</h3>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm sm:grid-cols-3">{[["openNonConformities", i.openNonConformities], ["openMajorNonConformities", i.openMajorNonConformities], ["overdueCapa", i.overdueCapa], ["auditsCompleted12m", i.auditsCompleted12m], ["auditFindings12m", i.auditFindings12m]].map(([k, v]) => <div key={k as string} className="contents"><dt className="text-muted-foreground">{t(`lx.qx.in.${k}`)}</dt><dd className="font-medium tabular-nums">{v as number}</dd></div>)}</dl>
            <p className="mt-2 text-xs text-muted-foreground">{t("lx.qx.indicatorsCount", { n: i.indicators?.length ?? 0 })} · {dt(i.generatedAt, i18n.language)}</p>
          </Card>
        )}
      </QState>
      {can("quality.manage") ? <Button onClick={() => setAdd(true)}>{t("lx.qx.hold")}</Button> : null}
      <QState q={list} empty={t("lx.qx.noReviews")}>
        {(rows) => <ul className="space-y-3">{rows.map((r) => <li key={r.id}><Card data-testid="review-row"><p className="text-sm font-semibold">{dOnly(r.heldAt, i18n.language)}</p><p className="text-xs text-muted-foreground">{t("lx.qx.attendees")}: {r.attendees?.join(", ")}</p><p className="mt-1 whitespace-pre-wrap text-sm">{r.decisions}</p>{r.actionNcrIds?.length ? <p className="mt-1 text-xs text-muted-foreground">{t("lx.qx.actionsRaised", { n: r.actionNcrIds.length })}</p> : null}</Card></li>)}</ul>}
      </QState>
      {add ? <ReviewForm onClose={() => setAdd(false)} /> : null}
    </div>
  );
}

function ReviewForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ heldAt: new Date().toISOString().slice(0, 10), attendees: "", decisions: "", actionTitle: "", actionDescription: "" });
  const save = useAct(() => call("/quality/management-reviews", { heldAt: toIso(x.f.heldAt), attendees: x.f.attendees.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean), decisions: x.f.decisions, actions: x.f.actionTitle.trim() ? [{ title: x.f.actionTitle, description: x.f.actionDescription || x.f.actionTitle }] : undefined }), { done: onClose, okKey: "lx.qx.reviewHeld" });
  const r = t("lx.required");
  return (
    <Modal open onClose={onClose} title={t("lx.qx.hold")} wide>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["heldAt", "attendees", "decisions"]).length) save.mutate(); }}>
        <Note>{t("lx.qx.frozen")}</Note>
        <Field label={t("lx.qx.heldAt")} error={x.err("heldAt", true, r)}><Input type="date" value={x.f.heldAt} onChange={x.set("heldAt")} /></Field>
        <Field label={t("lx.qx.attendees")} hint={t("lx.qx.attendeesHint")} error={x.err("attendees", true, r)}><Textarea rows={2} value={x.f.attendees} onChange={x.set("attendees")} /></Field>
        <Field label={t("lx.qx.decisions")} error={x.err("decisions", true, r)}><Textarea rows={3} value={x.f.decisions} onChange={x.set("decisions")} /></Field>
        <Field label={t("lx.qx.actionTitle")} hint={t("lx.qx.actionHint")}><Input value={x.f.actionTitle} onChange={x.set("actionTitle")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div>
      </form>
    </Modal>
  );
}

function Competency() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const q = useGet<any>(["competency"], "/quality/competency");
  const [add, setAdd] = useState(false);
  return (
    <div className="space-y-3">
      {can("quality.manage") ? <Button onClick={() => setAdd(true)}>{t("lx.qx.assess")}</Button> : null}
      <QState q={q} isEmpty={(d) => !d.staff?.length || !d.competencies?.length} empty={t("lx.qx.noCompetency")}>
        {(m) => (
          <Table head={[t("lx.qx.staff"), ...m.competencies]}>
            {m.staff.map((s: any) => <tr key={s.id} data-testid="competency-row"><Td className="font-medium">{s.displayName ?? s.name ?? s.id}</Td>{m.competencies.map((c: string) => <Td key={c}><Pill value={s.states?.[c] ?? "NOT_ASSESSED"} /></Td>)}</tr>)}
          </Table>
        )}
      </QState>
      {add ? <AssessForm onClose={() => setAdd(false)} /> : null}
    </div>
  );
}

function AssessForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ staffId: "", competency: "", result: "COMPETENT", validUntil: "", note: "" });
  const save = useAct(() => call("/quality/competency", { staffId: x.f.staffId, competency: x.f.competency, result: x.f.result, validUntil: toIso(x.f.validUntil), note: x.f.note || undefined }), { done: onClose });
  const r = t("lx.required");
  return (
    <Modal open onClose={onClose} title={t("lx.qx.assess")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["staffId", "competency"]).length) save.mutate(); }}>
        <StaffSelect label={t("lx.qx.staff")} value={x.f.staffId} onChange={(v) => x.set("staffId")({ target: { value: v } })} error={x.err("staffId", true, r)} />
        <Field label={t("lx.qx.competencyName")} error={x.err("competency", true, r)}><Input value={x.f.competency} onChange={x.set("competency")} /></Field>
        <Field label={t("lx.qx.result")}><Select value={x.f.result} onChange={x.set("result")}>{["COMPETENT", "NOT_YET_COMPETENT"].map((s) => <option key={s} value={s}>{t(`lx.st.${s}`)}</option>)}</Select></Field>
        <Field label={t("lx.qx.validUntil")}><Input type="date" value={x.f.validUntil} onChange={x.set("validUntil")} /></Field>
        <Field label={t("lx.note")}><Input value={x.f.note} onChange={x.set("note")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div>
      </form>
    </Modal>
  );
}

function Evidence() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const [req, setReq] = useState("");
  const [applied, setApplied] = useState("");
  const q = useGet<any>(["coverage", applied], `/quality/accreditation/coverage${applied ? `?required=${encodeURIComponent(applied)}` : ""}`);
  const [add, setAdd] = useState(false);
  return (
    <div className="space-y-3">
      <Note testId="evidence-honesty">{t("lx.qx.evidenceNote")}</Note>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setApplied(csv(req).join(",")); }}>
        <Field label={t("lx.qx.requiredClauses")} hint={t("lx.qx.requiredHint")}><Input dir="ltr" className="w-72" value={req} onChange={(e) => setReq(e.target.value)} /></Field>
        <Button type="submit" variant="outline">{t("lx.cr.apply")}</Button>
        {can("quality.manage") ? <Button type="button" onClick={() => setAdd(true)}>{t("lx.qx.addEvidence")}</Button> : null}
      </form>
      <QState q={q} isEmpty={(d) => !d.rows?.length} empty={t("lx.qx.noEvidence")}>
        {(c) => (
          <>
            <p className="text-sm font-medium" data-testid="coverage-count">{t("lx.qx.coverage", { n: c.covered, total: c.total })}</p>
            <Table head={[t("lx.qx.clause"), t("common.status"), t("lx.qx.evidence")]}>
              {c.rows.map((r: any) => <tr key={r.clause} data-testid="coverage-row"><Td className="font-mono text-xs">{r.clause}</Td><Td><Pill value={r.status} /></Td><Td className="text-xs">{r.evidence?.length ? r.evidence.map((e: any) => <div key={e.id}>{e.title} · <span dir="ltr">{e.evidenceRef}</span>{e.validUntil ? ` · ${dOnly(e.validUntil, i18n.language)}` : ""}</div>) : t("lx.qx.noneForClause")}</Td></tr>)}
            </Table>
          </>
        )}
      </QState>
      {add ? <EvidenceForm onClose={() => setAdd(false)} /> : null}
    </div>
  );
}

function EvidenceForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ clause: "", title: "", evidenceRef: "", validUntil: "" });
  const save = useAct(() => call("/quality/accreditation/evidence", { clause: x.f.clause.trim(), title: x.f.title, evidenceRef: x.f.evidenceRef, validUntil: toIso(x.f.validUntil) }), { done: onClose });
  const r = t("lx.required");
  return (
    <Modal open onClose={onClose} title={t("lx.qx.addEvidence")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["clause", "title", "evidenceRef"]).length) save.mutate(); }}>
        <Field label={t("lx.qx.clause")} hint={t("lx.qx.clauseHint")} error={x.err("clause", true, r)}><Input dir="ltr" value={x.f.clause} onChange={x.set("clause")} /></Field>
        <Field label={t("lx.qx.evidenceTitle")} error={x.err("title", true, r)}><Input value={x.f.title} onChange={x.set("title")} /></Field>
        <Field label={t("lx.fac.evidenceRef")} error={x.err("evidenceRef", true, r)}><Input value={x.f.evidenceRef} onChange={x.set("evidenceRef")} /></Field>
        <Field label={t("lx.qx.validUntil")}><Input type="date" value={x.f.validUntil} onChange={x.set("validUntil")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div>
      </form>
    </Modal>
  );
}
