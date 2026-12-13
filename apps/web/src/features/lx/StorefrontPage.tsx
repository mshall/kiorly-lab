import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { useAuth } from "@/lib/auth";
import { dt, money } from "@/lib/format";
import { api } from "@/lib/api";
import { Badge, Button, Card, Field, Input, Select, Table, Tabs, Td, Textarea } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Confirm, Note, Pill, QState, call, csv, put, useAct, useFields, useGet } from "./lx";

/** ADR-090: white-label storefront settings, booking requests and a preview of the public booking page. The marketplace is not involved: no Kiorly branding is added and nothing is presented as verified here. */
export function StorefrontPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const tabs = [{ id: "settings", label: t("lx.sf.settings") }, ...(can("appointments.manage") ? [{ id: "bookings", label: t("lx.sf.bookings") }] : []), { id: "preview", label: t("lx.sf.preview") }];
  const [tab, setTab] = useState("settings");
  const q = useGet<any>(["storefront"], "/storefront");
  return (
    <>
      <PageHeader title={t("lx.sf.title")} sub={t("lx.sf.sub")} />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === "settings" ? <Settings q={q} /> : tab === "bookings" ? <Bookings /> : <Preview slug={q.data?.slug} enabled={Boolean(q.data?.enabled)} />}
    </>
  );
}

function Settings({ q }: { q: ReturnType<typeof useGet<any>> }) {
  const { can } = useAuth();
  const s = q.data;
  return (
    <QState q={q} isEmpty={() => false}>
      {() => <SettingsForm key={s?.id ?? "new"} initial={s} canEdit={can("settings.manage")} />}
    </QState>
  );
}

function SettingsForm({ initial, canEdit }: { initial: any; canEdit: boolean }) {
  const { t } = useTranslation();
  const x = useFields({ slug: initial?.slug ?? "", displayName: initial?.displayName ?? "", displayNameAr: initial?.displayNameAr ?? "", brandColor: initial?.brandColor ?? "#1d4ed8", welcomeText: initial?.welcomeText ?? "", terms: initial?.terms ?? "", testCodes: (initial?.testCodes ?? []).join(", ") });
  const [flags, setFlags] = useState({ enabled: Boolean(initial?.enabled), bookingEnabled: Boolean(initial?.bookingEnabled), homeCollectionEnabled: Boolean(initial?.homeCollectionEnabled) });
  const save = useAct(() => put("/storefront", { slug: x.f.slug.trim().toLowerCase(), displayName: x.f.displayName, displayNameAr: x.f.displayNameAr || undefined, brandColor: /^#[0-9a-fA-F]{6}$/.test(x.f.brandColor) ? x.f.brandColor : undefined, welcomeText: x.f.welcomeText || undefined, terms: x.f.terms || undefined, testCodes: csv(x.f.testCodes).map((c) => c.toUpperCase()), ...flags }));
  const r = t("lx.required");
  const badColor = !/^#[0-9a-fA-F]{6}$/.test(x.f.brandColor);
  const needTerms = x.shown && flags.enabled && !x.f.terms.trim();
  const needTests = x.shown && flags.enabled && csv(x.f.testCodes).length === 0;
  const badSlug = x.shown && !/^[a-z0-9][a-z0-9-]{2,39}$/.test(x.f.slug.trim().toLowerCase());
  return (
    <Card>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["slug", "displayName"]).length && !badColor && !(flags.enabled && (!x.f.terms.trim() || csv(x.f.testCodes).length === 0)) && /^[a-z0-9][a-z0-9-]{2,39}$/.test(x.f.slug.trim().toLowerCase())) save.mutate(); }}>
        <Note>{t("lx.sf.honesty")}</Note><span className="hidden sm:block" />
        <Field label={t("lx.sf.slug")} hint={t("lx.sf.slugHint")} error={x.err("slug", true, r) ?? (badSlug ? t("lx.sf.slugBad") : undefined)}><Input dir="ltr" disabled={!canEdit} value={x.f.slug} onChange={x.set("slug")} /></Field>
        <Field label={t("lx.sf.brandColor")} error={badColor ? t("lx.sf.colorBad") : undefined}><div className="flex items-center gap-2"><Input dir="ltr" disabled={!canEdit} value={x.f.brandColor} onChange={x.set("brandColor")} /><span aria-hidden className="size-9 shrink-0 rounded-md border border-border" style={{ background: badColor ? "transparent" : x.f.brandColor }} /></div></Field>
        <Field label={t("lx.sf.nameEn")} error={x.err("displayName", true, r)}><Input disabled={!canEdit} value={x.f.displayName} onChange={x.set("displayName")} /></Field>
        <Field label={t("lx.sf.nameAr")}><Input dir="rtl" disabled={!canEdit} value={x.f.displayNameAr} onChange={x.set("displayNameAr")} /></Field>
        <Field label={t("lx.sf.welcome")} className="sm:col-span-2"><Textarea rows={2} disabled={!canEdit} value={x.f.welcomeText} onChange={x.set("welcomeText")} /></Field>
        <Field label={t("lx.sf.terms")} className="sm:col-span-2" error={needTerms ? t("lx.sf.needTerms") : undefined}><Textarea rows={3} disabled={!canEdit} value={x.f.terms} onChange={x.set("terms")} /></Field>
        <Field label={t("lx.sf.tests")} hint={t("lx.sf.testsHint")} className="sm:col-span-2" error={needTests ? t("lx.sf.needTests") : undefined}><Input dir="ltr" disabled={!canEdit} value={x.f.testCodes} onChange={x.set("testCodes")} /></Field>
        <fieldset className="flex flex-wrap gap-4 text-sm sm:col-span-2"><legend className="sr-only">{t("lx.sf.switches")}</legend>
          {([["enabled", "lx.sf.enabled"], ["bookingEnabled", "lx.sf.bookingEnabled"], ["homeCollectionEnabled", "lx.sf.homeEnabled"]] as const).map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" disabled={!canEdit} checked={flags[k]} onChange={(e) => setFlags((f) => ({ ...f, [k]: e.target.checked }))} />{t(l)}</label>)}
        </fieldset>
        {canEdit ? <div className="space-y-2 sm:col-span-2"><ErrorNote error={save.error} /><div className="flex justify-end"><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div></div> : null}
      </form>
    </Card>
  );
}

