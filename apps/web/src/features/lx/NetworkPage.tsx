import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { api } from "@/lib/api";
import { dOnly, dt, money, num } from "@/lib/format";
import { Badge, Button, Card, CardTitle, Field, Input, Modal, Select, Table, Tabs, Td, Textarea } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Confirm, Note, Pill, QState, call, put, useAct, useFields, useGet } from "./lx";

/** L-P1-5 Lab Network (ADR-089): partners, offers and quotes, referral orders with custody, received results (read-only), B2B invoices and disputes. No payment rail: payments are recorded and confirmed by people. */
export function NetworkPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const part = useGet<any>(["participation"], "/participation");
  const tabs = [
    ...(can("dashboard.read") ? [{ id: "partners", label: t("lx.net.partners") }, { id: "offers", label: t("lx.net.offers") }] : []),
    ...(can("orders.read") ? [{ id: "referrals", label: t("lx.net.referrals") }] : []),
    ...(can("billing.read") ? [{ id: "invoices", label: t("lx.net.invoices") }, { id: "disputes", label: t("lx.net.disputes") }, { id: "settlement", label: t("lx.net.settlement") }] : []),
  ];
  const [tab, setTab] = useState(tabs[0]?.id ?? "partners");
  const off = part.data && !part.data.switches?.b2bReferral;
  return (
    <>
      <PageHeader title={t("lx.net.title")} sub={t("lx.net.sub")} />
      {off ? <div className="mb-4"><Note tone="warn" testId="network-off">{t("lx.net.switchOff")}</Note></div> : null}
      <div className="mb-4"><Note>{t("lx.net.honesty")}</Note></div>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === "partners" ? <Partners /> : tab === "offers" ? <Offers /> : tab === "referrals" ? <Referrals /> : tab === "invoices" ? <Invoices /> : tab === "disputes" ? <Disputes /> : <Settlement />}
    </>
  );
}

function Partners() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const q = useGet<any[]>(["net-partners"], "/network/partners");
  const [invite, setInvite] = useState(false);
  const [act, setAct] = useState<{ p: any; action: string } | null>(null);
  const respond = useAct((v: { id: string; action: string }) => call(`/network/partners/${v.id}/respond`, { action: v.action }), { done: () => setAct(null) });
  return (
    <div className="space-y-3">
      {can("settings.manage") ? <Button onClick={() => setInvite(true)}>{t("lx.net.invite")}</Button> : null}
      <QState q={q} empty={t("lx.net.noPartners")}>
        {(rows) => (
          <Table head={[t("lx.net.partner"), t("common.status"), t("lx.net.direction"), t("lx.net.since"), ""]}>
            {rows.map((p) => (
              <tr key={p.id} data-testid="partner-row">
                <Td className="font-medium">{p.partnerName}</Td><Td><Pill value={p.status} /></Td><Td>{t(`lx.net.dir.${p.direction}`)}</Td><Td>{dOnly(p.acceptedAt ?? p.invitedAt, i18n.language)}</Td>
                <Td className="text-end">{can("settings.manage") ? <span className="inline-flex flex-wrap justify-end gap-1.5">
                  {p.status === "INVITED" && p.direction === "INVITED_ME" ? <><Button size="sm" onClick={() => setAct({ p, action: "ACCEPT" })}>{t("lx.net.accept")}</Button><Button size="sm" variant="outline" onClick={() => setAct({ p, action: "DECLINE" })}>{t("lx.net.decline")}</Button></> : null}
                  {p.status === "ACTIVE" ? <Button size="sm" variant="outline" onClick={() => setAct({ p, action: "SUSPEND" })}>{t("lx.net.suspend")}</Button> : null}
                  {["ACTIVE", "SUSPENDED"].includes(p.status) ? <Button size="sm" variant="ghost" onClick={() => setAct({ p, action: "END" })}>{t("lx.net.end")}</Button> : null}
                </span> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      {invite ? <InviteForm onClose={() => setInvite(false)} /> : null}
      <Confirm open={Boolean(act)} onClose={() => setAct(null)} danger={act?.action === "END" || act?.action === "SUSPEND"} title={act ? t(`lx.net.act.${act.action}.title`, { name: act.p.partnerName }) : ""} body={act ? t(`lx.net.act.${act.action}.body`) : null} confirmLabel={act ? t(`lx.net.act.${act.action}.cta`) : ""} pending={respond.isPending} error={respond.error} onConfirm={() => act && respond.mutate({ id: act.p.id, action: act.action })} />
    </div>
  );
}

function InviteForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ partnerSlug: "", note: "" });
  const save = useAct(() => call("/network/partners", { partnerSlug: x.f.partnerSlug.trim().toLowerCase(), note: x.f.note || undefined }), { done: onClose, okKey: "lx.net.invited" });
  return (
    <Modal open onClose={onClose} title={t("lx.net.invite")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["partnerSlug"]).length) save.mutate(); }}>
        <Field label={t("lx.net.slug")} hint={t("lx.net.slugHint")} error={x.err("partnerSlug", true, t("lx.required"))}><Input value={x.f.partnerSlug} onChange={x.set("partnerSlug")} /></Field>
        <Field label={t("lx.note")}><Textarea rows={2} value={x.f.note} onChange={x.set("note")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("lx.net.invite")}</Button></div>
      </form>
    </Modal>
  );
}

