// Loads a premium family if the deployed site has it, else resolves null so the caller keeps its fallback. No vendor code in this file.
let manifest;
export async function loadPremium(family, base = "/premium/") {
  manifest ??= fetch(`${base}manifest.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const m = await manifest;
  const f = m?.families?.[family];
  if (!f) return null;
  try {
    const mod = await import(/* @vite-ignore */ `${base}${m.version}/${f.js}`);
    if (f.css && typeof document !== "undefined" && !document.querySelector(`link[data-premium="${family}"]`)) {
      const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href: `${base}${m.version}/${f.css}` });
      link.dataset.premium = family;
      document.head.append(link);
    }
    return mod;
  } catch {
    return null;
  }
}
