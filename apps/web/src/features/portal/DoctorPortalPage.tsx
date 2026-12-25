import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { FileText, Lock } from "lucide-react";
import { ApiError } from "@/lib/api";
import { dt } from "@/lib/format";
import { captureErrorText, captureLocaleFromLanguage, captureText, pickLabDocument } from "@/lib/document-capture";
import { setLang } from "@/lib/i18n";
import { Badge, Button, Table, Td } from "@/components/ui";
import { EmptyState, KiorlyBrandLockup, KxControlPair, LanguageToggle, Skeleton, Surface, ThemeToggle } from "@/brand/ui-kit";
import { StatusBadge } from "@/components/common";

async function pub<T>(path: string): Promise<T> {
  const res = await fetch(`/api/v1${path}`);
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.code ?? res.statusText, data);
  return data as T;
}

/** Referring-doctor portal (public, token link issued by the lab): own patients' orders; reports only when released AND the patient consented. */
export function DoctorPortalPage() {
  const { token = "" } = useParams();
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ["portal", token], queryFn: () => pub<any>(`/public/portal/${token}/orders`), retry: false });
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { document.title = t("portal.title"); }, [t, i18n.language]);
  const open = async (orderId: string) => {
    setBusy(orderId);
    try {
      const res = await fetch(`/api/v1/public/portal/${token}/orders/${orderId}/report.pdf`);
      if (res.ok) window.open(URL.createObjectURL(await res.blob()), "_blank", "noopener");
    } finally { setBusy(null); }
  };
  return (
    <div className="mx-auto min-h-screen max-w-4xl p-4 sm:p-8">
      <header className="mb-6 flex items-center justify-between gap-3"><KiorlyBrandLockup height={36} /><KxControlPair><ThemeToggle labels={{ theme: t("theme.label"), light: t("theme.light"), dark: t("theme.dark"), system: t("theme.system") }} /><LanguageToggle onChange={setLang} /></KxControlPair></header>
      {q.isLoading ? <Skeleton className="h-64" /> : q.isError ? <EmptyState tone="error" title={t("portal.invalid")} description={t("portal.invalidHint")} /> : (
        <>
          <h1 className="text-2xl font-semibold" dir="auto">{q.data.referrer.name}</h1>
          <p className="mb-4 text-sm text-muted-foreground">{t("portal.sub")}</p>
          {!q.data.orders.length ? <EmptyState title={t("common.none")} /> : (
            <Surface className="overflow-hidden">
              <Table className="rounded-none border-0 shadow-none" head={[t("order.number"), t("orders.patient"), t("orders.tests"), t("common.status"), t("common.date"), ""]}>
                {q.data.orders.map((o: any) => (
                  <tr key={o.id}>
                    <Td className="font-mono text-xs">{o.orderNumber}</Td><Td dir="auto">{o.patient}</Td><Td className="max-w-56 truncate text-xs" dir="auto">{o.tests.join(", ")}</Td><Td><StatusBadge value={o.status} /></Td><Td className="text-xs">{dt(o.createdAt, i18n.language)}</Td>
                    <Td>{o.report ? <Button size="sm" variant="outline" disabled={busy === o.id} onClick={() => void open(o.id)}><FileText aria-hidden className="size-4" />PDF v{o.report.version}</Button> : o.status === "RELEASED" && !o.consented ? <Badge tone="muted"><Lock aria-hidden className="me-1 size-3" />{t("portal.noConsent")}</Badge> : null}</Td>
                  </tr>
                ))}
              </Table>
            </Surface>
          )}
          <p className="mt-4 text-xs text-muted-foreground">{t("portal.privacy")}</p>
        </>
      )}
    </div>
  );
}

const STATUS_TONE: Record<string, "ok" | "warn" | "crit"> = { VALID: "ok", SUPERSEDED: "warn", REVOKED: "crit", INTEGRITY_FAILED: "crit" };

async function sha256Hex(file: File): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * QR target printed on every report (ADR-064): shows whether this report version is genuine, current, superseded or withdrawn, and lets the holder of a copy
 * check it. `/verify/:id` takes the opaque ref from the QR, a typed verification code, or (older printed QR codes) the report id. No patient data.
 * The seal is a platform integrity check; the page never calls it a legal signature.
 */
