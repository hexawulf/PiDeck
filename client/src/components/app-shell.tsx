import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Info, KeySquare, LogOut, MoreVertical, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ThemeToggle } from "@/components/theme-toggle";
import { RefreshControl } from "@/components/refresh-control";
import { PaletteButton, useCommandCenter } from "@/components/command-center";
import { useAuth } from "@/hooks/use-auth";
import { alertText, resolvedText, useAlerts } from "@/hooks/use-alerts";
import { useRefreshAll } from "@/hooks/use-refresh-all";
import { useSystemInfo } from "@/hooks/use-system-info";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useHost, useHostSummary } from "@/hosts/HostProvider";
import { ageText, HostHeader } from "@/components/host-header";
import { PageNav } from "@/components/page-nav";
import { OPEN_HOST_SWITCHER } from "@/components/host-switcher";
import { isFleetPage, useRememberHost, useSelectedHost } from "@/hosts/selected-host";
import { useNow } from "@/hooks/use-now";
import { widgetQueryKey } from "@/widgets/useWidgetQuery";
import { MD_QUERY, useMediaQuery } from "@/hooks/use-media-query";
import { Sidebar, BottomNav, type View, viewId } from "@/components/sidebar";
// Route pages are lazy chunks so one page does not download the others.
const Dashboard = lazy(() => import("@/pages/dashboard"));
const LogViewer = lazy(() => import("@/components/log-viewer"));
const AppMonitor = lazy(() => import("@/components/app-monitor"));
const CronManager = lazy(() => import("@/components/cron-manager"));
const Settings = lazy(() => import("@/pages/settings"));
const HostsOverview = lazy(() => import("@/pages/hosts"));
const AlertsPage = lazy(() => import("@/pages/alerts"));
const RemoteLogs = lazy(() => import("@/components/remote-logs"));
// Rarely used, heavier parts: the About dialog loads on first click; the
// migration banner only when there is one; the toast outlet right after the shell.
const AboutModal = lazy(() => import("@/components/modals/about-modal"));
const DbMigrationBanner = lazy(() =>
  import("@/components/db-migration-banner").then((m) => ({ default: m.DbMigrationBanner })),
);
const Toaster = lazy(() => import("@/components/ui/toaster").then((m) => ({ default: m.Toaster })));

const TABS = [
  { id: "dashboard", label: "Dashboard", component: Dashboard },
  { id: "logs", label: "Logs", component: LogViewer },
  { id: "apps", label: "Apps", component: AppMonitor },
  { id: "cron", label: "Cron", component: CronManager },
  { id: "settings", label: "Settings", component: Settings },
] as const;
export type TabId = (typeof TABS)[number]["id"];
export const isTabId = (s: string | undefined): s is TabId => TABS.some((t) => t.id === s);

/**
 * Toast each alert once, naming its host, and once more when a seen alert resolves.
 */
export function AlertToasts() {
  const { data: alerts } = useAlerts();
  const { toast } = useToast();
  const openSeen = useRef(new Set<number>());

  useEffect(() => {
    if (!alerts) return;
    for (const a of alerts) {
      if (!a.resolvedAt && !openSeen.current.has(a.id)) {
        openSeen.current.add(a.id);
        toast({ title: a.severity === "critical" ? "Host alert" : "System Alert", description: alertText(a), variant: "alert", duration: 10000 });
      } else if (a.resolvedAt && openSeen.current.delete(a.id)) {
        toast({ title: "Resolved", description: resolvedText(a), duration: 6000 });
      }
    }
    const listed = new Set(alerts.map((a) => a.id));
    for (const id of [...openSeen.current]) if (!listed.has(id)) openSeen.current.delete(id);
  }, [alerts, toast]);

  return null;
}

/** "Updated N s ago". Ticks on its own clock: when polling stops, nothing else re-renders the header. */
function DataAge({ updatedAt }: { updatedAt: number }) {
  const now = useNow();
  const at = new Date(updatedAt).toISOString();
  return (
    // 1024-1279 px: the full sidebar leaves no room for it in the top bar
    <span className="whitespace-nowrap text-sm pi-text-muted lg:hidden xl:inline" data-testid="header-data-age" title={`Last successful poll at ${at}`}>
      Updated {ageText(at, new Date(Math.max(now, updatedAt)).toISOString())} ago
    </span>
  );
}

/** Header status owns its own /api/system/info subscription (S6). Shows the
 *  live state and how old the data is ("Updated N s ago"), so a stale poll is
 *  visible at a glance instead of a permanently green dot. */
function HeaderStatus() {
  const systemInfo = useSystemInfo();
  return (
    <div className="hidden items-center space-x-4 md:flex">
      <div className="flex items-center space-x-2">
        <div className={cn("h-2 w-2 rounded-full motion-safe:animate-pulse", systemInfo.isError ? "bg-pi-error" : "bg-pi-success")} />
        <span className="whitespace-nowrap text-sm pi-text-muted" data-testid="header-live-state">
          {systemInfo.isError ? "Poll failed" : systemInfo.isFetching && !systemInfo.data ? "Connecting…" : "System Online"}
        </span>
      </div>
      {systemInfo.dataUpdatedAt > 0 && <DataAge updatedAt={systemInfo.dataUpdatedAt} />}
    </div>
  );
}

