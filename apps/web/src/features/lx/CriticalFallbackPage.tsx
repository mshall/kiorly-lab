import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { dt } from "@/lib/format";
import { Badge, Button, Field, Input, Modal, Select, Table, Tabs, Td, Textarea } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Confirm, Note, Pill, QState, call, put, useAct, useFields, useGet } from "./lx";

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const CHANNELS = ["SMS", "WHATSAPP", "PUSH", "VOICE"];

/** L-P0-5 (ADR-083): on-call contacts, outage fallback, manual escalation and delivery issues. The existing escalation chain is never switched off here; contacts and a written procedure sit on top of it. */
export function CriticalFallbackPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const cur = useGet<any>(["outage-current"], "/critical/outages/current", can("critical.read"));
  const tabs = [{ id: "outage", label: t("lx.cf.outages") }, { id: "oncall", label: t("lx.cf.onCall") }, { id: "manual", label: t("lx.cf.manual") }, { id: "issues", label: t("lx.cf.issues") }];
  const [tab, setTab] = useState("outage");
  const outage = cur.data?.outage ?? null;
  return (
    <>
      <PageHeader title={t("lx.cf.title")} sub={t("lx.cf.sub")} actions={<Link to="/critical" className="text-sm font-medium text-primary underline-offset-2 hover:underline">{t("lx.cf.backToAlerts")}</Link>} />
      {outage ? <div role="alert" data-testid="outage-banner" className="mb-4 rounded-xl border-2 border-[hsl(var(--danger-text))] bg-[hsl(var(--danger-text)/0.08)] px-4 py-3 text-[hsl(var(--danger-text))]"><p className="font-bold">{t("lx.cf.outageActive", { kind: t(`lx.cf.kinds.${outage.kind}`) })}</p><p className="text-sm">{t("lx.cf.procedure")}: {outage.procedure}</p></div> : null}
      <div className="mb-4"><Note>{t("lx.cf.honesty")}</Note></div>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === "outage" ? <Outages /> : tab === "oncall" ? <OnCall /> : tab === "manual" ? <Manual /> : <Issues />}
    </>
  );
}

