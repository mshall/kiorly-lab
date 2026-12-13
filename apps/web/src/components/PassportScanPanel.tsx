import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Camera, QrCode } from "lucide-react";
import { ApiError, api } from "@/lib/api";
import { Badge, Button, Field, Input } from "@/components/ui";
import { ErrorNote } from "@/components/common";
import { FIELD_LABEL_KEYS, extractToken, pollDelayMs, type PassportDraft, type PassportGranted, type PassportResponse } from "@/lib/kiorly-passport-scan";

type Detector = { detect(src: CanvasImageSource): Promise<Array<{ rawValue: string }>> };
type DetectorCtor = new (o: { formats: string[] }) => Detector;
const detectorCtor = (): DetectorCtor | null => (typeof window !== "undefined" ? ((window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector ?? null) : null);

const TONE = { VERIFIED_EXISTING: "ok", POSSIBLE_MATCH: "warn", CONFLICT: "crit", NO_MATCH: "muted", INSUFFICIENT_INFO: "muted" } as const;

/**
 * Provider-side Kiorly Passport scan: paste or camera-scan the patient's code, wait for the patient's approval, review candidates, then LINK or CREATE (staff decision, never automatic).
 * The code text is kept only in this component's state while the request is made; it is cleared as soon as the server has it.
 */
export function PassportScanPanel({ onCreate, onLinked }: { onCreate: (draft: PassportDraft, ref: string) => void; onLinked: (patientId: string) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [state, setState] = useState<PassportResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [camera, setCamera] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; if (timer.current) clearTimeout(timer.current); }; }, []);

  const handle = (r: PassportResponse) => {
    if (!alive.current) return;
    setState(r); setBusy(false);
    if (r.status === "PENDING_PATIENT_APPROVAL") timer.current = setTimeout(() => { void api<PassportResponse>(`/patients/identity/passport/approvals/${encodeURIComponent(r.approvalId)}`).then(handle).catch((e) => { setError(e); setState(null); }); }, pollDelayMs(r.pollAfterSeconds));
  };
  const start = (raw: string) => {
    const token = extractToken(raw);
    if (!token) { setError(new ApiError(400, "PASSPORT_TOKEN_INVALID", null)); return; }
    setError(null); setBusy(true); setState(null); setText("");
    void api<PassportResponse>("/patients/identity/passport/redeem", { body: { token } }).then(handle).catch((e) => { if (alive.current) { setError(e); setBusy(false); } });
  };

  useEffect(() => {
    if (!camera) return;
    const Ctor = detectorCtor(); let stop = false; let stream: MediaStream | null = null;
    void (async () => {
      try {
        if (!Ctor) return;
        const det = new Ctor({ formats: ["qr_code"] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        const v = videoRef.current; if (!v) return; v.srcObject = stream; await v.play();
        while (!stop) {
          const found = await det.detect(v).catch(() => []);
          const hit = found.map((f) => f.rawValue).find((x) => extractToken(x));
          if (hit) { setCamera(false); start(hit); return; }
          await new Promise((r) => setTimeout(r, 300));
        }
      } catch { setCamera(false); }
    })();
    return () => { stop = true; stream?.getTracks().forEach((x) => x.stop()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera]);

  const link = async (g: PassportGranted, patientId: string) => {
    setBusy(true); setError(null);
    try { await api("/patients/identity/passport/confirm", { body: { action: "LINK", kiorexPatientRef: g.kiorexPatientRef, patientId } }); onLinked(patientId); }
    catch (e) { setError(e); } finally { setBusy(false); }
  };

  if (!open) return <div className="sm:col-span-2"><Button type="button" variant="outline" onClick={() => setOpen(true)}><QrCode aria-hidden className="size-4" />{t("pat.passport.open")}</Button></div>;
  const g = state?.status === "GRANTED" ? state : null;
  return (
    <section aria-label={t("pat.passport.title")} className="space-y-3 rounded-xl border border-border bg-muted/40 p-3 text-sm sm:col-span-2">
      <div className="flex items-center justify-between gap-2"><p className="font-medium">{t("pat.passport.title")}</p><Button type="button" size="sm" variant="outline" onClick={() => { setOpen(false); setState(null); setError(null); }}>{t("pat.passport.close")}</Button></div>
      <p className="text-xs text-muted-foreground">{t("pat.passport.hint")}</p>
      {!state && (
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("pat.passport.token")} hint={t("pat.passport.tokenHint")} className="min-w-64 flex-1"><Input dir="ltr" autoComplete="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); start(text); } }} /></Field>
          <Button type="button" disabled={busy || !text.trim()} onClick={() => start(text)}>{t("pat.passport.start")}</Button>
          {detectorCtor() && <Button type="button" variant="outline" onClick={() => setCamera((c) => !c)}><Camera aria-hidden className="size-4" />{t("pat.passport.camera")}</Button>}
        </div>
      )}
      {camera && <video ref={videoRef} muted playsInline aria-label={t("pat.passport.camera")} className="max-h-56 rounded-lg border border-border" />}
      {!detectorCtor() && !state && <p className="text-xs text-muted-foreground">{t("pat.passport.cameraOff")}</p>}
      <div aria-live="polite">
        {state?.status === "PENDING_PATIENT_APPROVAL" && <p className="font-medium">{t("pat.passport.waiting")}</p>}
        {state && state.status !== "PENDING_PATIENT_APPROVAL" && state.status !== "GRANTED" && <p className="font-medium text-[hsl(var(--danger-text))]">{t(`pat.passport.ended.${state.status}`)}</p>}
      </div>
      {g && (
        <div className="space-y-3">
          <p><span className="font-medium">{t("pat.passport.granted")}: </span>{g.grantedFields.map((f) => <Badge key={f} tone="ok">{t(FIELD_LABEL_KEYS[f] ?? f)}</Badge>)} {g.notGrantedFields.length > 0 && <><span className="ms-2 font-medium">{t("pat.passport.notGranted")}: </span>{g.notGrantedFields.map((f) => <Badge key={f} tone="muted">{t(FIELD_LABEL_KEYS[f] ?? f)}</Badge>)}</>}</p>
          {g.subjectKind === "DEPENDANT" && <p className="text-xs"><Badge tone="info">{t("pat.passport.dependant")}</Badge> {g.contactIsGuardian && t("pat.passport.guardian")}</p>}
          <p className="font-medium">{t("pat.passport.candidates")}</p>
          {!g.match.candidates.length ? <p className="text-muted-foreground">{t("pat.passport.none")}</p> : (
            <ul className="space-y-2">
              {g.match.candidates.slice(0, 5).map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border/60 bg-card/60 p-2">
                  <span className="font-medium" dir="auto">{c.masked.name ?? "—"}</span>
                  <span className="font-mono text-xs text-muted-foreground" dir="ltr">{c.mrn ?? ""} {c.masked.phone ?? ""} {c.masked.nationalId ?? ""}</span>
                  <Badge tone={TONE[c.outcome]}>{t(`pat.pe.outcome.${c.outcome}`)}</Badge>
                  {g.linkedPatientId === c.id && <Badge tone="ok">{t("pat.passport.linked")}</Badge>}
                  <span className="flex flex-wrap gap-1">{c.reasons.filter((r) => r.result === "agree" || r.result === "disagree").map((r) => <span key={r.attribute} className="text-xs text-muted-foreground">{t(`pat.pe.attr.${r.attribute}`, { defaultValue: r.attribute })}: {r.result === "agree" ? "✓" : "✗"}</span>)}</span>
                  {g.linkedPatientId !== c.id && <Button type="button" size="sm" variant="outline" className="ms-auto" disabled={busy} onClick={() => void link(g, c.id)}>{t("pat.passport.link")}</Button>}
                  {g.linkedPatientId === c.id && <Button type="button" size="sm" variant="outline" className="ms-auto" onClick={() => onLinked(c.id)}>{t("pat.pe.open")}</Button>}
                </li>
              ))}
            </ul>
          )}
          {g.draft && !g.linkedPatientId && <Button type="button" onClick={() => { onCreate(g.draft!, g.kiorexPatientRef); setOpen(false); }}>{t("pat.passport.create")}</Button>}
          <p className="text-xs text-muted-foreground">{t("pat.passport.never")}</p>
        </div>
      )}
      <ErrorNote error={error} />
    </section>
  );
}
