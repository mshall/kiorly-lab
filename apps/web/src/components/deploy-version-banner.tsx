import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { DeployVersionBannerView } from "./deploy-version-banner-view";
import { createDeployWatcher, createUnsavedInputTracker, isTrackableBuild, reloadToLatest, startDeployWatch, stripReloadParam, type DeployWatcher, type UnsavedInputTracker } from "@/lib/deploy-version";

const BUILD_ID = (import.meta.env.VITE_BUILD_ID as string | undefined)?.trim() ?? "";

let shared: DeployWatcher | null | undefined;
/** One watcher per page. Null (banner off) in development, in tests and for builds without a real id. */
export function getDeployWatcher(): DeployWatcher | null {
  if (shared !== undefined) return shared;
  if (!import.meta.env.PROD || !isTrackableBuild(BUILD_ID)) return (shared = null);
  let storage: Storage | null = null;
  try { storage = window.sessionStorage; } catch { /* blocked */ }
  stripReloadParam();
  return (shared = createDeployWatcher({ clientBuildId: BUILD_ID, storage, online: () => navigator.onLine !== false }));
}

/** Mount once inside the router. Renders nothing until a newer deployment is detected. */
export function DeployVersionBanner({ watcher: injected }: { watcher?: DeployWatcher | null } = {}) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const watcher = useMemo(() => (injected !== undefined ? injected : getDeployWatcher()), [injected]);
  const [pending, setPending] = useState<string | null>(() => watcher?.getPending() ?? null);
  const [confirming, setConfirming] = useState(false);
  const tracker = useRef<UnsavedInputTracker | null>(null);

  useEffect(() => {
    if (!watcher) return undefined;
    const off = watcher.subscribe((s) => { setPending(s.pendingBuildId); setConfirming(false); });
    const stop = startDeployWatch(watcher);
    tracker.current = createUnsavedInputTracker();
    return () => { off(); stop(); tracker.current?.dispose(); tracker.current = null; };
  }, [watcher]);

  useEffect(() => { void watcher?.check("route"); }, [watcher, pathname]);

  if (!watcher || !pending) return null;
  return (
    <DeployVersionBannerView
      labels={{ title: t("deploy.title"), message: t("deploy.message"), unsaved: t("deploy.unsaved"), reload: t("deploy.reload"), reloadAnyway: t("deploy.reloadAnyway"), later: t("deploy.later") }}
      confirming={confirming}
      onLater={() => watcher.dismiss()}
      onReload={() => {
        if (!confirming && tracker.current?.hasUnsaved()) { setConfirming(true); return; }
        void reloadToLatest(pending);
      }}
    />
  );
}
