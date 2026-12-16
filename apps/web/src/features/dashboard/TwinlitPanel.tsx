import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "@/lib/api";
import { loadPremium } from "@/lib/premium-loader.mjs";
import "./twinlit-strings";
import { twinlitOptions, type DashSnapshot, type DashTrend } from "./twinlit-data";

/**
 * The licensed Twinlit dashboard over the laboratory's own figures. It exists only where the deployed site carries the package: otherwise this renders
 * nothing and the dashboard stays exactly as it was. Figures are real (live: false), the note says where they come from.
 */
export function TwinlitPanel({ snap }: { snap: DashSnapshot }) {
  const { t, i18n } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const trend = useQuery({ queryKey: ["dashboard", "trend"], queryFn: () => api<DashTrend>("/dashboard/trend?days=14"), refetchInterval: 60_000 });
  const dark = () => document.documentElement.classList.contains("dark");
  const key = trend.data ? JSON.stringify([snap, trend.data, i18n.language]) : "";
  useEffect(() => {
    const el = host.current;
    if (!el || !trend.data) return;
    let handle: { dispose(): void } | null = null, gone = false;
    const mount = async () => {
      const mod = await loadPremium("twinlit");
      if (gone || !mod) return;
      handle?.dispose();
      handle = mod.mount(el, twinlitOptions(snap, trend.data!, t as never, i18n.language, dark() ? "dark" : "light"));
    };
    void mount();
    const watch = new MutationObserver(() => void mount());
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => { gone = true; watch.disconnect(); handle?.dispose(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return <div ref={host} data-testid="twinlit-panel" className="mt-6 empty:hidden" />;
}
