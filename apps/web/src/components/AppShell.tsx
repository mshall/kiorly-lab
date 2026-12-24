import { usePageTitle } from "@/lib/page-title";
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LifeBuoy, Boxes, Cpu, FileJson, Scale, ShoppingCart, FileX2, Gauge, Inbox, Landmark, Layers, MessagesSquare, Network, PhoneCall, Store, Tags, ClipboardCheck, Megaphone, Activity, AlertTriangle, BadgeCheck, BarChart3, BookOpen, BriefcaseMedical, Bug, ClipboardList, CreditCard, FileCheck2, FlaskConical, LayoutDashboard, EllipsisVertical, ArrowLeftRight, LineChart, Link2, LogOut, Menu, Microscope, Package, RadioTower, ScanBarcode, Settings, ShieldCheck, Smartphone, Snowflake, Ticket, Users, Wallet, Globe } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { SetupBar, SetupChecklist } from "@/setup/setup-core";
import { useAuth } from "@/lib/auth";
import { homeUrlFromEnv, LOCAL_HOME_URL, switchWorkspaceHref } from "@/lib/kiorly-home";
import { applyTenantDefault, setLang } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import "@/features/my-website/my-website-strings";
import "@/features/topbar/topbar-strings";
import "@/features/help/help-strings";
import { Badge, Button } from "@/components/ui";
import { routeDenied, type GuardedNavItem } from "@/lib/route-access";
import { moduleNavVisible } from "@/features/lx/chain-pure";
import { OrgIdentityBar } from "@/components/org-identity-bar";
import { FindTest } from "@/components/find-test";
import { CommandPalette, RailToggle, useDensity, useRail } from "@/brand/cards/ShellKit";
import { KiorlyBrandLockup, KxControlPair, LanguageToggle, ThemeToggle } from "@/brand/ui-kit";

const NAV_GROUPS = [
  { key: "front", items: [
    { to: "/", key: "dashboard", icon: LayoutDashboard, perm: "dashboard.read", end: true },
    { to: "/reception", key: "reception", icon: Ticket, perm: "orders.read" },
    { to: "/orders", key: "orders", icon: ClipboardList, perm: "orders.read" },
    { to: "/intake", key: "intake", icon: Inbox, perm: "orders.read" },
    { to: "/patients", key: "patients", icon: Users, perm: "patients.read" },
    { to: "/referrers", key: "referrers", icon: BriefcaseMedical, perm: "referrers.read" },
  ] },
  { key: "lab", items: [
    { to: "/accessioning", key: "accessioning", icon: ScanBarcode, perm: "specimens.read" },
    { to: "/storage", key: "storage", icon: Snowflake, perm: "specimens.read" },
    { to: "/worklist", key: "worklist", icon: FlaskConical, perm: "results.read" },
    { to: "/microbiology", key: "microbiology", icon: Bug, perm: "results.read" },
    { to: "/validation", key: "validation", icon: ShieldCheck, perm: "results.read" },
    { to: "/release", key: "release", icon: FileCheck2, perm: "reports.read" },
    { to: "/critical", key: "critical", icon: AlertTriangle, perm: "critical.read" },
    { to: "/critical-fallback", key: "criticalFallback", icon: PhoneCall, perm: "critical.read" },
    { to: "/revocations", key: "revocations", icon: FileX2, perm: "reports.read" },
    { to: "/specimen-exceptions", key: "specimenExceptions", icon: Tags, perm: "specimens.read" },
    { to: "/devices", key: "devices", icon: Cpu, perm: "qc.read" },
  ] },
  { key: "quality", items: [
    { to: "/qc", key: "qc", icon: Activity, perm: "qc.read" },
    { to: "/quality", key: "quality", icon: BadgeCheck, perm: "quality.read" },
    { to: "/inventory", key: "inventory", icon: Package, perm: "inventory.read" },
    { to: "/inventory-extras", key: "inventoryExtras", icon: Boxes, perm: "inventory.read" },
    { to: "/quality-extras", key: "qualityExtras", icon: ClipboardCheck, perm: "quality.read" },
  ] },
  { key: "business", items: [
    { to: "/billing", key: "billing", icon: CreditCard, perm: "billing.read" },
    { to: "/insurance", key: "insurance", icon: CreditCard, perm: "billing.read" },
    { to: "/command-center", key: "commandCenter", icon: Wallet, perm: "dashboard.read" },
    { to: "/finance", key: "finance", icon: Wallet, perm: "billing.read" },
    { to: "/analytics", key: "analytics", icon: LineChart, perm: "analytics.read" },
    { to: "/control-tower", key: "controlTower", icon: RadioTower, perm: "analytics.read" },
    { to: "/reports", key: "reports", icon: BarChart3, perm: "dashboard.read" },
    { to: "/growth", key: "growth", icon: Megaphone, perm: "referrers.read" },
    { to: "/kpi", key: "kpi", icon: Gauge, perm: "analytics.read" },
    { to: "/consolidated", key: "consolidated", icon: Layers, perm: "analytics.read" },
    { to: "/procurement", key: "procurement", icon: ShoppingCart, perm: "inventory.read", flag: "chain" },
    { to: "/chain-accounting", key: "chainAccounting", icon: Scale, perm: "billing.read", flag: "chain" },
    { to: "/storefront", key: "storefront", icon: Store, perm: "dashboard.read" },
    { to: "/inbox", key: "inbox", icon: MessagesSquare, perm: "queue.manage" },
  ] },
  { key: "network", items: [
    { to: "/compliance", key: "compliance", icon: Landmark, perm: "dashboard.read" },
    { to: "/network", key: "network", icon: Network, perm: "dashboard.read" },
    { to: "/fhir-export", key: "fhirExport", icon: FileJson, perm: "fhir.read", flag: "fhir" },
  ] },
  { key: "admin", items: [
    { to: "/catalogue", key: "catalogue", icon: BookOpen, perm: "catalogue.read" },
    { to: "/kiorly-connect", key: "kiorlyConnect", icon: Link2, perm: "settings.manage" },
    { to: "/plan", key: "plan", icon: CreditCard, perm: "settings.manage" },
    { to: "/settings", key: "settings", icon: Settings, perm: "staff.manage" },
  ] },
] as const;

