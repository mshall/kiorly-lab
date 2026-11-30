import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { dt } from "@/lib/format";
import { Badge, Button, Card, Field, Input, Select, Textarea } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Note, Pill, QState, call, put, useAct, useFields, useGet } from "./lx";

/** ADR-090: conversation inbox. MOCK ONLY: no WhatsApp Business account is connected (NH-LB-061); messages come only from the simulator. Free-form replies are limited to 24 hours after the contact's last message; report links never travel through this inbox. */
export function InboxPage() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const [status, setStatus] = useState("");
  const q = useGet<any[]>(["inbox", status], `/inbox/conversations${status ? `?status=${status}` : ""}`);
  const [sel, setSel] = useState<string | null>(null);
  const [sim, setSim] = useState(false);
  return (
    <>
      <PageHeader title={t("lx.ib.title")} sub={t("lx.ib.sub")} actions={<Badge tone="warn" data-testid="mock-badge">{t("lx.ib.mockBadge")}</Badge>} />
      <div className="mb-4"><Note tone="warn" testId="inbox-mock">{t("lx.ib.mock")}</Note></div>
      <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t("common.status")}><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("lx.ib.notClosed")}</option>{["OPEN", "SNOOZED", "CLOSED"].map((s) => <option key={s} value={s}>{t(`lx.st.${s}`)}</option>)}</Select></Field>
            {can("settings.manage") ? <Button variant="outline" size="sm" onClick={() => setSim((v) => !v)}>{t("lx.ib.simulate")}</Button> : null}
          </div>
          {sim ? <Simulator onDone={(id) => { setSim(false); setSel(id); }} /> : null}
          <QState q={q} empty={t("lx.ib.none")}>
            {(rows) => <ul className="space-y-2">{rows.map((c) => <li key={c.id}><button type="button" data-testid="conv-item" onClick={() => setSel(c.id)} className={`w-full rounded-lg border px-3 py-2 text-start text-sm ${sel === c.id ? "border-primary bg-accent" : "border-border bg-card hover:bg-muted"}`}><span className="flex items-center justify-between gap-2"><span className="font-medium">{c.contactName ?? c.contactRef}</span>{c.unread ? <Badge tone="info">{c.unread}</Badge> : null}</span><span className="block text-xs text-muted-foreground" dir="ltr">{c.contactRef}</span><span className="block text-xs text-muted-foreground">{dt(c.lastMessageAt, i18n.language)}</span></button></li>)}</ul>}
          </QState>
        </div>
        <div>{sel ? <Thread key={sel} id={sel} /> : <Card><p className="text-sm text-muted-foreground">{t("lx.ib.pick")}</p></Card>}</div>
      </div>
    </>
  );
}

function Simulator({ onDone }: { onDone: (id: string) => void }) {
  const { t } = useTranslation();
  const x = useFields({ from: "", text: "", name: "" });
  const save = useAct(() => call("/inbox/simulate-inbound", { from: x.f.from.trim(), text: x.f.text, name: x.f.name || undefined }), { done: (r) => onDone(r.conversationId) });
  return (
    <Card>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["from", "text"]).length) save.mutate(); }}>
        <Field label={t("lx.ib.from")} error={x.err("from", true, t("lx.required"))}><Input dir="ltr" value={x.f.from} onChange={x.set("from")} /></Field>
        <Field label={t("lx.eo.patientName")}><Input value={x.f.name} onChange={x.set("name")} /></Field>
        <Field label={t("lx.ib.message")} error={x.err("text", true, t("lx.required"))}><Textarea rows={2} value={x.f.text} onChange={x.set("text")} /></Field>
        <ErrorNote error={save.error} />
        <Button type="submit" size="sm" disabled={save.isPending}>{t("lx.ib.simulateSend")}</Button>
      </form>
    </Card>
  );
}

function Thread({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const q = useGet<any>(["conv", id], `/inbox/conversations/${id}`);
  const [text, setText] = useState("");
  const reply = useAct(() => call(`/inbox/conversations/${id}/reply`, { text }), { done: () => setText(""), okKey: "lx.ib.sent" });
  const upd = useAct((status: string) => put(`/inbox/conversations/${id}`, { status }));
  return (
    <QState q={q}>
      {(c) => (
        <Card data-testid="thread">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold">{c.contactName ?? c.contactRef}</h3><p className="text-xs text-muted-foreground" dir="ltr">{c.contactRef}</p></div><div className="flex items-center gap-2"><Pill value={c.status} />{can("queue.manage") ? (c.status === "CLOSED" ? <Button size="sm" variant="outline" onClick={() => upd.mutate("OPEN")}>{t("lx.ib.reopen")}</Button> : <><Button size="sm" variant="outline" onClick={() => upd.mutate("SNOOZED")}>{t("lx.ib.snooze")}</Button><Button size="sm" variant="outline" onClick={() => upd.mutate("CLOSED")}>{t("lx.ib.close")}</Button></>) : null}</div></div>
          <ul className="mb-3 max-h-96 space-y-2 overflow-auto" aria-label={t("lx.ib.messages")}>{(c.messages ?? []).map((m: any) => <li key={m.id} className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${m.direction === "IN" ? "bg-muted" : "ms-auto bg-accent"}`}><p className="whitespace-pre-wrap break-words">{m.body}</p><p className="mt-1 text-[11px] text-muted-foreground">{dt(m.at, i18n.language)} · {m.direction === "IN" ? t("lx.ib.in") : t("lx.ib.out")}{m.status ? ` · ${m.status}` : ""}</p></li>)}</ul>
          {c.canReplyFreeForm ? (
            <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) reply.mutate(); }}>
              <Field label={t("lx.ib.reply")} hint={t("lx.ib.noLinks")}><Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} /></Field>
              <ErrorNote error={reply.error} />
              <Button type="submit" size="sm" disabled={!text.trim() || reply.isPending}>{t("lx.ib.send")}</Button>
            </form>
          ) : <Note tone="warn" testId="window-closed">{t("lx.ib.windowClosed")}</Note>}
        </Card>
      )}
    </QState>
  );
}