function OnCall() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const q = useGet<any[]>(["oncall"], "/critical/on-call");
  const [add, setAdd] = useState(false);
  const toggle = useAct((v: { id: string; active: boolean }) => put(`/critical/on-call/${v.id}/active`, { active: v.active }));
  return (
    <div className="space-y-3">
      {can("critical.configure") ? <Button onClick={() => setAdd(true)}>{t("lx.cf.addContact")}</Button> : null}
      <ErrorNote error={toggle.error} />
      <QState q={q} empty={t("lx.cf.noContacts")}>
        {(rows) => (
          <Table head={[t("lx.cf.name"), t("lx.cf.roleLabel"), t("lx.cf.phone"), t("lx.cf.channels"), t("lx.cf.level"), t("lx.cf.schedule"), t("common.status"), ""]}>
            {rows.map((c) => (
              <tr key={c.id} data-testid="oncall-row">
                <Td className="font-medium">{c.name}</Td><Td>{c.roleLabel}</Td><Td dir="ltr" className="text-start">{c.phone ?? "-"}</Td><Td>{c.channels?.map((x: string) => t(`lx.cf.ch.${x}`)).join(", ")}</Td><Td>{t(`lx.cf.lvl.${c.level}`)}</Td>
                <Td className="text-xs">{c.daysOfWeek?.length ? c.daysOfWeek.map((d: number) => t(`lx.cf.day.${d}`)).join(" ") : t("lx.cf.always")}{c.startHour != null ? ` · ${c.startHour}:00-${c.endHour ?? 24}:00` : ""}</Td>
                <Td><Badge tone={c.active ? "ok" : "muted"}>{c.active ? t("lx.par.on") : t("lx.par.off")}</Badge>{c.onCallNow ? <Badge tone="info" className="ms-1">{t("lx.cf.onCallNow")}</Badge> : null}</Td>
                <Td className="text-end">{can("critical.configure") ? <Button size="sm" variant="outline" onClick={() => toggle.mutate({ id: c.id, active: !c.active })}>{c.active ? t("lx.net.deactivate") : t("lx.net.activate")}</Button> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      {add ? <ContactForm onClose={() => setAdd(false)} /> : null}
    </div>
  );
}

function ContactForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ name: "", roleLabel: "", phone: "", level: "0", startHour: "", endHour: "" });
  const [ch, setCh] = useState<string[]>(["SMS"]);
  const [days, setDays] = useState<number[]>([]);
  const save = useAct(() => call("/critical/on-call", { name: x.f.name, roleLabel: x.f.roleLabel, phone: x.f.phone || undefined, channels: ch, level: Number(x.f.level), daysOfWeek: days.length ? days : undefined, startHour: x.f.startHour === "" ? undefined : Number(x.f.startHour), endHour: x.f.endHour === "" ? undefined : Number(x.f.endHour) }), { done: onClose });
  const r = t("lx.required");
  return (
    <Modal open onClose={onClose} title={t("lx.cf.addContact")} wide>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["name", "roleLabel", "phone"]).length && ch.length) save.mutate(); }}>
        <Field label={t("lx.cf.name")} error={x.err("name", true, r)}><Input value={x.f.name} onChange={x.set("name")} /></Field>
        <Field label={t("lx.cf.roleLabel")} error={x.err("roleLabel", true, r)}><Input value={x.f.roleLabel} onChange={x.set("roleLabel")} /></Field>
        <Field label={t("lx.cf.phone")} hint={t("lx.cf.phoneHint")} error={x.err("phone", true, r)}><Input dir="ltr" value={x.f.phone} onChange={x.set("phone")} /></Field>
        <Field label={t("lx.cf.level")}><Select value={x.f.level} onChange={x.set("level")}>{["0", "1", "2"].map((l) => <option key={l} value={l}>{t(`lx.cf.lvl.${l}`)}</option>)}</Select></Field>
        <fieldset className="sm:col-span-2"><legend className="mb-1 text-xs font-medium text-muted-foreground">{t("lx.cf.channels")}</legend><div className="flex flex-wrap gap-3 text-sm">{CHANNELS.map((c) => <label key={c} className="flex items-center gap-1.5"><input type="checkbox" checked={ch.includes(c)} onChange={(e) => setCh((v) => e.target.checked ? [...v, c] : v.filter((i) => i !== c))} />{t(`lx.cf.ch.${c}`)}</label>)}</div>{!ch.length ? <p role="alert" className="mt-1 text-xs text-[hsl(var(--danger-text))]">{t("lx.cf.channelRequired")}</p> : null}</fieldset>
        <fieldset className="sm:col-span-2"><legend className="mb-1 text-xs font-medium text-muted-foreground">{t("lx.cf.days")}</legend><div className="flex flex-wrap gap-3 text-sm">{DAYS.map((d) => <label key={d} className="flex items-center gap-1.5"><input type="checkbox" checked={days.includes(d)} onChange={(e) => setDays((v) => e.target.checked ? [...v, d] : v.filter((i) => i !== d))} />{t(`lx.cf.day.${d}`)}</label>)}</div><p className="mt-1 text-xs text-muted-foreground">{t("lx.cf.daysHint")}</p></fieldset>
        <Field label={t("lx.cf.startHour")}><Input type="number" min={0} max={23} value={x.f.startHour} onChange={x.set("startHour")} /></Field>
        <Field label={t("lx.cf.endHour")}><Input type="number" min={1} max={24} value={x.f.endHour} onChange={x.set("endHour")} /></Field>
        <div className="sm:col-span-2 space-y-2"><ErrorNote error={save.error} /><div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div></div>
      </form>
    </Modal>
  );
}