function Bookings() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const [status, setStatus] = useState("REQUESTED");
  const q = useGet<any[]>(["sf-bookings", status], `/storefront/bookings${status ? `?status=${status}` : ""}`);
  const [dec, setDec] = useState<any>(null);
  const confirm = useAct((id: string) => call(`/storefront/bookings/${id}/confirm`, {}), { okKey: "lx.sf.confirmed" });
  const decline = useAct((v: { id: string; reason: string }) => call(`/storefront/bookings/${v.id}/decline`, { reason: v.reason }), { done: () => setDec(null) });
  return (
    <div className="space-y-3">
      <Field label={t("common.status")} className="max-w-xs"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("lx.all")}</option>{["REQUESTED", "CONFIRMED", "DECLINED", "EXPIRED"].map((s) => <option key={s} value={s}>{t(`lx.st.${s}`)}</option>)}</Select></Field>
      <ErrorNote error={confirm.error} />
      <QState q={q} empty={t("lx.sf.noBookings")}>
        {(rows) => (
          <Table head={[t("lx.sf.ref"), t("lx.eo.patientName"), t("lx.dev.phone"), t("lx.eo.tests"), t("lx.sf.collection"), t("common.status"), t("lx.sf.createdAt"), ""]}>
            {rows.map((b) => <tr key={b.id} data-testid="booking-row"><Td className="font-mono text-xs">{b.reference}</Td><Td>{b.fullName}</Td><Td dir="ltr" className="text-start">{b.phone}</Td><Td className="max-w-48 text-xs">{b.testCodes?.join(", ")}</Td><Td>{b.collectionType === "HOME" ? t("lx.sf.home") : t("lx.sf.inLab")}</Td><Td><Pill value={b.status} /></Td><Td>{dt(b.createdAt, i18n.language)}</Td><Td className="text-end">{b.status === "REQUESTED" ? <span className="inline-flex gap-1.5">{can("orders.create") ? <Button size="sm" disabled={confirm.isPending} onClick={() => confirm.mutate(b.id)}>{t("lx.sf.confirm")}</Button> : null}{can("appointments.manage") ? <Button size="sm" variant="outline" onClick={() => setDec(b)}>{t("lx.sf.decline")}</Button> : null}</span> : null}</Td></tr>)}
          </Table>
        )}
      </QState>
      <Confirm open={Boolean(dec)} onClose={() => setDec(null)} danger title={t("lx.sf.declineTitle")} body={t("lx.sf.declineBody")} reason={t("lx.sf.declineReason")} confirmLabel={t("lx.sf.decline")} pending={decline.isPending} error={decline.error} onConfirm={(r) => dec && decline.mutate({ id: dec.id, reason: r })} />
    </div>
  );
}

function Preview({ slug, enabled }: { slug?: string; enabled: boolean }) {
  const { t } = useTranslation();
  if (!slug) return <Note>{t("lx.sf.saveFirst")}</Note>;
  return (
    <div className="space-y-3">
      <Note>{enabled ? t("lx.sf.previewNote") : t("lx.sf.previewOff")}</Note>
      {enabled ? <div className="rounded-xl border border-dashed border-border p-3"><StorefrontView slug={slug} preview /></div> : null}
      {enabled ? <p className="text-xs text-muted-foreground">{t("lx.sf.publicUrl")}: <span dir="ltr" className="font-mono">/s/{slug}</span></p> : null}
    </div>
  );
}

