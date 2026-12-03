import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Lock } from "lucide-react";
import { KiorlyBrandLockup, KxControlPair, LanguageToggle, Surface, ThemeToggle } from "@/brand/ui-kit";
import { setLang } from "@/lib/i18n";
import { dOnly, dt, money, num } from "@/lib/format";
import { Button, Field, Input, Table, Td, Textarea } from "@/components/ui";
import { buildAnswer, errorKey, newAnswerKey, type SupplierAction, type SupplierOrderView } from "./supplier-order.core";

/** No session: the token is the credential. Never send a staff bearer token here and never pass the URL on as a referrer. */
async function call<T>(token: string, method: "GET" | "POST", body?: unknown): Promise<{ ok: true; data: T } | { ok: false; code?: string }> {
  try {
    const res = await fetch(`/api/v1/public/supplier-orders/${encodeURIComponent(token)}${method === "POST" ? "/responses" : ""}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, referrerPolicy: "no-referrer", credentials: "omit" });
    const j = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, data: j as T } : { ok: false, code: (j as { code?: string }).code };
  } catch { return { ok: false }; }
}

/** Public supplier order page (contracts 1.45.0, the 1.43.0 link): business data only; accept, decline with a reason, or propose quantity and date changes. EN/AR. */
export function SupplierOrderPage() {
  const { token = "" } = useParams();
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<SupplierOrderView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [action, setAction] = useState<SupplierAction>("ACCEPT");
  const [reason, setReason] = useState("");
  const [date, setDate] = useState("");
  const [qty, setQty] = useState<Record<string, string>>({});
  const [formErr, setFormErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // a new idempotency key whenever the supplier switches action
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const key = useMemo(() => newAnswerKey(), [action]);
  useEffect(() => {
    const m = document.createElement("meta"); m.name = "referrer"; m.content = "no-referrer"; document.head.appendChild(m);
    void call<SupplierOrderView>(token, "GET").then((r) => (r.ok ? setView(r.data) : setErr(errorKey(r.code))));
    return () => { m.remove(); };
  }, [token]);
  const submit = async () => {
    if (!view) return;
    const a = buildAnswer(action, { reason, date, qty }, view.lines, key);
    if (!a.ok) { setFormErr(a.error); return; }
    setBusy(true); setFormErr(null);
    const r = await call<{ status: string; response: SupplierOrderView["response"] }>(token, "POST", a.body);
    setBusy(false);
    if (r.ok) setView({ ...view, linkStatus: "RESPONDED", response: r.data.response }); else setFormErr(errorKey(r.code));
  };
  const lang = i18n.language;
  const proposing = view?.linkStatus === "ACTIVE" && action === "PROPOSE_CHANGES";
  return (
    <main id="main" className="mx-auto flex min-h-screen max-w-3xl flex-col gap-4 px-4 py-8" data-testid="supplier-order">
      <div className="flex items-center justify-between gap-3">
        <KiorlyBrandLockup height={34} />
        <KxControlPair><ThemeToggle labels={{ theme: t("theme.label"), light: t("theme.light"), dark: t("theme.dark"), system: t("theme.system") }} /><LanguageToggle onChange={setLang} /></KxControlPair>
      </div>
      {err ? <Surface className="p-6"><h1 className="text-lg font-semibold">{t("supLink.title")}</h1><p role="alert" className="mt-2 text-sm">{t(err)}</p></Surface> : null}
      {view ? <>
        <Surface className="space-y-3 p-6">
          <h1 className="text-lg font-semibold">{t("supLink.title")} <span dir="ltr" className="font-mono">{view.reference}</span></h1>
          <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-muted-foreground">{t("supLink.buyer")}</dt><dd>{view.buyer.name}</dd></div>
            <div><dt className="text-muted-foreground">{t("supLink.deliverTo")}</dt><dd>{[view.deliveryAddress?.name, view.deliveryAddress?.line1].filter(Boolean).join(", ")}</dd></div>
            <div><dt className="text-muted-foreground">{t("supLink.requestedDate")}</dt><dd>{view.requestedDeliveryDate ? dOnly(view.requestedDeliveryDate, lang) : "-"}</dd></div>
            <div><dt className="text-muted-foreground">{t("supLink.validUntil")}</dt><dd>{dt(view.expiresAt, lang)}</dd></div>
          </dl>
        </Surface>
        <Surface className="space-y-2 p-4">
          <h2 className="text-sm font-semibold">{t("supLink.items")}</h2>
          <Table head={[t("supLink.item"), t("supLink.qty"), t("supLink.unitPrice"), ...(proposing ? [t("supLink.newQty")] : [])]}>
            {view.lines.map((l) => (
              <tr key={l.lineId}>
                <Td>{l.description}</Td><Td className="tabular-nums">{num(l.quantity, 0)} {l.unit ?? ""}</Td><Td className="tabular-nums">{l.unitPrice ? money(l.unitPrice, view.currency, lang) : "-"}</Td>
                {proposing ? <Td><Input aria-label={`${t("supLink.newQty")} ${l.description}`} inputMode="numeric" dir="ltr" className="w-24" value={qty[l.lineId] ?? ""} placeholder={String(l.quantity)} onChange={(e) => setQty({ ...qty, [l.lineId]: e.target.value })} /></Td> : null}
              </tr>
            ))}
          </Table>
          {view.total ? <p className="text-end text-sm font-medium tabular-nums">{t("supLink.total")}: {money(view.total, view.currency, lang)}</p> : null}
        </Surface>
        {view.response ? (
          <Surface className="space-y-2 p-6" data-testid="supplier-answer">
            <h2 className="text-sm font-semibold">{t("supLink.answered")}</h2>
            <p className="text-sm">{t(`supLink.action.${view.response.action}`)} · {dt(view.response.at, lang)}</p>
            {view.response.reason ? <p className="text-sm">{view.response.reason}</p> : null}
            {view.response.decision ? <p className="text-sm">{t(`supLink.decision.${view.response.decision}`)}</p> : null}
          </Surface>
        ) : (
          <Surface className="space-y-3 p-6">
            <h2 className="text-sm font-semibold">{t("supLink.yourAnswer")}</h2>
            <fieldset className="flex flex-wrap gap-4" aria-label={t("supLink.yourAnswer")}>
              {(["ACCEPT", "DECLINE", "PROPOSE_CHANGES"] as const).map((a) => (
                <label key={a} className="flex items-center gap-1.5 text-sm"><input type="radio" name="action" checked={action === a} onChange={() => { setAction(a); setFormErr(null); }} />{t(`supLink.action.${a}`)}</label>
              ))}
            </fieldset>
            {action === "PROPOSE_CHANGES" ? <Field label={t("supLink.newDate")}><Input type="date" dir="ltr" value={date} onChange={(e) => setDate(e.target.value)} /></Field> : null}
            {action !== "ACCEPT" ? <Field label={t(action === "DECLINE" ? "supLink.reason" : "supLink.note")}><Textarea maxLength={500} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field> : null}
            {formErr ? <p role="alert" className="text-sm text-destructive">{t(formErr)}</p> : null}
            <Button disabled={busy} onClick={() => void submit()}>{t("supLink.send")}</Button>
            <p className="text-xs text-muted-foreground">{t("supLink.once")}</p>
          </Surface>
        )}
      </> : null}
      <p className="flex items-start gap-2 text-xs text-muted-foreground"><Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />{t("supLink.privacy")}</p>
    </main>
  );
}
