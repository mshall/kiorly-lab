/** @jsxRuntime automatic */
/** @jsxImportSource react */
import type { ReactNode } from "react";

export interface DeployBannerLabels {
  title: string;
  message: string;
  unsaved: string;
  reload: string;
  reloadAnyway: string;
  later: string;
}

/**
 * Presentational part of the "new version" banner: a non-blocking floating card (top, centred, never covers the whole page), announced politely,
 * touch-sized buttons, logical (RTL safe) spacing, hidden when printing. No app imports on purpose, so every Kiorly/Kiorex web app renders the same card.
 */
export function DeployVersionBannerView({ labels, confirming, onReload, onLater }: { labels: DeployBannerLabels; confirming: boolean; onReload: () => void; onLater: () => void }): ReactNode {
  return (
    <div className="pointer-events-none fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-[70] mx-auto flex max-w-xl justify-center print:hidden" data-testid="deploy-version-banner">
      <div role="status" aria-live="polite" className="pointer-events-auto flex w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border border-s-4 border-s-primary bg-card px-4 py-3 text-sm text-foreground shadow-lg">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-primary"><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 4v5h-5" /></svg>
        <p className="min-w-[12rem] flex-1">
          <span className="block font-semibold">{labels.title}</span>
          <span className="block text-muted-foreground" data-testid="deploy-version-message">{confirming ? labels.unsaved : labels.message}</span>
        </p>
        <div className="ms-auto flex shrink-0 gap-2">
          <button type="button" onClick={onLater} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-input bg-card px-4 text-sm font-medium hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring" data-testid="deploy-version-later">{labels.later}</button>
          <button type="button" onClick={onReload} className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2" data-testid="deploy-version-reload">{confirming ? labels.reloadAnyway : labels.reload}</button>
        </div>
      </div>
    </div>
  );
}
