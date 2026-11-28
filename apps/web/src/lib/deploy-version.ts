/**
 * "A new version is available" support, framework free (same technique as the Kiorly Clinic web app).
 *
 * Every build emits `/build-id.json` ({ buildId, builtAt }), served `no-cache` and never cached by the CDN. The running bundle knows its own
 * build id (`VITE_BUILD_ID`). The watcher fetches the marker on focus, on an interval and after a route change (cheap, throttled, tolerant of
 * offline) and reports a pending build id when the deployed one differs. The page is NEVER reloaded automatically: the user chooses, and while a
 * field holds typed input the banner asks for a second confirmation first. Dismissing hides the banner only until the next, different build.
 */

export const BUILD_MANIFEST_PATH = "/build-id.json";
/** Re-check while the tab is visible every 5 minutes. */
export const POLL_INTERVAL_MS = 5 * 60_000;
/** Focus, visibility and route changes can fire in bursts: never ask the server more than once per 30 seconds. */
export const MIN_CHECK_GAP_MS = 30_000;
export const FETCH_TIMEOUT_MS = 8_000;
export const DISMISSED_STORAGE_KEY = "kx.deploy.dismissedBuild";
/** One-shot query parameter added by the reload so no intermediate cache can serve the old document; removed again at start-up. */
export const RELOAD_PARAM = "kx_build";

export type CheckReason = "start" | "focus" | "visible" | "online" | "interval" | "route";

export interface BuildManifest { buildId: string; builtAt?: string }

/** Local and unbuilt runs carry no real build id: the banner must never appear for them. */
export function isTrackableBuild(id: string | null | undefined): boolean {
  const v = id?.trim() ?? "";
  return v !== "" && v !== "dev-local" && !v.startsWith("dev-");
}

/** Tolerant parser: anything that is not `{ buildId: "<non-empty string>" }` (an SPA-fallback HTML page, an error body) is "no answer". */
export function parseManifest(raw: unknown): BuildManifest | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const buildId = typeof o.buildId === "string" ? o.buildId.trim() : "";
  if (!buildId) return null;
  return { buildId, ...(typeof o.builtAt === "string" ? { builtAt: o.builtAt } : {}) };
}

export function isNewBuild(clientBuildId: string, remoteBuildId: string | null | undefined): boolean {
  const client = clientBuildId.trim();
  const remote = remoteBuildId?.trim() ?? "";
  return isTrackableBuild(client) && remote !== "" && remote !== client;
}

