import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Activity, Clock, FileText, Grid, Info, KeySquare, LogOut, MoreVertical, RefreshCw, Server, SettingsIcon } from "lucide-react";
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
import { HostSwitcher } from "@/components/host-switcher";
import { useHost, useHostSummary, useHosts } from "@/hosts/HostProvider";
import { compactUptime } from "@/lib/format";
import { hostHref, remoteTabs } from "@/hosts/host-path";
import { widgetQueryKey } from "@/widgets/useWidgetQuery";
// Route tabs are lazy chunks so /dashboard does not download LogViewer, Settings forms, or Cron.
const Dashboard = lazy(() => import("@/pages/dashboard"));
const LogViewer = lazy(() => import("@/components/log-viewer"));
const AppMonitor = lazy(() => import("@/components/app-monitor"));
const CronManager = lazy(() => import("@/components/cron-manager"));
const Settings = lazy(() => import("@/pages/settings"));
const HostsOverview = lazy(() => import("@/pages/hosts"));
const RemoteLogs = lazy(() => import("@/components/remote-logs"));
// Rarely used, heavier parts (S8): the About dialog pulls in radix-dialog and
// loads on the first click; the migration banner only when there is one.
const AboutModal = lazy(() => import("@/components/modals/about-modal"));
const DbMigrationBanner = lazy(() =>
  import("@/components/db-migration-banner").then((m) => ({ default: m.DbMigrationBanner })),
);
// The toast outlet loads right after the shell, not with it (S8): the toast store in use-toast is module-level,
// so a toast fired before the chunk arrives is rendered when the Toaster mounts.
const Toaster = lazy(() => import("@/components/ui/toaster").then((m) => ({ default: m.Toaster })));

const TABS = [
  { id: "dashboard", label: "Dashboard", icon: Activity, component: Dashboard },
  { id: "logs", label: "Logs", icon: FileText, component: LogViewer },
  { id: "apps", label: "Apps", icon: Grid, component: AppMonitor },
  { id: "cron", label: "Cron", icon: Clock, component: CronManager },
  { id: "settings", label: "Settings", icon: SettingsIcon, component: Settings },
] as const;
export type TabId = (typeof TABS)[number]["id"];

export const isTabId = (s: string | undefined): s is TabId => TABS.some((t) => t.id === s);

/** A remote host has Dashboard and Apps, plus Logs when its agent serves them (Cron, Settings belong to the hub). */
const tabsFor = (isLocal: boolean, logs?: boolean) => (isLocal ? TABS : TABS.filter((t) => remoteTabs(logs).includes(t.id)));

/**
 * Toast each alert once, naming its host ("pi-media: offline since 08:12"),
 * and once more when an alert this tab saw open is resolved.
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
        toast({ title: a.severity === "critical" ? "Host alert" : "System Alert", description: alertText(a), variant: "destructive", duration: 10000 });
      } else if (a.resolvedAt && openSeen.current.delete(a.id)) {
        toast({ title: "Resolved", description: resolvedText(a), duration: 6000 });
      }
    }
    const listed = new Set(alerts.map((a) => a.id));
    for (const id of [...openSeen.current]) if (!listed.has(id)) openSeen.current.delete(id);
  }, [alerts, toast]);

  return null;
}

/**
 * Header status (online dot + uptime) owns the 5 s /api/system/info poll itself,
 * so AppShell does not re-render the whole tab tree on every poll (S6).
 */
function HeaderStatus() {
  const systemInfo = useSystemInfo();
  return (
    <div className="hidden items-center space-x-4 md:flex">
      <div className="flex items-center space-x-2">
        <div className="h-2 w-2 animate-pulse rounded-full bg-pi-success" />
        <span className="whitespace-nowrap text-sm pi-text-muted">System Online</span>
      </div>
      {systemInfo.data?.uptime && (
        <div className="hidden whitespace-nowrap text-sm pi-text-muted xl:block" title={`Uptime: ${systemInfo.data.uptime}`} data-testid="header-uptime">
          Up {compactUptime(systemInfo.data.uptime)}
        </div>
      )}
    </div>
  );
}

