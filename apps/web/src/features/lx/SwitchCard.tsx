import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { Badge, Button, Card } from "@/components/ui";
import { ErrorNote } from "@/components/common";
import { Confirm, Note, put, useAct, useGet } from "./lx";

export type SwitchKind = "fhir" | "chain";
export const SWITCH_PATH: Record<SwitchKind, string> = { fhir: "/fhir-export/settings", chain: "/chain-management/settings" };
export const switchKey = (k: SwitchKind) => ["switch", k];

/** The per-organisation switch (default OFF) of a module: shows the state to everyone, lets people with settings.manage change it after a confirmation. Turning it off deletes nothing. */
export function SwitchCard({ kind, data }: { kind: SwitchKind; data?: { enabled: boolean } }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const q = useGet<{ enabled: boolean }>(switchKey(kind), SWITCH_PATH[kind], data === undefined);
  const on = (data ?? q.data)?.enabled;
  const [ask, setAsk] = useState(false);
  const set = useAct((enabled: boolean) => put(SWITCH_PATH[kind], { enabled }), { okKey: "lx.sw.changed", done: () => setAsk(false) });
  return (
    <Card data-testid={`switch-${kind}`} data-on={on === undefined ? "unknown" : String(on)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{t(`lx.sw.${kind}.title`)}</h2>
          <p className="text-xs text-muted-foreground">{t(`lx.sw.${kind}.what`)}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={on ? "ok" : "muted"}>{on === undefined ? "-" : on ? t("lx.par.on") : t("lx.par.off")}</Badge>
          {can("settings.manage") && on !== undefined ? <Button size="sm" variant={on ? "outline" : "default"} onClick={() => setAsk(true)}>{on ? t("lx.sw.turnOff") : t("lx.sw.turnOn")}</Button> : null}
        </div>
      </div>
      {on === false ? <div className="mt-3"><Note tone="warn" testId={`switch-${kind}-off`}>{t(`lx.sw.${kind}.offNote`)}</Note></div> : null}
      {q.isError && data === undefined ? <div className="mt-2"><ErrorNote error={q.error} /></div> : null}
      {ask && on !== undefined ? <Confirm open onClose={() => setAsk(false)} title={on ? t("lx.sw.offTitle") : t("lx.sw.onTitle")} body={t(on ? `lx.sw.${kind}.offBody` : `lx.sw.${kind}.onBody`)} confirmLabel={on ? t("lx.sw.turnOff") : t("lx.sw.turnOn")} danger={Boolean(on)} pending={set.isPending} error={set.error} onConfirm={() => set.mutate(!on)} /> : null}
    </Card>
  );
}