function Offers() {
  const { t } = useTranslation();
  const { can, me } = useAuth();
  const q = useGet<any[]>(["net-offers"], "/network/offers");
  const x = useFields({ testCode: "", price: "", tatHours: "" });
  const save = useAct((v?: { active: boolean; row: any }) => put("/network/offers", v ? { testCode: v.row.testCode, price: Number(v.row.price), tatHours: v.row.tatHours ?? undefined, active: v.active } : { testCode: x.f.testCode.trim(), price: Number(x.f.price), tatHours: x.f.tatHours ? Number(x.f.tatHours) : undefined, active: true }), { done: () => x.reset() });
  const r = t("lx.required");
  return (
    <div className="space-y-4">
      <Note>{t("lx.net.offersNote")}</Note>
      {can("settings.manage") ? (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["testCode", "price"]).length) save.mutate(undefined); }}>
          <Field label={t("lx.pol.testCode")} error={x.err("testCode", true, r)}><Input className="w-36" value={x.f.testCode} onChange={x.set("testCode")} /></Field>
          <Field label={t("lx.net.price")} error={x.err("price", true, r)}><Input className="w-32" type="number" min={0} step="0.01" value={x.f.price} onChange={x.set("price")} /></Field>
          <Field label={t("lx.net.tat")}><Input className="w-28" type="number" min={1} value={x.f.tatHours} onChange={x.set("tatHours")} /></Field>
          <Button type="submit" disabled={save.isPending}>{t("lx.net.setOffer")}</Button>
        </form>
      ) : null}
      <ErrorNote error={save.error} />
      <QState q={q} empty={t("lx.net.noOffers")}>
        {(rows) => (
          <Table head={[t("lx.pol.testCode"), t("lx.net.testName"), t("lx.net.price"), t("lx.net.tat"), t("common.status"), ""]}>
            {rows.map((o) => <tr key={o.id}><Td className="font-mono text-xs">{o.testCode}</Td><Td>{o.nameEn}</Td><Td>{money(o.price, o.currency ?? me?.tenant.currency)}</Td><Td>{o.tatHours ?? "-"}</Td><Td><Badge tone={o.active ? "ok" : "muted"}>{o.active ? t("lx.par.on") : t("lx.par.off")}</Badge></Td><Td className="text-end">{can("settings.manage") ? <Button size="sm" variant="outline" onClick={() => save.mutate({ active: !o.active, row: o })}>{o.active ? t("lx.net.deactivate") : t("lx.net.activate")}</Button> : null}</Td></tr>)}
          </Table>
        )}
      </QState>
    </div>
  );
}