/** Refresh button owns its own /api/system/info subscription for the spin state (S6). */
function RefreshButton({ onRefresh }: { onRefresh: () => void }) {
  const systemInfo = useSystemInfo();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          onClick={onRefresh}
          className={iconButton}
          aria-label="Refresh"
          title="Refresh all metrics"
          disabled={systemInfo.isFetching}
        >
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

/**
 * Header + tab links + the active tab. Mounted once under /:tab, so switching
 * tabs swaps only <main> and each tab's queries poll only while it is shown.
 */
/** "hosts" = the All hosts overview (/hosts): the hub's page, no tab selected. */
export default function AppShell({ tab }: { tab: TabId | "hosts" }) {
  const { logout, isLogoutPending, user } = useAuth();
  const refreshAll = useRefreshAll();
  const host = useHost();
  const hostSummary = useHostSummary(host.id);
  const multiHost = (useHosts().data?.length ?? 0) > 1; // the host switcher is shown (same rule as HostSwitcher)
  const hostLabel = hostSummary?.label ?? host.id;
  const reboot = useQuery<{ rebootRequired?: boolean }>({ queryKey: widgetQueryKey(host.id, "/api/reboot-check") });
  const commands = useCommandCenter();
  const tabs = tabsFor(host.isLocal, hostSummary?.logs);
  const current =
    tab === "hosts"
      ? { label: "All hosts", component: HostsOverview }
      : tab === "logs" && !host.isLocal
        ? { label: "Logs", component: RemoteLogs }
        : TABS.find((t) => t.id === tab)!;
  const Page = current.component;
  const [moreOpen, setMoreOpen] = useState(false);
  const [about, setAbout] = useState<boolean | null>(null); // null = never opened: the dialog isn't loaded
  const aboutOpener = useRef<HTMLElement | null>(null);
  const openAbout = (button: HTMLElement) => {
    aboutOpener.current = button;
    setAbout(true);
  };
  const moreRef = useRef<HTMLDivElement>(null);
  const activeTabRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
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
    activeTabRef.current?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [tab]);

  useEffect(() => {
    const base = tab === "dashboard" ? "PiDeck" : `${current.label} · PiDeck`;
    document.title = host.isLocal ? base : `${hostLabel} · ${base}`;
  }, [tab, current.label, host.isLocal, hostLabel]);

  return (
    <TooltipProvider>
      <Suspense fallback={null}>
        <Toaster />
      </Suspense>
      <div className="min-h-screen bg-pi-dark">
      <AlertToasts />
      <header className="z-10 w-full bg-pi-dark px-4 py-3 text-pi-text shadow-md">
        <div className="mx-auto max-w-7xl sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between">
            <div className="flex items-center space-x-3">
              {/* The tile is the visible logo link below sm, where the name is screen-reader only. */}
              <Link href="/dashboard" tabIndex={-1} aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-pi-brand">
                <Server className="h-5 w-5 text-pi-on-accent" />
              </Link>
              <div>
                <h1 className="text-xl font-bold">
                  <Link href="/dashboard" className="pi-text hover:text-primary sr-only sm:not-sr-only">
                    PiDeck
                  </Link>
                </h1>
                {/* With several hosts the switcher names the machine; the subtitle would only crowd the header. */}
                {!multiHost && <p className="hidden whitespace-nowrap text-sm pi-text-muted sm:block">Raspberry Pi Admin</p>}
              </div>
              <span className="hidden sm:block">
                <HostSwitcher tab={tab} />
              </span>
            </div>

            <HeaderStatus />

            <div className="flex items-center space-x-2 sm:space-x-3">
              <PaletteButton onOpen={commands.openPalette} />
              <RefreshControl />
              <span className="hidden xl:inline-flex">
                <AboutButton onOpen={openAbout} />
              </span>
              <ThemeToggle />
              {/* Full icon bar at xl (>=1280px); below xl secondary actions collapse into More menu. */}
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
                    className="absolute right-0 top-full z-30 mt-2 w-48 rounded-lg border border-pi-border bg-pi-card p-1.5 shadow-lg space-y-1"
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
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void logout()}
                    aria-label="Logout"
                    title="Sign out"
                    className={iconButton}
                    disabled={isLogoutPending}
                  >
                    <LogOut className="h-5 w-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <p>Sign out</p>
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>
      </header>

      {user?.maintenance?.dbMigrationsPending && (
        <Suspense fallback={null}>
          <DbMigrationBanner />
        </Suspense>
      )}
      {user?.defaultPassword && (
        <div role="status" className="mx-4 mt-4 max-w-[78rem] rounded-xl xl:mx-auto border border-pi-warning px-4 py-2 text-center text-sm text-pi-text" data-testid="default-password-banner">
          The admin password is still the default (<code>admin</code>).{" "}
          <Link href="/settings" className="font-semibold underline">Change it in Settings</Link>.
        </div>
      )}
      {user?.transport?.insecureHttp && typeof window !== "undefined" && window.location.protocol === "http:" && (
        <div className="mx-4 mt-4 max-w-[78rem] rounded-xl xl:mx-auto border border-pi-warning px-4 py-2 text-center text-sm text-pi-text" data-testid="insecure-http-banner">
          Plain HTTP mode: the session cookie is sent unencrypted. Use only on a trusted LAN (docs/INSTALL.md).
        </div>
      )}
      {reboot.data?.rebootRequired && (
        // The banner itself never fades: a pulsing background drops the text below AA
        // contrast for half of every cycle. Only the small dot pulses, and only when motion is allowed.
        <div role="status" className="mx-4 mt-4 max-w-[78rem] rounded-xl xl:mx-auto bg-red-700 px-4 py-2 text-center text-pi-on-accent shadow-lg" data-testid="reboot-banner">
          <span aria-hidden className="mr-2 inline-block h-2 w-2 rounded-full bg-pi-on-accent align-middle motion-safe:animate-pulse" />
          ⚠️ System reboot required to activate latest kernel updates
        </div>
      )}

      <main className="pt-6">
        <div className="mx-auto max-w-7xl px-4">
          <div className="sm:hidden">
            <HostSwitcher tab={tab} variant="bar" />
          </div>
          <div className="relative mb-8">
            <nav
              aria-label="Sections"
              data-testid="section-tabs"
              className="flex space-x-1 overflow-x-auto rounded-xl bg-pi-card p-1 pr-6 sm:pr-1"
            >
              {tabs.map(({ id, label, icon: Icon }) => (
                <Link
                  key={id}
                  ref={id === tab ? activeTabRef : undefined}
                  href={hostHref(host.id, id)}
                  aria-current={id === tab ? "page" : undefined}
                  className={cn("tab-button flex shrink-0 items-center space-x-2 whitespace-nowrap", id === tab && "active")}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden />
                  <span>{label}</span>
                </Link>
              ))}
            </nav>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-8 rounded-r-xl bg-gradient-to-l from-pi-card to-transparent sm:hidden"
            />
          </div>
          <div className="tab-content pb-8">
            <Suspense fallback={<div className="pi-text-muted text-sm">Loading…</div>}>
              <Page />
            </Suspense>
          </div>
        </div>
      </main>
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
