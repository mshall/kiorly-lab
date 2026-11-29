import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { dt } from "@/lib/format";
import { Badge, Button, Field, Input, Modal, Select, Table, Tabs, Td, Textarea } from "@/components/ui";
import { ErrorNote, PageHeader } from "@/components/common";
import { Confirm, Note, Pill, QState, call, put, useAct, useFields, useGet } from "./lx";

/** L-P0-4 (ADR-081): analyzer gateway credentials, the device compatibility registry (a status that never overstates), and the queue of analyzer results that matched no specimen. */
export function DevicesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const tabs = [
    ...(can("instruments.manage") ? [{ id: "gateways", label: t("lx.dev.gateways") }] : []),
    { id: "models", label: t("lx.dev.models") },
    ...(can("analyzers.ingest") ? [{ id: "unmatched", label: t("lx.dev.unmatched") }] : []),
  ];
  const [tab, setTab] = useState(tabs[0]!.id);
  return (
    <>
      <PageHeader title={t("lx.dev.title")} sub={t("lx.dev.sub")} />
      <div className="mb-4"><Note testId="device-honesty">{t("lx.dev.honesty")}</Note></div>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === "gateways" ? <Gateways /> : tab === "models" ? <Models /> : <Unmatched />}
    </>
  );
}

function Gateways() {
  const { t, i18n } = useTranslation();
  const { me } = useAuth();
  const q = useGet<any[]>(["gateways"], "/analyzers/gateways");
  const [add, setAdd] = useState(false);
  const [rot, setRot] = useState<any>(null);
  const [rev, setRev] = useState<any>(null);
  const [secret, setSecret] = useState<{ name: string; key: string } | null>(null);
  const revoke = useAct((id: string) => call(`/analyzers/gateways/${id}/revoke`), { done: () => setRev(null), okKey: "lx.dev.revoked" });
  return (
    <div className="space-y-3">
      <Button onClick={() => setAdd(true)}>{t("lx.dev.addGateway")}</Button>
      <QState q={q} empty={t("lx.dev.noGateways")}>
        {(rows) => (
          <Table head={[t("lx.dev.gwName"), t("lx.dev.site"), t("lx.dev.keyPrefix"), t("common.status"), t("lx.dev.expires"), t("lx.dev.lastSeen"), ""]}>
            {rows.map((g) => (
              <tr key={g.id} data-testid="gateway-row">
                <Td className="font-medium">{g.name}</Td><Td>{me?.labs.find((l) => l.id === g.labId)?.name ?? g.labId}</Td><Td className="font-mono text-xs" dir="ltr">{g.keyPrefix}…</Td>
                <Td><Pill value={g.status === "ACTIVE" && g.expired ? "EXPIRED" : g.status} /></Td>
                <Td>{g.status === "REVOKED" ? "-" : g.expired ? <Badge tone="crit">{t("lx.dev.expired")}</Badge> : <span className={g.expiresInDays <= 14 ? "font-semibold text-[hsl(var(--warning))]" : ""}>{t("lx.dev.inDays", { n: g.expiresInDays })}</span>}{g.previousKeyValidUntil && new Date(g.previousKeyValidUntil) > new Date() ? <div className="text-xs text-muted-foreground">{t("lx.dev.graceUntil", { at: dt(g.previousKeyValidUntil, i18n.language) })}</div> : null}</Td>
                <Td>{g.lastSeenAt ? dt(g.lastSeenAt, i18n.language) : t("lx.dev.neverSeen")}</Td>
                <Td className="text-end">{g.status === "ACTIVE" ? <span className="inline-flex flex-wrap justify-end gap-1.5"><Button size="sm" variant="outline" onClick={() => setRot(g)}>{t("lx.dev.rotate")}</Button><Button size="sm" variant="outline" onClick={() => setRev(g)}>{t("lx.dev.revoke")}</Button></span> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      {add ? <GatewayForm onClose={() => setAdd(false)} onKey={setSecret} /> : null}
      {rot ? <RotateForm g={rot} onClose={() => setRot(null)} onKey={setSecret} /> : null}
      <Confirm open={Boolean(rev)} onClose={() => setRev(null)} danger title={t("lx.dev.revokeTitle", { name: rev?.name })} body={t("lx.dev.revokeBody")} confirmLabel={t("lx.dev.revoke")} pending={revoke.isPending} error={revoke.error} onConfirm={() => rev && revoke.mutate(rev.id)} />
      <Modal open={Boolean(secret)} onClose={() => setSecret(null)} title={t("lx.dev.keyTitle")}>
        {secret ? <div className="space-y-3 text-sm" data-testid="gateway-key-box"><Note tone="warn">{t("lx.dev.keyOnce")}</Note><p className="font-medium">{secret.name}</p><code dir="ltr" className="block break-all rounded-md bg-muted px-3 py-2 text-xs" data-testid="gateway-key">{secret.key}</code><div className="flex justify-end gap-2"><Button variant="outline" onClick={() => void navigator.clipboard?.writeText(secret.key)}>{t("lx.dev.copy")}</Button><Button onClick={() => setSecret(null)}>{t("lx.dev.savedKey")}</Button></div></div> : null}
      </Modal>
    </div>
  );
}

function GatewayForm({ onClose, onKey }: { onClose: () => void; onKey: (v: { name: string; key: string }) => void }) {
  const { t } = useTranslation();
  const { me } = useAuth();
  const x = useFields({ labId: me?.labs[0]?.id ?? "", name: "" });
  const save = useAct(() => call("/analyzers/gateways", { labId: x.f.labId, name: x.f.name }), { done: (r) => { onKey({ name: r.name, key: r.key }); onClose(); }, okKey: "lx.dev.created" });
  return (
    <Modal open onClose={onClose} title={t("lx.dev.addGateway")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["name", "labId"]).length) save.mutate(); }}>
        <Field label={t("lx.dev.site")}><Select value={x.f.labId} onChange={x.set("labId")}>{me?.labs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
        <Field label={t("lx.dev.gwName")} error={x.err("name", true, t("lx.required"))}><Input value={x.f.name} onChange={x.set("name")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("lx.dev.addGateway")}</Button></div>
      </form>
    </Modal>
  );
}

function RotateForm({ g, onClose, onKey }: { g: any; onClose: () => void; onKey: (v: { name: string; key: string }) => void }) {
  const { t } = useTranslation();
  const x = useFields({ graceMinutes: "60" });
  const save = useAct(() => call(`/analyzers/gateways/${g.id}/rotate`, { graceMinutes: Number(x.f.graceMinutes) }), { done: (r) => { onKey({ name: r.name, key: r.key }); onClose(); }, okKey: "lx.dev.rotated" });
  return (
    <Modal open onClose={onClose} title={t("lx.dev.rotateTitle", { name: g.name })}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <p className="text-sm">{t("lx.dev.rotateBody")}</p>
        <Field label={t("lx.dev.grace")} hint={t("lx.dev.graceHint")}><Input type="number" min={0} max={1440} value={x.f.graceMinutes} onChange={x.set("graceMinutes")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("lx.dev.rotate")}</Button></div>
      </form>
    </Modal>
  );
}

/** Validation status badge. UNREGISTERED and SIMULATED never read as validated; only the registry's own status and label are shown. */
export function ValidationBadge({ status, label }: { status: string; label?: string }) {
  const { t } = useTranslation();
  return <span className="inline-flex flex-wrap items-center gap-1.5" data-testid="validation-badge" data-status={status}><Pill value={status} /><span className="text-xs text-muted-foreground">{label ?? t(`lx.dev.valLabel.${status}`, { defaultValue: "" })}</span></span>;
}

function Models() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const q = useGet<any[]>(["device-models"], "/analyzers/device-models");
  const inst = useGet<any[]>(["instruments"], "/instruments", can("qc.read"));
  const [add, setAdd] = useState(false);
  const [st, setSt] = useState<any>(null);
  const [assign, setAssign] = useState<any>(null);
  return (
    <div className="space-y-4">
      {can("instruments.manage") ? <Button onClick={() => setAdd(true)}>{t("lx.dev.addModel")}</Button> : null}
      <QState q={q} empty={t("lx.dev.noModels")}>
        {(rows) => (
          <Table head={[t("lx.dev.manufacturer"), t("lx.dev.model"), t("lx.dev.protocol"), t("lx.dev.validation"), t("lx.dev.evidence"), ""]}>
            {rows.map((m) => (
              <tr key={m.id} data-testid="model-row">
                <Td>{m.manufacturer}</Td><Td className="font-medium">{m.model}</Td><Td>{m.protocol}</Td><Td><ValidationBadge status={m.validationStatus} label={m.statusLabel} /></Td><Td className="max-w-48 truncate" title={m.evidenceRef ?? ""}>{m.evidenceRef ?? "-"}</Td>
                <Td className="text-end">{can("settings.manage") ? <Button size="sm" variant="outline" onClick={() => setSt(m)}>{t("lx.dev.changeStatus")}</Button> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      <h3 className="text-sm font-semibold">{t("lx.dev.instruments")}</h3>
      <QState q={inst} empty={t("lx.dev.noInstruments")}>
        {(rows) => <Table head={[t("lx.dev.instrument"), t("lx.dev.validation"), ""]}>{rows.map((i) => <InstrumentRow key={i.id} i={i} onAssign={() => setAssign(i)} />)}</Table>}
      </QState>
      {add ? <ModelForm onClose={() => setAdd(false)} /> : null}
      {st ? <StatusForm m={st} onClose={() => setSt(null)} /> : null}
      {assign ? <AssignForm i={assign} models={q.data ?? []} onClose={() => setAssign(null)} /> : null}
    </div>
  );
}

function InstrumentRow({ i, onAssign }: { i: any; onAssign: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const v = useGet<any>(["inst-validation", i.id], `/analyzers/instruments/${i.id}/validation`);
  return (
    <tr data-testid="instrument-row"><Td className="font-medium">{i.name}</Td><Td>{v.isLoading ? "…" : v.isError ? <ErrorNote error={v.error} /> : <ValidationBadge status={v.data.validationStatus} label={v.data.statusLabel} />}</Td><Td className="text-end">{can("instruments.manage") ? <Button size="sm" variant="outline" onClick={onAssign}>{t("lx.dev.assignModel")}</Button> : null}</Td></tr>
  );
}

function ModelForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ manufacturer: "", model: "", protocol: "ASTM_E1394", notes: "" });
  const save = useAct(() => call("/analyzers/device-models", { manufacturer: x.f.manufacturer, model: x.f.model, protocol: x.f.protocol, notes: x.f.notes || undefined }), { done: onClose });
  const r = t("lx.required");
  return (
    <Modal open onClose={onClose} title={t("lx.dev.addModel")}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!x.missing(["manufacturer", "model"]).length) save.mutate(); }}>
        <Note>{t("lx.dev.startsSimulated")}</Note>
        <Field label={t("lx.dev.manufacturer")} error={x.err("manufacturer", true, r)}><Input value={x.f.manufacturer} onChange={x.set("manufacturer")} /></Field>
        <Field label={t("lx.dev.model")} error={x.err("model", true, r)}><Input value={x.f.model} onChange={x.set("model")} /></Field>
        <Field label={t("lx.dev.protocol")}><Select value={x.f.protocol} onChange={x.set("protocol")}><option value="ASTM_E1394">ASTM E1394</option><option value="HL7_V2">HL7 v2</option></Select></Field>
        <Field label={t("lx.note")}><Textarea rows={2} value={x.f.notes} onChange={x.set("notes")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div>
      </form>
    </Modal>
  );
}

function StatusForm({ m, onClose }: { m: any; onClose: () => void }) {
  const { t } = useTranslation();
  const x = useFields({ status: m.validationStatus, evidenceRef: m.evidenceRef ?? "", note: "" });
  const save = useAct(() => put(`/analyzers/device-models/${m.id}/status`, { status: x.f.status, evidenceRef: x.f.evidenceRef || undefined, note: x.f.note || undefined }), { done: onClose });
  const raising = x.f.status !== "SIMULATED" && x.f.status !== m.validationStatus;
  return (
    <Modal open onClose={onClose} title={`${t("lx.dev.changeStatus")} · ${m.model}`}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (raising && !x.f.evidenceRef.trim()) { x.missing(["evidenceRef"]); return; } save.mutate(); }}>
        <Note tone="warn">{t("lx.dev.statusWarn")}</Note>
        <Field label={t("lx.dev.validation")}><Select value={x.f.status} onChange={x.set("status")}>{["SIMULATED", "PROTOCOL_TESTED", "HARDWARE_VALIDATED"].map((s) => <option key={s} value={s}>{t(`lx.st.${s}`)}</option>)}</Select></Field>
        <p className="text-xs text-muted-foreground">{t(`lx.dev.valLabel.${x.f.status}`)}</p>
        <Field label={t("lx.dev.evidence")} hint={t("lx.dev.evidenceHint")} error={raising ? x.err("evidenceRef", true, t("lx.required")) : undefined}><Input value={x.f.evidenceRef} onChange={x.set("evidenceRef")} /></Field>
        <Field label={t("lx.note")} hint={t("lx.dev.lowerNote")}><Input value={x.f.note} onChange={x.set("note")} /></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div>
      </form>
    </Modal>
  );
}

function AssignForm({ i, models, onClose }: { i: any; models: any[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [id, setId] = useState("");
  const save = useAct(() => put(`/analyzers/instruments/${i.id}/device-model`, { deviceModelId: id }), { done: onClose });
  return (
    <Modal open onClose={onClose} title={`${t("lx.dev.assignModel")} · ${i.name}`}>
      <div className="space-y-3">
        <Field label={t("lx.dev.model")}><Select value={id} onChange={(e) => setId(e.target.value)}><option value="">-</option>{models.map((m) => <option key={m.id} value={m.id}>{m.manufacturer} {m.model} · {t(`lx.st.${m.validationStatus}`)}</option>)}</Select></Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button disabled={!id || save.isPending} onClick={() => save.mutate()}>{t("common.save")}</Button></div>
      </div>
    </Modal>
  );
}

function Unmatched() {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState("OPEN");
  const q = useGet<any[]>(["unmatched", status], `/analyzers/unmatched${status ? `?status=${status}` : ""}`);
  const [assign, setAssign] = useState<any>(null);
  const [dismiss, setDismiss] = useState<any>(null);
  const [spec, setSpec] = useState("");
  const asg = useAct(() => call(`/analyzers/unmatched/${assign.id}/assign`, { specimenId: spec.trim() }), { done: () => { setAssign(null); setSpec(""); }, okKey: "lx.dev.assigned" });
  const dis = useAct((v: { id: string; reason: string }) => call(`/analyzers/unmatched/${v.id}/dismiss`, { reason: v.reason }), { done: () => setDismiss(null), okKey: "lx.dev.dismissed" });
  return (
    <div className="space-y-3">
      <Note>{t("lx.dev.unmatchedNote")}</Note>
      <Field label={t("common.status")} className="max-w-xs"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="OPEN">{t("lx.st.OPEN")}</option><option value="">{t("lx.all")}</option></Select></Field>
      <QState q={q} empty={t("lx.dev.noUnmatched")}>
        {(rows) => (
          <Table head={[t("lx.dev.barcode"), t("lx.pol.testCode"), t("lx.net.value"), t("common.status"), t("lx.cf.when"), ""]}>
            {rows.map((u) => (
              <tr key={u.id} data-testid="unmatched-row">
                <Td className="font-mono text-xs" dir="ltr">{u.specimenBarcode}</Td><Td>{u.testCode}</Td><Td className="tabular-nums">{u.valueNumeric ?? u.valueText ?? "-"} {u.unit ?? ""}</Td><Td><Pill value={u.status} /></Td><Td>{dt(u.createdAt, i18n.language)}</Td>
                <Td className="text-end">{u.status === "OPEN" ? <span className="inline-flex gap-1.5"><Button size="sm" onClick={() => setAssign(u)}>{t("lx.dev.assign")}</Button><Button size="sm" variant="outline" onClick={() => setDismiss(u)}>{t("lx.dev.dismiss")}</Button></span> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </QState>
      <Modal open={Boolean(assign)} onClose={() => setAssign(null)} title={t("lx.dev.assign")}>
        <div className="space-y-3 text-sm">
          <Note tone="warn">{t("lx.dev.assignWarn")}</Note>
          <Field label={t("lx.dev.specimenId")} hint={t("lx.dev.specimenIdHint")}><Input value={spec} onChange={(e) => setSpec(e.target.value)} /></Field>
          <ErrorNote error={asg.error} />
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setAssign(null)}>{t("common.cancel")}</Button><Button disabled={!spec.trim() || asg.isPending} onClick={() => asg.mutate()}>{t("lx.dev.assign")}</Button></div>
        </div>
      </Modal>
      <Confirm open={Boolean(dismiss)} onClose={() => setDismiss(null)} danger title={t("lx.dev.dismissTitle")} body={t("lx.dev.dismissBody")} reason={t("lx.dev.dismissReason")} confirmLabel={t("lx.dev.dismiss")} pending={dis.isPending} error={dis.error} onConfirm={(r) => dismiss && dis.mutate({ id: dismiss.id, reason: r })} />
    </div>
  );
}
