import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "@/lib/api";
import { Button, Field, Input } from "@/components/ui";
import { ErrorNote } from "@/components/common";

/** Finds one order by number or patient search and returns the full order; used where an action needs an order but the screen has no order list. */
export function OrderPicker({ onPick, label }: { onPick: (order: any) => void; label?: string }) {
  const { t } = useTranslation();
  const [s, setS] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setErr(null); setBusy(true);
    try {
      const list = await api<any>(`/orders?${new URLSearchParams({ search: s.trim(), limit: "1" })}`);
      const hit = (list.items ?? list.rows ?? list)[0];
      if (!hit) { setErr({ none: true }); return; }
      onPick(await api<any>(`/orders/${hit.id}`));
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-1">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (s.trim()) void go(); }}>
        <Field label={label ?? t("lx.net.findOrder")} hint={t("lx.net.findOrderHint")}><Input value={s} onChange={(e) => setS(e.target.value)} /></Field>
        <Button type="submit" variant="outline" disabled={!s.trim() || busy}>{t("lx.net.find")}</Button>
      </form>
      {err ? ((err as any).none ? <p role="alert" className="text-sm text-muted-foreground">{t("lx.net.orderNone")}</p> : <ErrorNote error={err} />) : null}
    </div>
  );
}
