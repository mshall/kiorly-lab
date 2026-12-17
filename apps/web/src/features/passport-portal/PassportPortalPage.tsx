import QRCode from "qrcode";
import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { asPortalLocale, formatPrice, isRtl, LOCALE_LABEL, PORTAL_LOCALES, PORTAL_STRINGS, safeColor, safeLogoSrc, telHref, type PortalLocale } from "./portal-strings";

interface PublicPortal {
  slug: string; displayName: string;
  brand: { primaryColor: string; logo: string | null; poweredByKiorly: boolean };
  services: { name: string; price: { minor: number; currency: string } | null }[];
  hours: string | null; directions: string | null; contact: string | null;
}

const setRobots = (content: string) => {
  let m = document.querySelector('meta[name="robots"]');
  if (!m) { m = document.createElement("meta"); m.setAttribute("name", "robots"); document.head.appendChild(m); }
  m.setAttribute("content", content);
};

/** Public branded laboratory page at /p/:slug. No login, no patient data, nothing private: only the published projection the API returns (a draft, an unpublished page, flag OFF and an unknown slug are the same "not available"). Plain fetch: no staff token is ever sent. */
export function PassportPortalPage() {
  const { slug = "" } = useParams();
  const [locale, setLocale] = useState<PortalLocale>(() => asPortalLocale(typeof navigator === "undefined" ? "en" : navigator.language));
  const [qr, setQr] = useState<string | null>(null);
  const [state, setState] = useState<{ kind: "loading" } | { kind: "missing" } | { kind: "ok"; data: PublicPortal }>({ kind: "loading" });
  const s = PORTAL_STRINGS[locale];

  useEffect(() => {
    let live = true;
    (slug ? fetch(`/api/v1/public/portal/${encodeURIComponent(slug)}`, { credentials: "omit", referrerPolicy: "no-referrer" })
      .then((r) => (r.ok ? (r.json() as Promise<PublicPortal>) : null)) : Promise.resolve(null))
      .then((d) => { if (live) setState(d ? { kind: "ok", data: d } : { kind: "missing" }); })
      .catch(() => { if (live) setState({ kind: "missing" }); });
    return () => { live = false; };
  }, [slug]);

  useEffect(() => { document.documentElement.lang = locale; document.documentElement.dir = isRtl(locale) ? "rtl" : "ltr"; }, [locale]);
  useEffect(() => { setRobots(state.kind === "ok" ? "index,follow" : "noindex,nofollow"); }, [state.kind]);
  useEffect(() => {
    if (state.kind !== "ok") return;
    void QRCode.toDataURL(`${window.location.origin}/p/${encodeURIComponent(state.data.slug)}?s=qr`, { margin: 2, width: 240 }).then(setQr).catch(() => setQr(null));
  }, [state]);

  const shell = (body: ReactNode, color = "#4338CA") => (
    <div className="mx-auto min-h-dvh max-w-2xl bg-white px-4 py-6 text-slate-900 sm:py-10" data-testid="passport-portal-page" dir={isRtl(locale) ? "rtl" : "ltr"}>
      <a href="#portal-main" className="sr-only focus:not-sr-only focus:underline">{s.skip}</a>
      <div className="mb-4 flex justify-end gap-1 print:hidden" role="group" aria-label={s.language}>
        {PORTAL_LOCALES.map((l) => (
          <button key={l} type="button" lang={l} aria-pressed={l === locale} onClick={() => setLocale(l)}
            className="min-h-11 min-w-11 rounded-md border px-3 text-sm" style={l === locale ? { background: color, color: "#fff", borderColor: color } : undefined}>{LOCALE_LABEL[l]}</button>
        ))}
      </div>
      <main id="portal-main">{body}</main>
    </div>
  );

  if (state.kind === "loading") return shell(<p role="status" className="text-center text-sm text-slate-600">{s.loading}</p>);
  if (state.kind === "missing") return shell(<p role="status" className="py-16 text-center text-base">{s.notFound}</p>);

  const p = state.data;
  const color = safeColor(p.brand.primaryColor);
  const logo = safeLogoSrc(p.brand.logo);
  const tel = telHref(p.contact);
  return shell(
    <article className="space-y-6">
      <header className="flex items-center gap-3 border-b-4 pb-4" style={{ borderColor: color }}>
        {logo ? <img src={logo} alt="" className="h-14 w-14 rounded-md object-contain" referrerPolicy="no-referrer" /> : null}
        <h1 className="text-2xl font-semibold" style={{ color }}>{p.displayName}</h1>
      </header>
      {p.services.length > 0 && (
        <section aria-labelledby="pp-services">
          <h2 id="pp-services" className="mb-2 text-lg font-medium">{s.services}</h2>
          <ul className="divide-y rounded-md border">
            {p.services.map((x) => (
              <li key={x.name} className="flex items-center justify-between gap-3 px-3 py-3">
                <span>{x.name}</span>
                <span className="text-sm text-slate-600">{x.price ? formatPrice(x.price.minor, x.price.currency, locale) : s.priceOnRequest}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {p.hours && <section aria-labelledby="pp-hours"><h2 id="pp-hours" className="mb-1 text-lg font-medium">{s.hours}</h2><p className="whitespace-pre-line">{p.hours}</p></section>}
      {p.directions && <section aria-labelledby="pp-dir"><h2 id="pp-dir" className="mb-1 text-lg font-medium">{s.directions}</h2><p className="whitespace-pre-line">{p.directions}</p></section>}
      {p.contact && (
        <section aria-labelledby="pp-contact">
          <h2 id="pp-contact" className="mb-1 text-lg font-medium">{s.contact}</h2>
          {tel ? <a href={tel} className="inline-flex min-h-11 items-center rounded-md px-4 text-white" style={{ background: color }}>{s.call}: {p.contact}</a> : <p>{p.contact}</p>}
        </section>
      )}
      {qr && (
        <section className="print:break-inside-avoid" aria-label={s.qrTitle}>
          <img src={qr} alt={s.qrTitle} width={240} height={240} className="mx-auto" />
          <p className="text-center text-sm">{s.qrTitle}</p>
          <button type="button" className="mx-auto mt-2 block min-h-11 rounded-md border px-4 text-sm print:hidden" onClick={() => window.print()}>{s.print}</button>
        </section>
      )}
      {p.brand.poweredByKiorly && <footer className="pt-4 text-center text-xs text-slate-600">{s.poweredBy}</footer>}
    </article>,
    color,
  );
}