function Outages() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const q = useGet<any[]>(["outages"], "/critical/outages");
  const [decl, setDecl] = useState(false);
  const [close, setClose] = useState<any>(null);
  return (
    <div className="space-y-3">
      {can("critical.ack") ? <Button variant="destructive" onClick={() => setDecl(true)}>{t("lx.cf.declare")}</Button> : null}
      <QState q={q} empty={t("lx.cf.noOutages")}>
        {(rows) => (
          <Table head={[t("lx.cf.kind"), t("lx.cf.started"), t("lx.cf.ended"), t("lx.cf.procedure"), t("lx.cf.summary"), ""]}>
            {rows.map((o) => <tr key={o.id} data-testid="outage-row"><Td>{t(`lx.cf.kinds.${o.kind}`)}</Td><Td>{dt(o.startedAt, i18n.language)}</Td><Td>{o.endedAt ? dt(o.endedAt, i18n.language) : <Badge tone="crit">{t("lx.cf.ongoing")}</Badge>}</Td><Td className="max-w-64">{o.procedure}</Td><Td className="max-w-64">{o.summary ?? "-"}</Td><Td className="text-end">{!o.endedAt && can("critical.ack") ? <Button size="sm" onClick={() => setClose(o)}>{t("lx.cf.closeOutage")}</Button> : null}</Td></tr>)}
          </Table>
        )}
      </QState>
      {decl ? <DeclareForm onClose={() => setDecl(false)} /> : null}
      {close ? <CloseForm o={close} onClose={() => setClose(null)} /> : null}
    </div>
  );
}

function DeclareForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ kind: "MESSAGING_PROVIDER", procedure: "" });
  const save = useAct(() => call("/critical/outages", { kind: x.f.kind, procedure: x.f.procedure }), { done: onClose, okKey: "lx.cf.declared" });
  return (
    <Modal open onClose={onClose} title={t("lx.cf.declare")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["procedure"]).length) save.mutate(); }}>
        <Note tone="warn">{t("lx.cf.declareNote")}</Note>
        <Field label={t("lx.cf.kind")}><Select value={x.f.kind} onChange={x.set("kind")}>{["MESSAGING_PROVIDER", "INTERNET", "SYSTEM", "OTHER"].map((k) => <option key={k} value={k}>{t(`lx.cf.kinds.${k}`)}</option>)}</Select></Field>
        <Field label={t("lx.cf.procedure")} hint={t("lx.cf.procedureHint")} error={x.err("procedure", true, t("lx.required"))}><Textarea rows={3} value={x.f.procedure} onChange={x.set("procedure")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button variant="destructive" type="submit" disabled={save.isPending}>{t("lx.cf.declare")}</Button></div>
      </form>
    </Modal>
  );
}

function CloseForm({ o, onClose }: { o: any; onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ summary: "" });
  const save = useAct(() => call(`/critical/outages/${o.id}/close`, { summary: x.f.summary }), { done: onClose });
  return (
    <Modal open onClose={onClose} title={t("lx.cf.closeOutage")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["summary"]).length) save.mutate(); }}>
        <Field label={t("lx.cf.summary")} error={x.err("summary", true, t("lx.required"))}><Textarea rows={3} value={x.f.summary} onChange={x.set("summary")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("lx.cf.closeOutage")}</Button></div>
      </form>
    </Modal>
  );
}