function RefreshButton({ onRefresh }: { onRefresh: () => void }) {
  const systemInfo = useSystemInfo();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" size="sm" onClick={onRefresh} className={iconButton} aria-label="Refresh" title="Refresh all metrics" disabled={systemInfo.isFetching}>
          <RefreshCw className={cn("h-5 w-5", systemInfo.isFetching && "animate-spin")} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <p>Refresh metrics</p>
      </TooltipContent>
    </Tooltip>
  );
}

const iconButton = "p-2 bg-transparent hover:bg-pi-card-hover border-pi-border";

function AboutButton({ onOpen }: { onOpen: (button: HTMLElement) => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" size="sm" className={iconButton} aria-label="About PiDeck" aria-haspopup="dialog" onClick={(e) => onOpen(e.currentTarget)}>
          <Info className="h-5 w-5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <p>About PiDeck</p>
      </TooltipContent>
    </Tooltip>
  );
}

const PAGE_LABELS: Record<string, string> = { hosts: "Fleet", alerts: "Alerts", settings: "Settings", apps: "Apps", logs: "Logs", cron: "Cron" };

/** Phones have no sidebar: the top bar names the selected host and opens the host list. */
function PhoneHostButton() {
  const { label } = useSelectedHost();
  return (
    <button
      type="button"
      data-testid="phone-host"
      title={label}
      aria-label={`Host: ${label}. Switch host`}
      onClick={() => window.dispatchEvent(new Event(OPEN_HOST_SWITCHER))}
      className="min-h-9 min-w-0 truncate text-sm font-medium text-pi-text"
    >
      {label}
    </button>
  );
}

/**
 * Shell: the sidebar (hosts) on the left from 768 px, the page navigation in the
 * header on every page, a bottom bar on phones. A host's pages share its header. A slim top bar keeps every former header action one click away
 * (search/palette, refresh speed + pause, refresh, theme, user menu with
 * password/About/sign out). The shell stays mounted across all pages.
 */
