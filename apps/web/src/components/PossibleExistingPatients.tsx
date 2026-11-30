import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "@/lib/api";
import { Badge, type Tone } from "@/components/ui";
import { identityMatchBody, type IdentityForm, type IdentityMatchResponse, type IdentityOutcome } from "@/lib/identity-match";

const TONE: Record<IdentityOutcome, Tone> = { VERIFIED_EXISTING: "ok", POSSIBLE_MATCH: "warn", CONFLICT: "crit", NO_MATCH: "muted", INSUFFICIENT_INFO: "muted" };
const SHOWN = ["nationalId", "mobile", "name", "dob", "sex"];

/** "Possible existing patients": debounced lookup while the registration form is filled. Identifiers arrive masked from the server. */
export function PossibleExistingPatients({ form, onOpen }: { form: IdentityForm; onOpen?: (id: string) => void }) {
  const { t } = useTranslation();
  const body = identityMatchBody(form);
  const key = body ? JSON.stringify(body) : "";
  const [debounced, setDebounced] = useState("");
  useEffect(() => { const h = setTimeout(() => setDebounced(key), 400); return () => clearTimeout(h); }, [key]);
  const q = useQuery({ queryKey: ["patient-identity-match", debounced], queryFn: () => api<IdentityMatchResponse>("/patients/identity/match", { body: JSON.parse(debounced) }), enabled: !!debounced && debounced === key, staleTime: 15_000 });
  const rows = q.data?.candidates ?? [];
  if (!debounced || !rows.length) return null;
  return (
    <section aria-live="polite" aria-label={t("pat.pe.title")} className="rounded-xl border border-[hsl(var(--warning)/0.4)] bg-[hsl(var(--warning)/0.1)] p-3 text-sm sm:col-span-2">
      <p className="font-medium">{t("pat.pe.title")}</p>
      <p className="mb-2 text-xs text-muted-foreground">{t("pat.pe.hint")}</p>
      <ul className="space-y-2">
        {rows.slice(0, 5).map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border/60 p-2">
            <span className="font-medium" dir="auto">{c.masked.name ?? "-"}</span>
            <span className="font-mono text-xs text-muted-foreground" dir="ltr">{c.mrn ?? ""} {c.masked.phone ?? ""} {c.masked.nationalId ?? ""}</span>
            <Badge tone={TONE[c.outcome]}>{t(`pat.pe.outcome.${c.outcome}`)}</Badge>
            <span className="flex flex-wrap gap-1">{c.reasons.filter((r) => SHOWN.includes(r.attribute) && (r.result === "agree" || r.result === "disagree")).map((r) => <span key={r.attribute} className={`rounded-full border px-1.5 py-0.5 text-[11px] ${r.result === "agree" ? "border-border text-foreground" : "border-border text-muted-foreground line-through"}`}>{t(`pat.pe.attr.${r.attribute}`)}</span>)}</span>
            {onOpen && <button type="button" className="ms-auto text-xs font-medium underline underline-offset-2" onClick={() => onOpen(c.id)}>{t("pat.pe.open")}</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