function Manual() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const q = useGet<any[]>(["crit-open"], "/critical-alerts");
  const contacts = useGet<any[]>(["oncall"], "/critical/on-call");
  const [rec, setRec] = useState<any>(null);
  const [now, setNow] = useState<any>(null);
  const esc = useAct((id: string) => call(`/critical-alerts/${id}/escalate-now`), { done: () => setNow(null), okKey: "lx.cf.escalated" });
  return (
    <div className="space-y-3">
      <Note>{t("lx.cf.manualNote")}</Note>
      <QState q={q} empty={t("lx.cf.noAlerts")}>
        {(rows) => (
          <Table head={[t("order.analyte"), t("common.status"), t("crit.deadline"), t("crit.level"), ""]}>
            {rows.map((a) => (
              <tr key={a.id} data-testid="manual-alert-row">
                <Td className="font-medium">{a.result?.analyte?.nameEn}</Td><Td><Pill value={a.status} /></Td><Td>{dt(a.ackDeadlineAt, i18n.language)}</Td><Td>{a.escalationLevel}</Td>
                <Td className="text-end"><span className="inline-flex flex-wrap justify-end gap-1.5">
                  {can("critical.ack") ? <Button size="sm" onClick={() => setRec(a)}>{t("lx.cf.recordManual")}</Button> : null}
                  {can("critical.configure") ? <Button size="sm" variant="outline" onClick={() => setNow(a)}>{t("lx.cf.escalateNow")}</Button> : null}
                </span></Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      {rec ? <ManualForm alert={rec} contacts={contacts.data ?? []} onClose={() => setRec(null)} /> : null}
      <Confirm open={Boolean(now)} onClose={() => setNow(null)} danger title={t("lx.cf.escalateNowTitle")} body={t("lx.cf.escalateNowBody")} confirmLabel={t("lx.cf.escalateNow")} pending={esc.isPending} error={esc.error} onConfirm={() => now && esc.mutate(now.id)} />
    </div>
  );
}

function ManualForm({ alert, contacts, onClose }: { alert: any; contacts: any[]; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const hist = useGet<any[]>(["manual-hist", alert.id], `/critical-alerts/${alert.id}/manual-escalation`);
  const x = useFields({ method: "PHONE_CALL", outcome: "REACHED", contactId: "", note: "" });
  const save = useAct(() => call(`/critical-alerts/${alert.id}/manual-escalation`, { method: x.f.method, outcome: x.f.outcome, contactId: x.f.contactId || undefined, note: x.f.note || undefined }), { done: onClose, okKey: "lx.cf.recorded" });
  return (
    <Modal open onClose={onClose} title={t("lx.cf.recordManual")} wide>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label={t("lx.cf.method")}><Select value={x.f.method} onChange={x.set("method")}>{["PHONE_CALL", "IN_PERSON", "SMS_MANUAL", "OTHER"].map((m) => <option key={m} value={m}>{t(`lx.cf.methods.${m}`)}</option>)}</Select></Field>
        <Field label={t("lx.cf.outcome")}><Select value={x.f.outcome} onChange={x.set("outcome")}>{["REACHED", "NOT_REACHED", "LEFT_MESSAGE"].map((m) => <option key={m} value={m}>{t(`lx.st.${m}`)}</option>)}</Select></Field>
        <Field label={t("lx.cf.contact")}><Select value={x.f.contactId} onChange={x.set("contactId")}><option value="">-</option>{contacts.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.roleLabel}</option>)}</Select></Field>
        <Field label={t("lx.note")}><Input value={x.f.note} onChange={x.set("note")} /></Field>
        <div className="sm:col-span-2 space-y-2"><ErrorNote error={save.error} /><div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div></div>
      </form>
      <h4 className="mb-1 mt-4 text-xs font-semibold uppercase text-muted-foreground rtl:normal-case">{t("lx.cf.history")}</h4>
      <QState q={hist} empty={t("lx.cf.noHistory")}>{(rows) => <ul className="space-y-1 text-sm">{rows.map((h) => <li key={h.id}>{dt(h.at, i18n.language)} · {t(`lx.cf.methods.${h.method}`)} · <Pill value={h.outcome} />{h.note ? ` · ${h.note}` : ""}</li>)}</ul>}</QState>
    </Modal>
  );
}

function Issues() {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState("OPEN");
  const q = useGet<any[]>(["crit-issues", status], `/critical/delivery-issues${status ? `?status=${status}` : ""}`);
  return (
    <div className="space-y-3">
      <Field label={t("common.status")} className="max-w-xs"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="OPEN">{t("lx.st.OPEN")}</option><option value="">{t("lx.all")}</option></Select></Field>
      <QState q={q} empty={t("lx.cf.noIssues")}>
        {(rows) => <Table head={[t("lx.cf.when"), t("common.status"), t("lx.cf.detail")]}>{rows.map((i) => <tr key={i.id} data-testid="issue-row"><Td>{dt(i.createdAt ?? i.at, i18n.language)}</Td><Td><Pill value={i.status} /></Td><Td className="max-w-md">{i.channel} · <span dir="ltr">{i.recipientMasked}</span></Td></tr>)}</Table>}
      </QState>
    </div>
  );
}