export default function AppShell({ view }: { view: View }) {
  const { logout, isLogoutPending, user } = useAuth();
  const refreshAll = useRefreshAll();
  const host = useHost();
  const hostSummary = useHostSummary(host.id);
  const hostLabel = hostSummary?.label ?? host.id;
  const reboot = useQuery<{ rebootRequired?: boolean }>({ queryKey: widgetQueryKey(host.id, "/api/reboot-check") });
  const commands = useCommandCenter();
  const isPhone = !useMediaQuery(MD_QUERY);
  const current = viewId(view);
  useRememberHost(current);
  const Page =
    view.kind === "hosts"
      ? HostsOverview
      : view.kind === "alerts"
        ? AlertsPage
        : view.kind === "tab"
          ? TABS.find((t) => t.id === view.tab)?.component ?? Dashboard
          : current === "logs"
            ? RemoteLogs
            : (TABS.find((t) => t.id === current)?.component ?? Dashboard);
  const [moreOpen, setMoreOpen] = useState(false);
  const [about, setAbout] = useState<boolean | null>(null);
  const aboutOpener = useRef<HTMLElement | null>(null);
  const openAbout = (button: HTMLElement) => {
    aboutOpener.current = button;
    setAbout(true);
  };
  const moreRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMoreOpen(false);
        moreBtnRef.current?.focus(); // focus returns to its opener
      }
    };
    const onClick = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [moreOpen]);

  useEffect(() => {
    const label = current === "dashboard" ? "PiDeck" : (PAGE_LABELS[current] ?? current);
    const base = current === "dashboard" ? "PiDeck" : `${label} · PiDeck`;
    document.title = host.isLocal ? base : `${hostLabel} · ${base}`;
  }, [current, host.isLocal, hostLabel]);

  return (
    <TooltipProvider>
      <Suspense fallback={null}>
        <Toaster />
      </Suspense>
      <div className="min-h-screen bg-pi-dark">
        <AlertToasts />
        <div className="flex">
          {/* One nav carries data-testid="section-tabs" at a time: the header's on
              ≥768 px, the bottom bar below. Rendered by viewport (not only hidden by
              CSS) so getByTestId("section-tabs") always resolves to exactly one element. */}
          {!isPhone && <Sidebar view={view} />}
          <div className="min-w-0 flex-1">
            <header className="sticky top-0 z-10 w-full border-b border-pi-border bg-pi-card px-4 text-pi-text" data-testid="topbar">
              <div className="flex h-16 items-center justify-between gap-2">
                {isPhone && (
                  <div className="flex min-w-0 items-center gap-2">
                    <Link href="/dashboard" aria-label="PiDeck" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[calc(var(--radius)*0.75)] bg-pi-brand">
                      <svg viewBox="0 0 24 24" className="h-5 w-5 text-pi-on-accent" aria-hidden fill="currentColor"><path d="M4 4h7v7H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 13h7v7H4z" /></svg>
                    </Link>
                    <PhoneHostButton />
                  </div>
                )}

                <HeaderStatus />

                <div className="flex items-center space-x-2 sm:space-x-3">
                  <PaletteButton onOpen={commands.openPalette} />
                  <RefreshControl />
                  <span className="hidden xl:inline-flex">
                    <AboutButton onOpen={openAbout} />
                  </span>
                  <ThemeToggle />
                  <span className="hidden xl:inline-flex">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button variant="outline" size="sm" className={iconButton} aria-label="Change password" asChild>
                          <Link href="/settings">
                            <KeySquare className="h-5 w-5" />
                          </Link>
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>Change Password</p>
                      </TooltipContent>
                    </Tooltip>
                  </span>
                  <RefreshButton onRefresh={() => void refreshAll()} />
                  <div className="relative xl:hidden" ref={moreRef}>
                    <Button
                      ref={moreBtnRef}
                      type="button"
                      variant="outline"
                      size="sm"
                      className={iconButton}
                      aria-label="More actions"
                      aria-expanded={moreOpen}
                      aria-haspopup="menu"
                      title="More actions"
                      onClick={() => setMoreOpen((o) => !o)}
                      data-testid="header-more-btn"
                    >
                      <MoreVertical className="h-5 w-5" />
                    </Button>
                    {moreOpen && (
                      <div
                        role="menu"
                        aria-label="More actions"
                        data-testid="header-more-menu"
                        className="absolute right-0 top-full z-30 mt-2 w-48 rounded-[var(--radius)] border border-pi-border bg-pi-card p-1.5 pi-elevated space-y-1"
                      >
                        <div className="flex items-center justify-between px-2 py-1 text-sm text-pi-text">
                          <span>About</span>
                          <AboutButton onOpen={openAbout} />
                        </div>
                        <Link
                          href="/settings"
                          role="menuitem"
                          onClick={() => setMoreOpen(false)}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-pi-text hover:bg-pi-card-hover"
                        >
                          <KeySquare className="h-4 w-4" aria-hidden="true" />
                          Change password
                        </Link>
                      </div>
                    )}
                  </div>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button variant="outline" size="sm" onClick={() => void logout()} aria-label="Logout" title="Sign out" className={iconButton} disabled={isLogoutPending}>
                        <LogOut className="h-5 w-5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      <p>Sign out</p>
                    </TooltipContent>
                  </Tooltip>
                </div>
              </div>
              {!isPhone && <PageNav current={current} />}
            </header>

            {user?.maintenance?.dbMigrationsPending && (
              <Suspense fallback={null}>
                <DbMigrationBanner />
              </Suspense>
            )}
            {user?.defaultPassword && (
              <div role="status" className="mx-4 mt-4 max-w-[78rem] rounded-[var(--radius)] xl:mx-auto border border-pi-warning px-4 py-2 text-center text-sm text-pi-text" data-testid="default-password-banner">
                The admin password is still the default (<code>admin</code>).{" "}
                <Link href="/settings" className="font-semibold underline">Change it in Settings</Link>.
              </div>
            )}
            {user?.transport?.insecureHttp && typeof window !== "undefined" && window.location.protocol === "http:" && (
              <div className="mx-4 mt-4 max-w-[78rem] rounded-[var(--radius)] xl:mx-auto border border-pi-warning px-4 py-2 text-center text-sm text-pi-text" data-testid="insecure-http-banner">
                Plain HTTP mode: the session cookie is sent unencrypted. Use only on a trusted LAN (docs/INSTALL.md).
              </div>
            )}
            {reboot.data?.rebootRequired && (
              <div role="status" className="mx-4 mt-4 max-w-[78rem] rounded-[var(--radius)] xl:mx-auto bg-red-700 px-4 py-2 text-center text-pi-on-accent pi-elevated" data-testid="reboot-banner">
                <span aria-hidden className="mr-2 inline-block h-2 w-2 rounded-full bg-pi-on-accent align-middle motion-safe:animate-pulse" />
                ⚠️ System reboot required to activate latest kernel updates
              </div>
            )}

            <main className="px-4 pt-6 pb-24 md:pb-8">
              <div className="mx-auto max-w-7xl">
                {isPhone && <PageNav current={current} phone />}
                {!isFleetPage(current) && (
                  <div className="mb-4">
                    <HostHeader />
                  </div>
                )}
                <Suspense fallback={<div className="pi-text-muted text-sm">Loading…</div>}>
                  <Page />
                </Suspense>
              </div>
            </main>
          </div>
        </div>
        {isPhone && <BottomNav view={view} />}
        {commands.dialogs}
        {about !== null && (
          <Suspense fallback={null}>
            <AboutModal open={about} onOpenChange={setAbout} returnFocusRef={aboutOpener} />
          </Suspense>
        )}
      </div>
    </TooltipProvider>
  );
}