// ---------------------------------------------------------------- referrals
function Referrals() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const [dir, setDir] = useState("");
  const q = useGet<any[]>(["net-referrals", dir], `/network/referrals${dir ? `?direction=${dir}` : ""}`);
  const [create, setCreate] = useState(false);
  const [open, setOpen] = useState<any>(null);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t("lx.net.direction")}><Select value={dir} onChange={(e) => setDir(e.target.value)}><option value="">{t("lx.all")}</option><option value="out">{t("lx.net.outgoing")}</option><option value="in">{t("lx.net.incoming")}</option></Select></Field>
        {can("orders.create") ? <Button onClick={() => setCreate(true)}>{t("lx.net.newReferral")}</Button> : null}
      </div>
      <QState q={q} empty={t("lx.net.noReferrals")}>
        {(rows) => (
          <Table head={[t("lx.net.number"), t("lx.net.role"), t("lx.net.counterparty"), t("common.status"), t("lx.net.tests"), t("lx.net.sentAt"), ""]}>
            {rows.map((r) => (
              <tr key={r.id} data-testid="referral-row">
                <Td className="font-mono text-xs">{r.number}</Td><Td>{t(`lx.net.roles.${r.role}`)}</Td><Td>{r.counterparty}</Td><Td><Pill value={r.status} /></Td><Td>{r.lines?.length ?? 0}</Td><Td>{dt(r.sentAt, i18n.language)}</Td>
                <Td className="text-end"><Button size="sm" variant="outline" onClick={() => setOpen(r)}>{t("lx.open")}</Button></Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      {create ? <NewReferral onClose={() => setCreate(false)} /> : null}
      {open ? <ReferralDetail id={open.id} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function NewReferral({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const partners = useGet<any[]>(["net-partners"], "/network/partners");
  const [partnerId, setPartnerId] = useState("");
  const [search, setSearch] = useState("");
  const [order, setOrder] = useState<any>(null);
  const [orderErr, setOrderErr] = useState<unknown>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [specs, setSpecs] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [quote, setQuote] = useState<any>(null);
  const [info, setInfo] = useState("");
  const offers = useGet<any[]>(["net-partner-offers", partnerId], `/network/partners/${partnerId}/offers`, Boolean(partnerId));
  const find = async () => {
    setOrderErr(null);
    try {
      const list = await api<any>(`/orders?${new URLSearchParams({ search, limit: "1" })}`);
      const hit = (list.items ?? list.rows ?? list)[0];
      if (!hit) { setOrder(null); setOrderErr({ none: true }); return; }
      const o = await api<any>(`/orders/${hit.id}`);
      setOrder(o); setSpecs((o.specimens ?? []).map((s: any) => s.id)); setQuote(null);
      setMap(Object.fromEntries((o.items ?? []).map((it: any) => [it.test?.code, it.test?.code])));
    } catch (e) { setOrderErr(e); }
  };
  const lines = Object.entries(map).filter(([, v]) => v).map(([senderTestCode, partnerTestCode]) => ({ senderTestCode, partnerTestCode }));
  const getQuote = useAct(() => call("/network/quotations", { partnerId, lines }), { done: (r) => setQuote(r), okKey: "lx.net.quoted" });
  const create = useAct(() => call("/network/referrals", { partnerId, orderId: order.id, quotationId: quote.id, specimenIds: specs, consentRecorded: consent, clinicalInfo: info || undefined }), { done: onClose, okKey: "lx.net.created" });
  const active = (partners.data ?? []).filter((p) => p.status === "ACTIVE");
  return (
    <Modal open onClose={onClose} title={t("lx.net.newReferral")} wide>
      <div className="space-y-4">
        <Field label={t("lx.net.partner")}><Select value={partnerId} onChange={(e) => { setPartnerId(e.target.value); setQuote(null); }}><option value="">-</option>{active.map((p) => <option key={p.id} value={p.id}>{p.partnerName}</option>)}</Select></Field>
        {!active.length && !partners.isLoading ? <Note tone="warn">{t("lx.net.noActive")}</Note> : null}
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t("lx.net.findOrder")} hint={t("lx.net.findOrderHint")}><Input value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
          <Button variant="outline" disabled={!search.trim()} onClick={() => void find()}>{t("lx.net.find")}</Button>
        </div>
        {orderErr ? ((orderErr as any).none ? <p role="alert" className="text-sm text-muted-foreground">{t("lx.net.orderNone")}</p> : <ErrorNote error={orderErr} />) : null}
        {order ? (
          <div className="space-y-3">
            <p className="text-sm font-medium">{order.orderNumber}</p>
            <div>
              <h4 className="mb-1 text-xs font-semibold text-muted-foreground">{t("lx.net.mapTests")}</h4>
              {offers.isLoading ? null : offers.isError ? <ErrorNote error={offers.error} /> : (
                <ul className="space-y-2">
                  {(order.items ?? []).map((it: any) => (
                    <li key={it.id} className="flex flex-wrap items-center gap-2 text-sm"><span className="min-w-40 flex-1">{it.test?.code} · {it.test?.nameEn}</span>
                      <Select aria-label={`${t("lx.net.partnerTest")} ${it.test?.code}`} className="w-56" value={map[it.test?.code] ?? ""} onChange={(e) => { setMap((m) => ({ ...m, [it.test?.code]: e.target.value })); setQuote(null); }}><option value="">{t("lx.net.dontRefer")}</option>{(offers.data ?? []).map((o) => <option key={o.testCode} value={o.testCode}>{o.testCode} · {o.nameEn} · {num(o.price)}</option>)}</Select></li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h4 className="mb-1 text-xs font-semibold text-muted-foreground">{t("lx.net.specimens")}</h4>
              <ul className="space-y-1 text-sm">{(order.specimens ?? []).map((s: any) => <li key={s.id}><label className="flex items-center gap-2"><input type="checkbox" checked={specs.includes(s.id)} onChange={(e) => setSpecs((x) => e.target.checked ? [...x, s.id] : x.filter((i) => i !== s.id))} /><span className="font-mono text-xs">{s.barcode}</span><span>{s.type ?? s.specimenType ?? ""}</span></label></li>)}</ul>
            </div>
            <Field label={t("lx.net.clinical")}><Textarea rows={2} value={info} onChange={(e) => setInfo(e.target.value)} /></Field>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />{t("lx.net.consent")}</label>
            {quote ? <Note testId="quote-box">{t("lx.net.quoteTotal", { total: money(quote.total, quote.currency) })}</Note> : null}
            <ErrorNote error={getQuote.error ?? create.error} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
              <Button variant="outline" disabled={!partnerId || !lines.length || getQuote.isPending} onClick={() => getQuote.mutate()}>{t("lx.net.getQuote")}</Button>
              <Button disabled={!quote || !consent || !specs.length || create.isPending} onClick={() => create.mutate()}>{t("lx.net.createDraft")}</Button>
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

function ReferralDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const q = useGet<any>(["net-referral", id], `/network/referrals/${id}`);
  const [act, setAct] = useState<string | null>(null);
  const [recv, setRecv] = useState(false);
  const simple = useAct((v: { a: string; reason?: string }) => call(`/network/referrals/${id}/${v.a}`, v.reason !== undefined ? { reason: v.reason || undefined } : undefined), { done: () => setAct(null) });
  const r = q.data;
  const results = useGet<any>(["net-referral-results", id], `/network/referrals/${id}/results`, Boolean(r) && r.role === "SENDER" && r.status === "RETURNED" && can("results.read"));
  return (
    <Modal open onClose={onClose} title={r ? `${t("lx.net.referral")} ${r.number}` : t("lx.net.referral")} wide>
      <QState q={q}>
        {(r) => (
          <div className="space-y-4 text-sm" data-testid="referral-detail">
            <div className="flex flex-wrap items-center gap-2"><Pill value={r.status} /><Badge tone="muted">{t(`lx.net.roles.${r.role}`)}</Badge><span>{r.counterparty}</span></div>
            {r.rejectReason || r.failReason ? <Note tone="warn">{r.rejectReason ?? r.failReason}</Note> : null}
            {r.patient && r.role === "PERFORMER" ? <p>{t("lx.net.patient")}: {r.patient.fullName ?? "-"}</p> : null}
            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase text-muted-foreground rtl:normal-case">{t("lx.net.tests")}</h4>
              <ul className="list-disc ps-5">{r.lines?.map((l: any) => <li key={l.testCode}>{l.testCode} · {l.nameEn}{l.price != null ? ` · ${num(l.price)}` : ""}</li>)}</ul>
            </div>
            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase text-muted-foreground rtl:normal-case">{t("lx.net.custody")}</h4>
              {r.specimens?.length ? <Table head={[t("lx.net.globalId"), t("lx.net.specType"), t("lx.net.receivedAt"), t("lx.net.condition")]}>{r.specimens.map((s: any) => <tr key={s.globalId}><Td className="font-mono text-xs">{s.globalId}</Td><Td>{s.type}</Td><Td>{dt(s.receivedAt, i18n.language)}</Td><Td>{s.rejectReason ? <Badge tone="crit">{s.rejectReason}</Badge> : s.condition ?? "-"}</Td></tr>)}</Table> : <p className="text-muted-foreground">{t("lx.net.noSpecimens")}</p>}
              <ol className="mt-3 space-y-1">{r.timeline?.map((e: any, i: number) => <li key={i} className="flex flex-wrap gap-2 text-xs"><span className="text-muted-foreground">{dt(e.at, i18n.language)}</span><span className="font-medium">{t(`lx.net.ev.${e.type}`, { defaultValue: e.type })}</span><span>{t(`lx.net.by.${e.by}`, { defaultValue: e.by })}</span>{e.note ? <span>{e.note}</span> : null}</li>)}</ol>
            </div>
            {r.role === "SENDER" && r.status === "RETURNED" ? (
              <div data-testid="received-results">
                <h4 className="mb-1 text-xs font-semibold uppercase text-muted-foreground rtl:normal-case">{t("lx.net.results")}</h4>
                <Note>{t("lx.net.resultsReadOnly")}</Note>
                <div className="mt-2"><QState q={results} empty={t("lx.net.noResults")}>{(rs) => <><p className="mb-2 text-xs">{t("lx.net.performingLab")}: {rs.performingLab?.name} {rs.performingLab?.branch ? `· ${rs.performingLab.branch}` : ""} · {dt(rs.releasedAt, i18n.language)}</p>{rs.items?.length ? <Table head={[t("lx.net.testName"), t("lx.net.value"), t("lx.net.unit"), t("lx.net.range"), t("lx.net.flag")]}>{rs.items.map((it: any, i: number) => <tr key={i} data-testid="received-result-row"><Td>{it.analyteName ?? it.senderTestCode}{it.method ? <div className="text-xs text-muted-foreground">{it.method}</div> : null}</Td><Td className="tabular-nums">{it.value ?? it.valueText ?? "-"}</Td><Td>{it.unit ?? "-"}</Td><Td className="tabular-nums" dir="ltr">{it.refLow != null || it.refHigh != null ? `${it.refLow ?? ""} - ${it.refHigh ?? ""}` : "-"}</Td><Td>{it.flag ?? "-"}</Td></tr>)}</Table> : <p>{t("lx.net.noResults")}</p>}</>}</QState></div>
              </div>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              {r.role === "SENDER" && r.status === "DRAFT" && can("orders.create") ? <Button disabled={simple.isPending} onClick={() => simple.mutate({ a: "send" })}>{t("lx.net.send")}</Button> : null}
              {r.role === "SENDER" && ["DRAFT", "SENT"].includes(r.status) && can("orders.cancel") ? <Button variant="outline" onClick={() => setAct("cancel")}>{t("lx.net.cancelReferral")}</Button> : null}
              {r.role === "SENDER" && ["REJECTED", "FAILED"].includes(r.status) && can("specimens.reject") ? <Button variant="outline" onClick={() => setAct("recollect")}>{t("lx.net.recollect")}</Button> : null}
              {r.role === "PERFORMER" && r.status === "SENT" && can("specimens.receive") ? <><Button onClick={() => setAct("accept")}>{t("lx.net.accept")}</Button><Button variant="outline" onClick={() => setAct("reject")}>{t("lx.net.decline")}</Button></> : null}
              {r.role === "PERFORMER" && r.status === "ACCEPTED" && can("specimens.receive") ? <Button onClick={() => setRecv(true)}>{t("lx.net.receive")}</Button> : null}
              {r.role === "PERFORMER" && ["ACCEPTED", "RECEIVED"].includes(r.status) && can("specimens.receive") ? <Button variant="outline" onClick={() => setAct("fail")}>{t("lx.net.markFailed")}</Button> : null}
            </div>
            <ErrorNote error={simple.error} />
            <Confirm open={Boolean(act)} onClose={() => setAct(null)} danger={act !== "accept" && act !== "recollect"} title={act ? t(`lx.net.refAct.${act}.title`) : ""} body={act ? t(`lx.net.refAct.${act}.body`) : null} reason={act && !["accept", "recollect"].includes(act) ? t("lx.net.reasonOptional") : undefined} confirmLabel={act ? t(`lx.net.refAct.${act}.cta`) : ""} pending={simple.isPending} error={simple.error} onConfirm={(reason) => act && simple.mutate({ a: act, reason: ["accept", "recollect"].includes(act) ? undefined : reason })} />
            {recv ? <ReceiveForm referral={r} onClose={() => setRecv(false)} /> : null}
          </div>
        )}
      </QState>
    </Modal>
  );
}

function ReceiveForm({ referral, onClose }: { referral: any; onClose: () => void }) {
  const { t } = useTranslation();
  const [got, setGot] = useState<string[]>([]);
  const [bad, setBad] = useState<Record<string, string>>({});
  const [temp, setTemp] = useState("");
  const save = useAct(() => call(`/network/referrals/${referral.id}/receive`, { scannedGlobalIds: got, temperatureC: temp === "" ? undefined : Number(temp), unsuitable: Object.entries(bad).filter(([, v]) => v.trim()).map(([globalId, reason]) => ({ globalId, reason })) }), { done: onClose, okKey: "lx.net.received" });
  return (
    <Modal open onClose={onClose} title={t("lx.net.receive")}>
      <div className="space-y-3 text-sm">
        <Note>{t("lx.net.receiveNote")}</Note>
        {referral.specimens.map((s: any) => (
          <div key={s.globalId} className="rounded-md border border-border p-2">
            <label className="flex items-center gap-2"><input type="checkbox" checked={got.includes(s.globalId)} onChange={(e) => setGot((x) => e.target.checked ? [...x, s.globalId] : x.filter((i) => i !== s.globalId))} /><span className="font-mono text-xs">{s.globalId}</span><span>{s.type}</span></label>
            <Input className="mt-2" aria-label={`${t("lx.net.unsuitable")} ${s.globalId}`} placeholder={t("lx.net.unsuitable")} value={bad[s.globalId] ?? ""} onChange={(e) => setBad((b) => ({ ...b, [s.globalId]: e.target.value }))} />
          </div>
        ))}
        <Field label={t("lx.net.temperature")}><Input type="number" step="0.1" value={temp} onChange={(e) => setTemp(e.target.value)} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button disabled={!got.length || save.isPending} onClick={() => save.mutate()}>{t("lx.net.receive")}</Button></div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- invoices, disputes, settlement
function Invoices() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const [role, setRole] = useState("");
  const q = useGet<any[]>(["net-invoices", role], `/network/invoices${role ? `?role=${role}` : ""}`);
  const [pay, setPay] = useState<any>(null);
  const [disp, setDisp] = useState<any>(null);
  const [confirmPay, setConfirmPay] = useState<{ inv: any; payment: any } | null>(null);
  const confirm = useAct((id: string) => call(`/network/payments/${id}/confirm`), { done: () => setConfirmPay(null), okKey: "lx.net.paymentConfirmed" });
  return (
    <div className="space-y-3">
      <Note>{t("lx.net.noRail")}</Note>
      <Field label={t("lx.net.role")} className="max-w-xs"><Select value={role} onChange={(e) => setRole(e.target.value)}><option value="">{t("lx.all")}</option><option value="issued">{t("lx.net.roles.ISSUER")}</option><option value="payable">{t("lx.net.roles.PAYER")}</option></Select></Field>
      <QState q={q} empty={t("lx.net.noInvoices")}>
        {(rows) => (
          <Table head={[t("lx.net.number"), t("lx.net.role"), t("common.status"), t("lx.net.total"), t("lx.net.paid"), t("lx.net.credited"), t("lx.net.outstanding"), t("lx.net.issued"), ""]}>
            {rows.map((i) => (
              <tr key={i.id} data-testid="invoice-row">
                <Td className="font-mono text-xs">{i.number}</Td><Td>{t(`lx.net.roles.${i.role}`)}</Td><Td><Pill value={i.status} /></Td><Td>{money(i.total, i.currency)}</Td><Td>{money(i.paidTotal, i.currency)}</Td><Td>{money(i.creditedTotal, i.currency)}</Td><Td className="font-semibold">{money(i.outstanding, i.currency)}</Td><Td>{dOnly(i.issuedAt, i18n.language)}</Td>
                <Td className="text-end"><span className="inline-flex flex-wrap justify-end gap-1.5">
                  {i.role === "PAYER" && can("billing.payment") && ["ISSUED", "PARTIALLY_PAID"].includes(i.status) ? <Button size="sm" onClick={() => setPay(i)}>{t("lx.net.recordPayment")}</Button> : null}
                  {i.role === "PAYER" && can("billing.payment") && !["VOID", "PAID"].includes(i.status) ? <Button size="sm" variant="outline" onClick={() => setDisp(i)}>{t("lx.net.raiseDispute")}</Button> : null}
                  {i.role === "ISSUER" && can("billing.invoice") ? (i.payments ?? []).filter((p: any) => !p.confirmedAt).map((p: any) => <Button key={p.id} size="sm" variant="outline" onClick={() => setConfirmPay({ inv: i, payment: p })}>{t("lx.net.confirmPayment", { amount: money(p.amount, i.currency) })}</Button>) : null}
                </span></Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      {pay ? <PayForm inv={pay} onClose={() => setPay(null)} /> : null}
      {disp ? <DisputeForm inv={disp} onClose={() => setDisp(null)} /> : null}
      <Confirm open={Boolean(confirmPay)} onClose={() => setConfirmPay(null)} title={t("lx.net.confirmPaymentTitle")} body={t("lx.net.confirmPaymentBody")} confirmLabel={t("lx.net.confirmPaymentCta")} pending={confirm.isPending} error={confirm.error} onConfirm={() => confirmPay && confirm.mutate(confirmPay.payment.id)} />
    </div>
  );
}

function PayForm({ inv, onClose }: { inv: any; onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ amount: String(inv.outstanding ?? ""), method: "BANK_TRANSFER", reference: "" });
  const save = useAct(() => call(`/network/invoices/${inv.id}/payments`, { amount: Number(x.f.amount), method: x.f.method, reference: x.f.reference }), { done: onClose });
  return (
    <Modal open onClose={onClose} title={`${t("lx.net.recordPayment")} · ${inv.number}`}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["amount", "reference"]).length) save.mutate(); }}>
        <Note>{t("lx.net.payNote")}</Note>
        <Field label={t("lx.net.amount")} error={x.err("amount", true, t("lx.required"))}><Input type="number" min={0} step="0.01" value={x.f.amount} onChange={x.set("amount")} /></Field>
        <Field label={t("lx.net.method")}><Select value={x.f.method} onChange={x.set("method")}>{["BANK_TRANSFER", "CASH", "CHEQUE", "OTHER"].map((m) => <option key={m} value={m}>{t(`lx.net.methods.${m}`)}</option>)}</Select></Field>
        <Field label={t("lx.net.reference")} error={x.err("reference", true, t("lx.required"))}><Input value={x.f.reference} onChange={x.set("reference")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div>
      </form>
    </Modal>
  );
}

function DisputeForm({ inv, onClose }: { inv: any; onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ reasonCode: "WRONG_PRICE", note: "", disputedAmount: "" });
  const save = useAct(() => call(`/network/invoices/${inv.id}/disputes`, { reasonCode: x.f.reasonCode, note: x.f.note, disputedAmount: Number(x.f.disputedAmount) }), { done: onClose });
  return (
    <Modal open onClose={onClose} title={`${t("lx.net.raiseDispute")} · ${inv.number}`}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["note", "disputedAmount"]).length) save.mutate(); }}>
        <Field label={t("lx.net.reason")}><Select value={x.f.reasonCode} onChange={x.set("reasonCode")}>{["WRONG_PRICE", "TEST_NOT_PERFORMED", "DUPLICATE_BILLING", "QUALITY", "OTHER"].map((m) => <option key={m} value={m}>{t(`lx.net.reasons.${m}`)}</option>)}</Select></Field>
        <Field label={t("lx.net.disputedAmount")} error={x.err("disputedAmount", true, t("lx.required"))}><Input type="number" min={0} step="0.01" value={x.f.disputedAmount} onChange={x.set("disputedAmount")} /></Field>
        <Field label={t("lx.note")} error={x.err("note", true, t("lx.required"))}><Textarea rows={3} value={x.f.note} onChange={x.set("note")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("lx.net.raiseDispute")}</Button></div>
      </form>
    </Modal>
  );
}

function Disputes() {
  const { t, i18n } = useTranslation();
  const { can, me } = useAuth();
  const q = useGet<any[]>(["net-disputes"], "/network/disputes");
  const invs = useGet<any[]>(["net-invoices", ""], "/network/invoices");
  const [res, setRes] = useState<any>(null);
  return (
    <div className="space-y-3">
      <QState q={q} empty={t("lx.net.noDisputes")}>
        {(rows) => (
          <Table head={[t("lx.net.number"), t("lx.net.reason"), t("lx.net.disputedAmount"), t("common.status"), t("lx.net.resolution"), t("lx.net.issued"), ""]}>
            {rows.map((d) => (
              <tr key={d.id} data-testid="dispute-row">
                <Td className="font-mono text-xs">{invs.data?.find((i) => i.id === d.invoiceId)?.number ?? String(d.invoiceId).slice(-8)}</Td><Td>{t(`lx.net.reasons.${d.reasonCode}`, { defaultValue: d.reasonCode })}<div className="text-xs text-muted-foreground">{d.note}</div></Td><Td>{money(d.disputedAmount, invs.data?.find((i) => i.id === d.invoiceId)?.currency)}</Td><Td><Pill value={d.status} /></Td><Td>{d.resolution ?? "-"}{d.creditAmount != null ? ` · ${money(d.creditAmount, invs.data?.find((i) => i.id === d.invoiceId)?.currency)}` : ""}</Td><Td>{dOnly(d.createdAt, i18n.language)}</Td>
                <Td className="text-end">{d.status === "OPEN" ? (d.raisedByOrgId === me?.tenant.id ? (can("billing.payment") ? <Button size="sm" variant="outline" onClick={() => setRes({ ...d, mode: "payer" })}>{t("lx.net.withdraw")}</Button> : <span className="text-xs text-muted-foreground">{t("lx.net.onlyIssuer")}</span>) : can("billing.invoice") ? <Button size="sm" onClick={() => setRes({ ...d, mode: "issuer" })}>{t("lx.net.resolve")}</Button> : null) : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      {res ? <ResolveForm d={res} onClose={() => setRes(null)} /> : null}
    </div>
  );
}

function ResolveForm({ d, onClose }: { d: any; onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ action: d.mode === "payer" ? "WITHDRAW" : "CREDIT", creditAmount: String(d.disputedAmount ?? ""), resolution: "" });
  const save = useAct(() => call(`/network/disputes/${d.id}/resolve`, { action: x.f.action, creditAmount: x.f.action === "CREDIT" ? Number(x.f.creditAmount) : undefined, resolution: x.f.resolution }), { done: onClose });
  return (
    <Modal open onClose={onClose} title={t("lx.net.resolve")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["resolution"]).length) save.mutate(); }}>
        <Field label={t("lx.net.action")}><Select value={x.f.action} onChange={x.set("action")}>{(d.mode === "payer" ? ["WITHDRAW"] : ["CREDIT", "REJECT"]).map((m) => <option key={m} value={m}>{t(`lx.net.resActions.${m}`)}</option>)}</Select></Field>
        {x.f.action === "CREDIT" ? <Field label={t("lx.net.creditAmount")}><Input type="number" min={0} step="0.01" value={x.f.creditAmount} onChange={x.set("creditAmount")} /></Field> : null}
        <Field label={t("lx.net.resolution")} error={x.err("resolution", true, t("lx.required"))}><Textarea rows={3} value={x.f.resolution} onChange={x.set("resolution")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("lx.net.resolve")}</Button></div>
      </form>
    </Modal>
  );
}

function Settlement() {
  const { t } = useTranslation();
  const partners = useGet<any[]>(["net-partners"], "/network/partners");
  const [id, setId] = useState("");
  const q = useGet<any>(["net-settlement", id], `/network/partners/${id}/settlement`, Boolean(id));
  return (
    <div className="space-y-3">
      <Field label={t("lx.net.partner")} className="max-w-sm"><Select value={id} onChange={(e) => setId(e.target.value)}><option value="">-</option>{(partners.data ?? []).filter((p) => ["ACTIVE", "SUSPENDED", "ENDED"].includes(p.status)).map((p) => <option key={p.id} value={p.id}>{p.partnerName}</option>)}</Select></Field>
      {id ? <QState q={q}>{(s) => (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Card><CardTitle>{t("lx.net.weAreOwed")}</CardTitle><p className="text-lg font-semibold tabular-nums">{money(s.weAreOwed?.outstanding)}</p></Card>
            <Card><CardTitle>{t("lx.net.weOwe")}</CardTitle><p className="text-lg font-semibold tabular-nums">{money(s.weOwe?.outstanding)}</p></Card>
            <Card><CardTitle>{t("lx.net.net")}</CardTitle><p className="text-lg font-semibold tabular-nums">{money(s.net)}</p></Card>
          </div>
          <Note>{t("lx.net.settlementNote")}</Note>
        </div>
      )}</QState> : null}
    </div>
  );
}