/** The public booking page body. In staff preview nothing is submitted. */
export function StorefrontView({ slug, preview }: { slug: string; preview?: boolean }) {
  const { t, i18n } = useTranslation();
  const q = useGet<any>(["public-storefront", slug], `/public/storefront/${encodeURIComponent(slug)}`);
  const x = useFields({ fullName: "", phone: "", preferredAt: "", note: "", address: "" });
  const [codes, setCodes] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [home, setHome] = useState(false);
  const [done, setDone] = useState<any>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const ar = i18n.language === "ar";
  return (
    <QState q={q}>
      {(s) => (
        <div className="mx-auto max-w-2xl space-y-4" data-testid="storefront-view" style={{ ["--sf" as string]: s.brandColor }}>
          <header className="rounded-xl p-4 text-white" style={{ background: s.brandColor }}><h2 className="text-xl font-bold">{ar && s.nameAr ? s.nameAr : s.name}</h2>{s.welcomeText ? <p className="mt-1 text-sm opacity-95">{s.welcomeText}</p> : null}</header>
          <p className="text-xs text-muted-foreground">{t("lx.sf.noMarketplace")}</p>
          {done ? <Note testId="booking-done">{t("lx.sf.bookingDone", { ref: done.reference })}</Note> : (
            <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (preview) return; if (!x.missing(["fullName", "phone"]).length && codes.length && consent) { setBusy(true); setErr(null); try { setDone(await api(`/public/storefront/${encodeURIComponent(slug)}/bookings`, { body: { fullName: x.f.fullName, phone: x.f.phone, testCodes: codes, preferredAt: x.f.preferredAt ? new Date(x.f.preferredAt).toISOString() : undefined, collectionType: home ? "HOME" : "IN_LAB", address: home ? x.f.address : undefined, consentGiven: true, note: x.f.note || undefined } })); } catch (er) { setErr(er); } finally { setBusy(false); } } }}>
              <fieldset><legend className="mb-1 text-sm font-medium">{t("lx.sf.pickTests")}</legend>
                {s.tests?.length ? <ul className="space-y-1">{s.tests.map((tt: any) => <li key={tt.code}><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={codes.includes(tt.code)} onChange={(e) => setCodes((c) => e.target.checked ? [...c, tt.code] : c.filter((i) => i !== tt.code))} /><span><span className="font-medium">{ar && tt.nameAr ? tt.nameAr : tt.nameEn}</span> · {money(tt.price, s.currency, i18n.language)}{tt.fasting ? ` · ${t("lx.eo.fasting")}` : ""}{tt.needsReferral ? <Badge tone="warn" className="ms-2">{t("lx.sf.needsReferral")}</Badge> : null}</span></label></li>)}</ul> : <p className="text-sm text-muted-foreground">{t("lx.sf.noTests")}</p>}
              </fieldset>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t("lx.eo.patientName")} error={x.err("fullName", true, t("lx.required"))}><Input value={x.f.fullName} onChange={x.set("fullName")} /></Field>
                <Field label={t("lx.dev.phone")} error={x.err("phone", true, t("lx.required"))}><Input dir="ltr" value={x.f.phone} onChange={x.set("phone")} /></Field>
                <Field label={t("lx.sf.preferred")}><Input type="datetime-local" value={x.f.preferredAt} onChange={x.set("preferredAt")} /></Field>
                {s.homeCollection ? <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={home} onChange={(e) => setHome(e.target.checked)} />{t("lx.sf.home")}</label> : null}
                {home ? <Field label={t("lx.sf.address")} className="sm:col-span-2"><Input value={x.f.address} onChange={x.set("address")} /></Field> : null}
              </div>
              {s.terms ? <p className="rounded-md bg-muted/60 px-3 py-2 text-xs">{s.terms}</p> : null}
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />{t("lx.sf.consent")}</label>
              <ErrorNote error={err} />
              {preview ? <Button disabled>{t("lx.sf.submitDisabled")}</Button> : <Button type="submit" disabled={busy || !s.bookingEnabled}>{s.bookingEnabled ? t("lx.sf.submit") : t("lx.sf.bookingOff")}</Button>}
            </form>
          )}
        </div>
      )}
    </QState>
  );
}

/** Public route /s/:slug (no sign-in). */
export function PublicStorefrontPage() {
  const { slug } = useParams();
  return <main className="p-4 sm:p-8"><StorefrontView slug={slug ?? ""} /></main>;
}