const useSwitch = (kind: "fhir" | "chain", path: string, enabled: boolean) => useQuery({ queryKey: ["lx", "switch", kind], queryFn: () => api<{ enabled: boolean }>(path), enabled, retry: false, staleTime: 30_000 }).data?.enabled;

export function AppShell() {
  const { t } = useTranslation();
  usePageTitle(t("app.docTitle"));
  const { me, can, logout, flagOn } = useAuth();
  const switchHref = switchWorkspaceHref(homeUrlFromEnv({ VITE_KIORLY_HOME_URL: import.meta.env.VITE_KIORLY_HOME_URL as string | undefined, DEV: import.meta.env.DEV, localDefault: import.meta.env.DEV ? LOCAL_HOME_URL : undefined }));
  const [open, setOpen] = useState(false);
  // the provider website workspace lives in Kiorly; only people who may change settings get the link, and the server checks every action
  const myWebsiteHref = can("settings.manage") ? (import.meta.env.VITE_MY_WEBSITE_URL as string | undefined) : undefined;
  const rail = useRail();
  const density = useDensity();
  const [moreOpen, setMoreOpen] = useState(false);
  const nav = useNavigate();
  useEffect(() => { applyTenantDefault(me?.tenant.defaultLocale); }, [me?.tenant.defaultLocale]);
  const alerts = useQuery({ queryKey: ["critical-count"], queryFn: () => api<any[]>("/critical-alerts"), enabled: can("critical.read"), refetchInterval: 30_000 });
  const openAlerts = alerts.data?.length ?? 0;
  // Per-organisation module switches (default OFF): a module is hidden while its switch is OFF, except for people who can change settings (they need the screen to turn it on).
  const switches = { fhir: useSwitch("fhir", "/fhir-export/settings", can("dashboard.read")), chain: useSwitch("chain", "/chain-management/settings", can("dashboard.read")) };
  const navVisible = (n: { perm: string; flag?: "fhir" | "chain" }) => can(n.perm) && (!n.flag || moduleNavVisible(switches[n.flag], can("settings.manage")));
  // Direct-URL guard: a page whose nav entry is hidden for this role says so instead of sitting on a 403-fed skeleton.
  const { pathname } = useLocation();
  const routeBlocked = Boolean(me) && routeDenied(pathname, NAV_GROUPS.flatMap((g): readonly GuardedNavItem[] => g.items), can);
  // The palette lists exactly what the sidebar lists (same permission and module checks), plus two view preferences.
  const commands = [
    ...NAV_GROUPS.flatMap((g) => g.items.filter((n) => navVisible(n)).map((n) => ({ id: n.to, label: t(`nav.${n.key}`), group: t(`nav.groups.${g.key}`), run: () => nav(n.to) }))),
    { id: "view.rail", label: t(rail.collapsed ? "shell.railExpand" : "shell.railCollapse"), run: rail.toggle },
    { id: "view.density", label: t(density.density === "compact" ? "shell.densityComfortable" : "shell.densityCompact"), run: density.toggle },
  ];
  return (
    <div className="flex min-h-screen">
      <CommandPalette shift commands={commands} labels={{ title: t("shell.palette"), placeholder: t("shell.paletteHint"), empty: t("shell.paletteEmpty") }} />
      <aside data-kx-rail={rail.state} className={cn("fixed inset-y-0 inset-s-0 z-40 w-64 shrink-0 border-e border-border bg-card p-4 lg:sticky lg:top-0 lg:h-screen overflow-y-auto transition-transform lg:translate-x-0", open ? "translate-x-0" : "max-lg:-translate-x-full max-lg:rtl:translate-x-full")}>
        <div className="mb-3 hidden justify-center lg:flex"><RailToggle collapsed={rail.collapsed} onToggle={rail.toggle} expandLabel={t("shell.railExpand")} collapseLabel={t("shell.railCollapse")} /></div>
        <div className="mb-6 border-b border-border pb-4" data-kx-hide>
          <KiorlyBrandLockup height={40} />
          <div className="mt-2 truncate text-xs text-muted-foreground">{me?.tenant.name}</div>
        </div>
        <div className="mb-4 lg:hidden"><KxControlPair><ThemeToggle labels={{ theme: t("theme.label"), light: t("theme.light"), dark: t("theme.dark"), system: t("theme.system") }} /><LanguageToggle onChange={setLang} /></KxControlPair></div>
        <nav className="space-y-4" aria-label="main">
          {NAV_GROUPS.map((g) => {
            const items = g.items.filter((n) => navVisible(n));
            if (!items.length) return null;
            return (
              <div key={g.key} role="group" aria-label={t(`nav.groups.${g.key}`)} className="space-y-1">
                <div data-kx-hide className="px-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/80 rtl:normal-case rtl:tracking-normal">{t(`nav.groups.${g.key}`)}</div>
                {items.map((n) => (
                  <NavLink key={n.to} to={n.to} title={rail.collapsed ? t(`nav.${n.key}`) : undefined} end={"end" in n} onClick={() => setOpen(false)} className={({ isActive }) => cn("relative flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors duration-150", isActive ? "bg-accent font-semibold text-accent-foreground before:absolute before:inset-y-2 before:inset-s-0 before:w-[3px] before:rounded-full before:bg-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
                    <n.icon className="h-4 w-4" />
                    <span data-kx-hide className="flex-1">{t(`nav.${n.key}`)}</span>
                    {n.key === "critical" && openAlerts > 0 ? <span data-kx-count><Badge tone="crit">{openAlerts}</Badge></span> : null}
                  </NavLink>
                ))}
              </div>
            );
          })}
          {myWebsiteHref ? (
            <a href={myWebsiteHref} data-testid="nav-my-website" title={rail.collapsed ? t("myWebsite.nav") : undefined} className="flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"><Globe aria-hidden className="h-4 w-4" /><span data-kx-hide>{t("myWebsite.nav")}</span></a>
          ) : null}
          {can("collection.perform") ? (
            <NavLink to="/phleb" className="flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"><Smartphone className="h-4 w-4" /><span data-kx-hide>{t("nav.phleb")}</span></NavLink>
          ) : null}
          <NavLink to="/help" data-testid="nav-help" title={rail.collapsed ? t("help.nav") : undefined} onClick={() => setOpen(false)} className={({ isActive }) => cn("flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors", isActive ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}><LifeBuoy aria-hidden className="h-4 w-4" /><span data-kx-hide>{t("help.nav")}</span></NavLink>
        </nav>
        <p className="mt-6 text-xs text-muted-foreground" data-kx-hide>{t("shell.safetyNote")}</p>
      </aside>
      {open ? <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setOpen(false)} aria-hidden /> : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border bg-card/90 px-3 py-2 backdrop-blur-sm sm:gap-x-3 sm:px-4 2xl:flex-nowrap">
          <Button variant="ghost" size="icon" className="size-11 shrink-0 lg:hidden" aria-label="menu" onClick={() => setOpen(true)}><Menu className="h-5 w-5" /></Button>
          {me ? <OrgIdentityBar name={me.tenant.name} planLabel={me.tenant.edition} className="min-w-0 flex-1 max-sm:order-1 max-sm:basis-full sm:max-w-xs sm:flex-none" /> : null}
          {can("orders.create") || can("catalogue.read") ? <FindTest /> : null}
          <div className="hidden flex-1 2xl:block" />
          <div className="hidden items-center gap-3 lg:flex">
            {!flagOn("lab.module") ? <Badge tone="warn">{t("shell.moduleOff")}</Badge> : null}
            <Badge tone={me?.tenant.integrationMode === "STANDALONE" ? "muted" : "info"} title={t("set.mode")}>{me?.tenant.integrationMode === "STANDALONE" ? t("shell.standalone") : t("shell.integrated")}</Badge>
            <Badge tone="info"><Microscope className="me-1 h-3 w-3" />{me?.tenant.edition}</Badge>
          </div>
          <KxControlPair><ThemeToggle labels={{ theme: t("theme.label"), light: t("theme.light"), dark: t("theme.dark"), system: t("theme.system") }} /><LanguageToggle onChange={setLang} /></KxControlPair>
          <button type="button" className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-input text-muted-foreground hover:bg-muted hover:text-foreground 2xl:hidden" aria-expanded={moreOpen} aria-controls="topbar-more" aria-label={t("topbar.more")} data-testid="topbar-more" onClick={() => setMoreOpen((v) => !v)}><EllipsisVertical aria-hidden className="size-5" /></button>
          <div id="topbar-more" className={cn("order-last w-full flex-wrap items-center justify-end gap-2 border-t border-border/60 pt-2 motion-safe:animate-in motion-safe:fade-in 2xl:order-none 2xl:flex 2xl:w-auto 2xl:flex-nowrap 2xl:gap-3 2xl:border-0 2xl:pt-0", moreOpen ? "flex" : "hidden")} data-testid="topbar-more-panel">
          <div className="hidden text-end text-xs md:block">
            <div className="font-medium">{me?.user.displayName}</div>
            <div className="text-muted-foreground">{me ? t(`role.${me.user.role}`) : ""}</div>
          </div>
          {switchHref ? <a href={switchHref} data-testid="switch-workspace" title={t("auth.switchWorkspace")} aria-label={t("auth.switchWorkspace")} className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-sm font-medium text-primary underline-offset-4 hover:underline"><ArrowLeftRight aria-hidden className="size-4 rtl:rotate-180 sm:hidden" /><span className="hidden sm:inline">{t("auth.switchWorkspace")}</span></a> : null}
          <Button variant="outline" size="sm" className="h-10 shrink-0 whitespace-nowrap" aria-label={t("auth.logout")} onClick={() => { if (!logout()) nav("/login"); }}><LogOut aria-hidden className="size-4 rtl:rotate-180 sm:hidden" /><span className="hidden sm:inline">{t("auth.logout")}</span></Button>
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6"><SetupBar />{pathname === "/" && !routeBlocked ? <SetupChecklist /> : null}{routeBlocked ? (
          <div role="alert" data-testid="route-denied" className="mx-auto mt-16 max-w-md space-y-3 text-center">
            <h1 className="text-xl font-semibold">{t("shell.noAccessTitle")}</h1>
            <p className="text-sm text-muted-foreground">{t("shell.noAccessBody")}</p>
            <Link to="/" className="inline-block text-sm font-medium text-primary underline-offset-2 hover:underline">{t("nav.dashboard")}</Link>
          </div>
        ) : <Outlet />}</main>
      </div>
    </div>
  );
}