export function VerifyReportPage() {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const { t, i18n } = useTranslation();
  const legacy = id.startsWith("rep_");
  const [typed, setTyped] = useState("");
  const [doc, setDoc] = useState<{ ok: boolean | null; busy: boolean; error?: string }>({ ok: null, busy: false });
  const q = useQuery({ queryKey: ["verify", id], enabled: Boolean(id), queryFn: () => pub<any>(legacy ? `/public/verify/${id}` : `/public/verify/ref/${encodeURIComponent(id)}`), retry: false });
  const err = q.error as ApiError | null;
  const check = async (f: File | undefined) => {
    if (!f || legacy) return;
    setDoc({ ok: null, busy: true });
    try {
      const r = await fetch(`/api/v1/public/verify/ref/${encodeURIComponent(id)}/document`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sha256: await sha256Hex(f) }) });
      const body = await r.json().catch(() => null);
      if (r.status === 429) setDoc({ ok: null, busy: false, error: t("portal.verifyDocRateLimited") });
      else setDoc({ ok: r.ok ? Boolean(body?.documentMatches) : null, busy: false, error: r.ok ? undefined : t("portal.verifyInvalid") });
    } catch { setDoc({ ok: null, busy: false, error: t("portal.verifyInvalid") }); }
  };
  const chooseLabel = captureText(captureLocaleFromLanguage(i18n.language), "documentCapture.import");
  const pickCopy = async () => {
    const r = await pickLabDocument("VERIFY_COPY", i18n.language);
    if (r.ok) await check(r.file);
    else if (!r.cancelled) setDoc({ ok: null, busy: false, error: captureErrorText(r.locale, r.code) });
  };
  const d = q.data;
  const statusText = !d ? "" : d.status === "REVOKED" ? t("portal.verifyRevoked") : d.status === "INTEGRITY_FAILED" ? t("portal.verifyIntegrityFailed") : d.status === "SUPERSEDED" ? t("portal.verifySuperseded", { v: d.latestVersion }) : t("portal.verifyOk");
  return (
    <main id="main" className="mx-auto grid min-h-screen w-full max-w-md place-items-center p-4 sm:p-6">
      <Surface className="w-full min-w-0 space-y-3 p-4 text-center sm:p-6">
        <KiorlyBrandLockup height={34} className="flex flex-col items-center" />
        <h1 className="text-lg font-semibold">{t("portal.verifyTitle")}</h1>
        {!id ? (
          <form className="space-y-2 text-start" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) nav(`/verify/${encodeURIComponent(typed.trim())}`); }}>
            <label className="block text-sm font-medium" htmlFor="vcode">{t("portal.verifyCodeLabel")}</label>
            <input id="vcode" className="w-full rounded-md border px-3 py-2 font-mono uppercase" dir="ltr" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="XXXX-XXXX-XXXX-XXXX" />
            <p className="text-xs text-muted-foreground">{t("portal.verifyCodeHelp")}</p>
            <Button type="submit" disabled={!typed.trim()}>{t("portal.verifyCodeCheck")}</Button>
          </form>
        ) : q.isLoading ? <Skeleton className="h-24" /> : q.isError ? <EmptyState tone="error" title={err?.status === 429 ? t("portal.verifyDocRateLimited") : t("portal.verifyCodeInvalid")} /> : (
          <>
            <Badge tone={STATUS_TONE[d.status] ?? "warn"} className="h-auto max-w-full whitespace-normal py-1 text-center text-sm" role="status">{statusText}</Badge>
            <dl className="space-y-1 text-sm"><div><dt className="inline text-muted-foreground">{t("portal.lab")}: </dt><dd className="inline font-medium" dir="auto">{d.lab}</dd></div><div><dt className="inline text-muted-foreground">{t("order.version")}: </dt><dd className="inline font-medium">{d.version}</dd></div></dl>
            <p className="text-xs text-muted-foreground">{t(`portal.verifyAssurance_${d.assurance}`)}</p>
            {d.integrity === "KEY_UNAVAILABLE" ? <p className="text-xs text-muted-foreground">{t("portal.verifyKeyUnavailable")}</p> : null}
            {!legacy && d.status !== "REVOKED" ? (
              <div className="space-y-1 border-t pt-3 text-start">
                <p className="text-sm font-medium">{t("portal.verifyDocTitle")}</p>
                <p className="text-xs text-muted-foreground">{t("portal.verifyDocHelp")}</p>
                <Button variant="outline" size="sm" disabled={doc.busy} aria-label={`${chooseLabel}: ${t("portal.verifyDocTitle")}`} data-testid="verify-copy-pick" onClick={() => void pickCopy()}>{chooseLabel}</Button>
                {doc.ok === true ? <Badge tone="ok" role="status">{t("portal.verifyDocMatch")}</Badge> : null}
                {doc.ok === false ? <Badge tone="crit" role="alert">{t("portal.verifyDocMismatch")}</Badge> : null}
                {doc.error ? <p className="text-xs text-destructive" role="alert">{doc.error}</p> : null}
              </div>
            ) : null}
            <p className="text-xs text-muted-foreground">{t("portal.verifyNote")}</p>
          </>
        )}
      </Surface>
    </main>
  );
}