export async function fetchBuildManifest(fetchImpl: typeof fetch = fetch, timeoutMs: number = FETCH_TIMEOUT_MS): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${BUILD_MANIFEST_PATH}?_=${Date.now()}`, { cache: "no-store", credentials: "same-origin", signal: ctrl.signal, headers: { accept: "application/json" } });
    return res.ok ? await res.json() : null; // a non-JSON body (SPA fallback) throws here and is swallowed by the watcher
  } finally {
    clearTimeout(timer);
  }
}

export interface DeployState { pendingBuildId: string | null }
type Listener = (state: DeployState) => void;
type MiniStorage = Pick<Storage, "getItem" | "setItem">;

export interface DeployWatcherDeps {
  clientBuildId: string;
  fetchManifest?: () => Promise<unknown>;
  now?: () => number;
  /** Return false while offline: the check is skipped without error. */
  online?: () => boolean;
  /** Where the dismissal is remembered for this tab (sessionStorage); every access is guarded. */
  storage?: MiniStorage | null;
}

export interface DeployWatcher {
  check(reason: CheckReason, opts?: { force?: boolean }): Promise<void>;
  dismiss(): void;
  getPending(): string | null;
  subscribe(listener: Listener): () => void;
}

export function createDeployWatcher(deps: DeployWatcherDeps): DeployWatcher {
  const client = deps.clientBuildId.trim();
  const now = deps.now ?? Date.now;
  const fetchManifest = deps.fetchManifest ?? (() => fetchBuildManifest());
  const storage = deps.storage ?? null;
  const listeners = new Set<Listener>();
  let remote: string | null = null;
  let dismissedFor: string | null = null;
  try { dismissedFor = storage?.getItem(DISMISSED_STORAGE_KEY) || null; } catch { /* storage unavailable */ }
  let lastCheckAt = Number.NEGATIVE_INFINITY;
  let inFlight = false;

  const pending = (): string | null => (remote && remote !== dismissedFor ? remote : null);
  let lastEmitted = pending();
  const emit = (): void => {
    const p = pending();
    if (p === lastEmitted) return;
    lastEmitted = p;
    for (const l of listeners) l({ pendingBuildId: p });
  };

  return {
    async check(_reason, opts) {
      if (!isTrackableBuild(client) || inFlight) return;
      if (!opts?.force && now() - lastCheckAt < MIN_CHECK_GAP_MS) return;
      if (deps.online && !deps.online()) return;
      inFlight = true;
      lastCheckAt = now();
      try {
        const m = parseManifest(await fetchManifest());
        if (!m) return;
        remote = isNewBuild(client, m.buildId) ? m.buildId : null;
        emit();
      } catch {
        /* offline, timeout, bad body: keep the last known state and try again on the next trigger */
      } finally {
        inFlight = false;
      }
    },
    dismiss() {
      dismissedFor = remote;
      try { if (remote) storage?.setItem(DISMISSED_STORAGE_KEY, remote); } catch { /* ignore */ }
      emit();
    },
    getPending: pending,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** Wires the browser triggers (start, focus, tab visible, back online, 5 minute interval while visible). Returns the cleanup. */
export function startDeployWatch(watcher: DeployWatcher, win: Window = window): () => void {
  const doc = win.document;
  const onVisible = () => { if (doc.visibilityState === "visible") void watcher.check("visible"); };
  const onFocus = () => { void watcher.check("focus"); };
  const onOnline = () => { void watcher.check("online", { force: true }); };
  const timer = win.setInterval(() => { if (doc.visibilityState === "visible") void watcher.check("interval"); }, POLL_INTERVAL_MS);
  doc.addEventListener("visibilitychange", onVisible);
  win.addEventListener("focus", onFocus);
  win.addEventListener("online", onOnline);
  void watcher.check("start");
  return () => {
    win.clearInterval(timer);
    doc.removeEventListener("visibilitychange", onVisible);
    win.removeEventListener("focus", onFocus);
    win.removeEventListener("online", onOnline);
  };
}

// ---- unsaved input guard -------------------------------------------------------------------------------------------------------------------

const NON_TEXT_INPUT = new Set(["hidden", "button", "submit", "reset", "image", "file", "checkbox", "radio", "range", "color", "search"]);

/** A field that carries typed content the user would lose. Search boxes and toggles are not "work"; `data-deploy-ignore` opts a field out. */
export function isGuardedField(el: Element | null | undefined): el is HTMLElement {
  if (!el || typeof (el as HTMLElement).closest !== "function") return false;
  if (el.closest("[data-deploy-ignore]")) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") return !NON_TEXT_INPUT.has(((el as HTMLInputElement).type || "text").toLowerCase());
  return (el as HTMLElement).isContentEditable === true || el.getAttribute("contenteditable") === "" || el.getAttribute("contenteditable") === "true";
}

function fieldHasContent(el: HTMLElement): boolean {
  if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") return ((el as HTMLInputElement).value ?? "").trim() !== "";
  return (el.textContent ?? "").trim() !== "";
}

export interface UnsavedInputTracker { hasUnsaved(): boolean; dispose(): void }

/**
 * Remembers which fields the user typed into (an `input` event) and forgets them when their form is submitted or reset or when they leave the
 * page. Event based on purpose: React controlled inputs keep `defaultValue` in step with `value`, so comparing the two cannot detect typing.
 */
export function createUnsavedInputTracker(doc: Document = document): UnsavedInputTracker {
  const touched = new Set<HTMLElement>();
  const onInput = (e: Event) => { if (isGuardedField(e.target as Element | null)) touched.add(e.target as HTMLElement); };
  const onFormDone = (e: Event) => {
    const form = e.target as HTMLFormElement | null;
    if (!form || form.tagName !== "FORM") return;
    for (const el of Array.from(touched)) if (form.contains(el)) touched.delete(el);
  };
  doc.addEventListener("input", onInput, true);
  doc.addEventListener("submit", onFormDone, true);
  doc.addEventListener("reset", onFormDone, true);
  return {
    hasUnsaved() {
      for (const el of Array.from(touched)) {
        if (!el.isConnected) { touched.delete(el); continue; }
        if (fieldHasContent(el)) return true;
      }
      return false;
    },
    dispose() {
      doc.removeEventListener("input", onInput, true);
      doc.removeEventListener("submit", onFormDone, true);
      doc.removeEventListener("reset", onFormDone, true);
      touched.clear();
    },
  };
}

// ---- reload --------------------------------------------------------------------------------------------------------------------------------

/** Drops the one-shot reload parameter from the address bar (called once at start-up). */
export function stripReloadParam(win: Window = window): void {
  try {
    const url = new URL(win.location.href);
    if (url.searchParams.has(RELOAD_PARAM)) {
      url.searchParams.delete(RELOAD_PARAM);
      win.history.replaceState(win.history.state, "", url.toString());
    }
  } catch { /* ignore */ }
}

/** Clears Cache Storage (not IndexedDB: offline queues stay) and loads the document again with a cache-busting parameter. */
export async function reloadToLatest(nextBuildId: string, win: Window = window): Promise<void> {
  try {
    if ("caches" in win) {
      const keys = await win.caches.keys();
      await Promise.all(keys.map((k) => win.caches.delete(k)));
    }
  } catch { /* ignore */ }
  try {
    const regs = await win.navigator.serviceWorker?.getRegistrations?.();
    await Promise.all((regs ?? []).map((r) => r.update().catch(() => undefined)));
  } catch { /* ignore */ }
  const url = new URL(win.location.href);
  url.searchParams.set(RELOAD_PARAM, nextBuildId);
  win.location.replace(url.toString());
}
