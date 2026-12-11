// Kiorly Passport's workspace switcher opens the product with ?kx_workspace_context=<id>. Remember it for this tab and send it to our
// own API so a stale workspace is refused. Without that parameter nothing here changes any request.
(() => {
  const isOwnApi = (url: URL) => url.origin === window.location.origin && url.pathname.startsWith("/api/");
  const PARAM = "kx_workspace_context", KEY = "kiorly.workspaceContext";
  try {
    const here = new URL(window.location.href);
    const given = here.searchParams.get(PARAM);
    if (given) {
      sessionStorage.setItem(KEY, given);
      here.searchParams.delete(PARAM);
      window.history.replaceState(window.history.state, "", here.pathname + here.search + here.hash);
    }
    const id = sessionStorage.getItem(KEY);
    if (!id) return;
    const send = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
      if (!isOwnApi(url)) return send(input, init);
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set("x-kiorly-workspace-context", id);
      return send(input, { ...init, headers });
    };
  } catch { /* storage unavailable: behave as without a workspace context */ }
})();
export {};
