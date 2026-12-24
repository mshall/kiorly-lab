import { buildGuides } from "./kfb-guides";

/** `**` / `*` globs only (an extglob matched nothing in the production build): non-guide markdown is dropped by the parser. Bundled at build time, no network. */
const modules = import.meta.glob<string>("../../../../../Docs/guides/lab/*/*/*.md", { query: "?raw", import: "default", eager: true });

export const KFB_GUIDES = buildGuides(Object.values(modules));
