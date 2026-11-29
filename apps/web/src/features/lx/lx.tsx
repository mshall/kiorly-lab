import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "@/lib/api";
import { Badge, Button, Empty, Modal, Spinner, Textarea, useToast, type Tone } from "@/components/ui";
import { ErrorNote } from "@/components/common";

/** Shared pieces of the Lab programme screens (stage 2 web): loading / empty / error states, mutation + confirmation helpers, honest status pills. */

export const useGet = <T = any,>(key: (string | number | boolean | null | undefined)[], path: string, enabled = true): UseQueryResult<T> => useQuery({ queryKey: ["lx", ...key], queryFn: () => api<T>(path), enabled, retry: false });

/** Loading, error (with retry) and empty states in one place; renders children only with data. */
export function QState<T>({ q, empty, isEmpty, children }: { q: UseQueryResult<T>; empty?: string; isEmpty?: (d: T) => boolean; children: (d: T) => ReactNode }) {
  const { t } = useTranslation();
  if (q.isLoading) return <div role="status" aria-live="polite" className="py-6"><Spinner /><span className="sr-only">{t("lx.loading")}</span></div>;
  if (q.isError) return <div className="space-y-2"><ErrorNote error={q.error} /><Button size="sm" variant="outline" onClick={() => void q.refetch()}>{t("lx.retry")}</Button></div>;
  const d = q.data as T;
  if (d == null || (Array.isArray(d) ? d.length === 0 : false) || isEmpty?.(d)) return <Empty>{empty ?? t("lx.none")}</Empty>;
  return <>{children(d)}</>;
}

/** A mutation that refreshes every Lab programme query and says what happened. */
export function useAct<V = void, R = any>(fn: (v: V) => Promise<R>, opts: { done?: (r: R) => void; okKey?: string } = {}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { t } = useTranslation();
  return useMutation({ mutationFn: fn, onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ["lx"] }); toast(t(opts.okKey ?? "lx.saved")); opts.done?.(r); } });
}

export const call = (path: string, body?: unknown, method?: string) => api(path, { method: method ?? (body === undefined ? "POST" : "POST"), body: body ?? {} });
export const put = (path: string, body: unknown) => api(path, { method: "PUT", body });

/** Confirmation dialog for high-risk actions; an optional reason is required when `reason` is set. */
export function Confirm({ open, onClose, title, body, confirmLabel, danger, reason, onConfirm, pending, error }: { open: boolean; onClose: () => void; title: string; body: ReactNode; confirmLabel: string; danger?: boolean; reason?: string; onConfirm: (reason: string) => void; pending?: boolean; error?: unknown }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const blocked = Boolean(reason) && text.trim().length < 3;
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="space-y-3 text-sm">
        <div>{body}</div>
        {reason ? <label className="block"><span className="mb-1 block text-xs font-medium text-muted-foreground">{reason}</span><Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={blocked && text.length > 0} /></label> : null}
        <ErrorNote error={error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant={danger ? "destructive" : "default"} disabled={pending || blocked} onClick={() => onConfirm(text.trim())}>{confirmLabel}</Button>
        </div>
      </div>
    </Modal>
  );
}

const TONE: Record<string, Tone> = {
  VERIFIED: "ok", EVIDENCE_VERIFIED: "ok", ACTIVE: "ok", APPROVED: "ok", ACCEPTED: "ok", PAID: "ok", RESOLVED: "ok", CONFIRMED: "ok", CLOSED: "muted", RECEIVED: "ok", RETURNED: "ok", CREDITED: "ok", COMPETENT: "ok", AVAILABLE: "info", FULFILLED: "ok", REACHED: "ok", HARDWARE_VALIDATED: "ok",
  PENDING: "warn", UNDER_REVIEW: "info", PENDING_APPROVAL: "warn", INVITED: "info", SENT: "info", IN_TRANSIT: "info", REQUESTED: "warn", CLAIMED: "warn", ISSUED: "info", PARTIALLY_PAID: "warn", OPEN: "warn", SNOOZED: "muted", PLANNED: "info", IN_PROGRESS: "info", QUARANTINE: "warn", PROTOCOL_TESTED: "info", SIMULATED: "warn", LEFT_MESSAGE: "warn", MINOR: "warn", OBSERVATION: "info",
  REJECTED: "crit", REVOKED: "crit", SUSPENDED: "crit", EXPIRED: "crit", FAILED: "crit", DISPUTED: "crit", MAJOR: "crit", NOT_REACHED: "crit", NOT_YET_COMPETENT: "crit", DECLINED: "crit",
  DRAFT: "muted", CANCELLED: "muted", ENDED: "muted", SUPERSEDED: "muted", SUPERSEDED_RULE: "muted", VOID: "muted", WITHDRAWN: "muted", DEPLETED: "muted", NONE: "muted", NO_DATA: "muted", NOT_MEASURABLE_HERE: "muted", MEASURED: "ok",
};
/** Localised status pill; unknown values show as received (never a guessed meaning). */
export function Pill({ value }: { value: string | null | undefined }) {
  const { t } = useTranslation();
  if (!value) return null;
  return <Badge tone={TONE[value] ?? "muted"}>{t(`lx.st.${value}`, { defaultValue: value })}</Badge>;
}

/** Plain information box for honesty notes (mock labels, what is not claimed, safe-disable explanations). */
export function Note({ tone = "info", children, testId }: { tone?: "info" | "warn"; children: ReactNode; testId?: string }) {
  return <div data-testid={testId} role="note" className={`rounded-lg border px-3 py-2 text-sm ${tone === "warn" ? "border-[hsl(var(--warning)/0.4)] bg-[hsl(var(--warning)/0.1)]" : "border-border bg-muted/50 text-muted-foreground"}`}>{children}</div>;
}

export const toIso = (d: string): string | undefined => (d ? new Date(`${d}T00:00:00.000Z`).toISOString() : undefined);
export const csv = (s: string): string[] => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

/** Small controlled-form helper: values by name, plus a required-field check that returns the missing names. */
export function useFields<T extends Record<string, string>>(init: T) {
  const [f, setF] = useState<T>(init);
  const [shown, setShown] = useState(false);
  return {
    f,
    set: (k: keyof T) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value })),
    reset: () => { setF(init); setShown(false); },
    shown,
    missing: (names: (keyof T)[]) => { setShown(true); return names.filter((n) => !String(f[n]).trim()); },
    err: (k: keyof T, required: boolean, msg: string) => (shown && required && !String(f[k]).trim() ? msg : undefined),
  };
}

/** Staff picker: the staff list needs a permission some roles lack, so it falls back to typing the staff id. */
export function StaffSelect({ value, onChange, label, error, exclude }: { value: string; onChange: (v: string) => void; label: string; error?: string; exclude?: string }) {
  const q = useGet<any[]>(["staff-list"], "/staff");
  const lookup = useGet<any[]>(["staff-lookup"], "/staff/lookup", q.isError);
  const list = (q.data ?? lookup.data ?? []).filter((s) => s.id !== exclude && s.active !== false);
  const ok = q.isSuccess || lookup.isSuccess;
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>
      {ok ? <select className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm" value={value} onChange={(e) => onChange(e.target.value)}><option value="">-</option>{list.map((s) => <option key={s.id} value={s.id}>{s.displayName ?? s.name}</option>)}</select> : <input dir="ltr" className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm" value={value} onChange={(e) => onChange(e.target.value)} />}
      {error ? <p role="alert" className="mt-1 text-xs text-[hsl(var(--danger-text))]">{error}</p> : null}
    </label>
  );
}
