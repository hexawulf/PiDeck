// 4.0 shell sidebar (direction B): icon chips, full labels from 1024 px, narrow
// rail with a small label under each icon at 768–1023 px, hidden below 768 px
// (the bottom navigation takes over). The rail/full choice is the `sidebar`
// pref, applied to <html data-sidebar> by the no-flash script, so it never flashes.
import { flushSync } from "react-dom";
import { Link } from "wouter";
import { Activity, Bell, ChevronDown, Clock, FileText, LayoutGrid, PanelLeftClose, PanelLeftOpen, Server, Settings as SettingsIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useHost, useHosts } from "@/hosts/HostProvider";
import { hostHref, remoteTabs } from "@/hosts/host-path";
import { tileState } from "@/hosts/fleet-view";
import { useOverview } from "@/hosts/overview";
import { StateIcon, UnknownStateIcon } from "@/components/status";
import { useUiPrefs, useUiPrefsDispatch } from "@/prefs/UiPrefsProvider";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { OPEN_HOST_SWITCHER } from "@/components/host-switcher";

export type View =
  | { kind: "tab"; tab: string }
  | { kind: "hosts" }
  | { kind: "alerts" }
  | { kind: "remote"; hostId: string; tab: string };

/** The current page id used for aria-current: host tab name, or the hub page. */
export function viewId(view: View): string {
  if (view.kind === "tab") return view.tab;
  if (view.kind === "remote") return view.tab;
  return view.kind; // "hosts" | "alerts"
}

function NavLink({
  href, active, icon: Icon, label, testid,
}: { href: string; active: boolean; icon: React.ElementType; label: string; testid?: string }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      data-testid={testid}
      className={cn(
        "sg-nav-item flex items-center gap-2.5 rounded-[calc(var(--radius)*0.75)] px-2.5 py-2 text-sm",
        active ? "bg-pi-accent font-medium text-pi-on-accent" : "text-pi-text-muted hover:bg-pi-card-hover hover:text-pi-text",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden />
      <span className="sg-nav-label truncate">{label}</span>
    </Link>
  );
}

/** Sidebar host list = the host switcher (kept testids: host-switcher, data-host). */
function HostList({ tab, onNavigate, bar = false, focusOnMount = false }: { tab: string; onNavigate?: () => void; bar?: boolean; focusOnMount?: boolean }) {
  const hosts = useHosts();
  const overview = useOverview();
  const host = useHost();
  const [open, setOpen] = useState(true);
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const wantsFocus = useRef(focusOnMount);
  const [focusRequest, setFocusRequest] = useState(0);
  // `g h` / palette "Open the host list": open the list and move focus to the current host.
  useEffect(() => {
    const onOpen = () => {
      wantsFocus.current = true;
      // Synchronous, so a key pressed right after `g h` (Escape, arrows) already reaches the list.
      flushSync(() => {
        setOpen(true);
        setFocusRequest((n) => n + 1);
      });
    };
    window.addEventListener(OPEN_HOST_SWITCHER, onOpen);
    return () => window.removeEventListener(OPEN_HOST_SWITCHER, onOpen);
  }, []);
  useLayoutEffect(() => {
    if (!open || !wantsFocus.current) return;
    wantsFocus.current = false;
    (listRef.current?.querySelector<HTMLElement>('a[aria-current="page"]') ?? listRef.current?.querySelector<HTMLElement>("a"))?.focus();
  }, [open, focusRequest]);
  // Only keys pressed inside the list: an Escape meant for a dialog, a search
  // field or Edit mode must not collapse the sidebar or move focus.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      btnRef.current?.focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const links = Array.from(listRef.current?.querySelectorAll<HTMLElement>("a") ?? []);
    const i = links.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? (i + 1) % links.length : (Math.max(i, 0) - 1 + links.length) % links.length;
    links[next]?.focus();
  };
  const list = hosts.data ?? [];
  const genAt = overview.data?.generatedAt ?? "";
  const stateOf = (id: string) => {
    const t = overview.data?.hosts.find((h) => h.id === id);
    return t ? tileState(t, genAt) : null; // not loaded yet: never claim "offline"
  };
  const onHubPage = tab === "hosts" || tab === "alerts"; // fleet-wide pages: no host is current
  return (
    <div data-testid={bar ? "host-switcher-bar" : "host-switcher"} className={bar ? "w-full" : ""} onKeyDown={onKeyDown}>
      <button
        ref={btnRef}
        type="button"
        aria-expanded={open}
        aria-label="Switch host"
        onClick={() => setOpen((o) => !o)}
        className={cn("sg-nav-item flex w-full items-center gap-2 rounded-[calc(var(--radius)*0.75)] px-2.5 py-2 text-xs font-semibold uppercase tracking-wide text-pi-text-muted", bar && "flex-row")}
      >
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", !open && "-rotate-90")} aria-hidden />
        <span className="sg-nav-label">Hosts</span>
      </button>
      {open && (
        <>
          <ul ref={listRef} role="list" aria-label="Hosts" className="mt-1 space-y-0.5">
            {/* "All hosts" is the FIRST entry so the host links arriving late (async
                /api/hosts) append below it and never move it (no layout shift). */}
            <li>
              <Link
                href="/hosts"
                onClick={onNavigate}
                data-testid="all-hosts-link"
                className="sg-nav-item flex items-center gap-2.5 rounded-[calc(var(--radius)*0.75)] px-2.5 py-2 text-sm text-pi-text-muted hover:bg-pi-card-hover hover:text-pi-text"
              >
                <LayoutGrid className="h-4 w-4 shrink-0" aria-hidden />
                <span className="sg-nav-label">All hosts</span>
              </Link>
            </li>
            {list.map((h) => {
              const target = hostHref(h.id, onHubPage ? "dashboard" : remoteTabs(h.logs).includes(tab) ? tab : "dashboard");
              const state = stateOf(h.id);
              const isCurrent = !onHubPage && h.id === host.id;
              return (
                <li key={h.id}>
                  <Link
                    href={target}
                    data-host={h.id}
                    aria-current={isCurrent ? "page" : undefined}
                    onClick={onNavigate}
                    className={cn(
                      "sg-nav-item flex items-center gap-2.5 rounded-[calc(var(--radius)*0.75)] px-2.5 py-2 text-sm",
                      isCurrent ? "bg-pi-darker font-medium text-pi-text" : "text-pi-text-muted hover:bg-pi-card-hover hover:text-pi-text",
                    )}
                  >
                    {state ? <StateIcon state={state} className="h-3.5 w-3.5" /> : <UnknownStateIcon className="h-3.5 w-3.5" />}
                    <span className="sg-nav-label truncate">{h.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

export function Sidebar({ view }: { view: View }) {
  const host = useHost();
  const hostSummary = useHosts().data?.find((h) => h.id === host.id);
  const tabs = host.isLocal ? ["dashboard", "apps", "logs"] : remoteTabs(hostSummary?.logs);
  const current = viewId(view);
  const prefs = useUiPrefs();
  const dispatch = useUiPrefsDispatch();
  const hostTabs = [
    { id: "dashboard", label: "Dashboard", icon: Activity },
    { id: "apps", label: "Apps", icon: LayoutGrid },
    { id: "logs", label: "Logs", icon: FileText },
  ].filter((t) => tabs.includes(t.id));
  const hubPages = [
    { id: "hosts", label: "Fleet", href: "/hosts", icon: Server },
    { id: "alerts", label: "Alerts", href: "/alerts", icon: Bell },
    { id: "cron", label: "Cron", href: "/cron", icon: Clock },
    { id: "settings", label: "Settings", href: "/settings", icon: SettingsIcon },
  ];
  return (
    <aside className="sg-sidebar hidden shrink-0 border-r border-pi-border bg-pi-card md:block" data-testid="sidebar">
      <div className="sg-sidebar-body sticky top-0 flex flex-col">
      <div className="flex h-16 items-center gap-2.5 border-b border-pi-border px-4">
        <Link href="/dashboard" tabIndex={-1} aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[calc(var(--radius)*0.75)] bg-pi-brand">
          <Server className="h-5 w-5 text-pi-on-accent" />
        </Link>
        <Link href="/dashboard" className="sg-side-text truncate text-lg font-bold text-pi-text hover:text-primary">
          PiDeck
        </Link>
      </div>
      <nav aria-label="Sections" data-testid="section-tabs" className="flex-1 space-y-5 overflow-y-auto p-3">
        <div>
          <p className="sg-side-text mb-1 px-2 text-[11px] font-semibold uppercase tracking-wide text-pi-text-muted">{host.isLocal ? "Hub host" : host.id}</p>
          <div className="space-y-0.5">
            {hostTabs.map((t) => (
              <NavLink key={t.id} href={hostHref(host.id, t.id)} active={current === t.id} icon={t.icon} label={t.label} />
            ))}
          </div>
        </div>
        <div>
          <p className="sg-side-text mb-1 px-2 text-[11px] font-semibold uppercase tracking-wide text-pi-text-muted">Hub</p>
          <div className="space-y-0.5">
            {hubPages.map((p) => (
              <NavLink key={p.id} href={p.href} active={current === p.id} icon={p.icon} label={p.label} />
            ))}
          </div>
        </div>
        <HostList tab={current} />
      </nav>
      {/* below lg the rail is fixed, so there is nothing to toggle */}
      <div className="hidden border-t border-pi-border p-3 lg:block">
        <button
          type="button"
          onClick={() => dispatch({ type: "setSidebar", sidebar: prefs.sidebar === "rail" ? "full" : "rail" })}
          aria-pressed={prefs.sidebar === "rail"}
          aria-label={prefs.sidebar === "rail" ? "Expand sidebar" : "Collapse sidebar to rail"}
          title={prefs.sidebar === "rail" ? "Expand sidebar" : "Collapse to rail"}
          data-testid="sidebar-toggle"
          className="sg-nav-item flex w-full items-center gap-2.5 rounded-[calc(var(--radius)*0.75)] px-2.5 py-2 text-sm text-pi-text-muted hover:bg-pi-card-hover hover:text-pi-text"
        >
          {prefs.sidebar === "rail" ? <PanelLeftOpen className="h-4 w-4 shrink-0" aria-hidden /> : <PanelLeftClose className="h-4 w-4 shrink-0" aria-hidden />}
          <span className="sg-nav-label">{prefs.sidebar === "rail" ? "Expand" : "Collapse"}</span>
        </button>
      </div>
      </div>
    </aside>
  );
}

/** Phone shell (<768 px): bottom navigation Fleet / Alerts / Logs / More; More
 *  opens the sheet with the host tabs, hub pages and the host list (host sheet). */
export function BottomNav({ view }: { view: View }) {
  const [sheet, setSheet] = useState(false);
  const [focusHosts, setFocusHosts] = useState(false);
  // `g h` on a phone: the host list lives in the sheet, so open that first.
  // While the sheet is open its own HostList handles the event.
  useEffect(() => {
    if (sheet) return;
    const onOpen = () => {
      flushSync(() => {
        setFocusHosts(true);
        setSheet(true);
      });
    };
    window.addEventListener(OPEN_HOST_SWITCHER, onOpen);
    return () => window.removeEventListener(OPEN_HOST_SWITCHER, onOpen);
  }, [sheet]);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  // Escape closes the sheet and returns focus to the More button
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSheet(false);
        moreBtnRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sheet]);
  const host = useHost();
  const hostSummary = useHosts().data?.find((h) => h.id === host.id);
  const tabs = host.isLocal ? ["dashboard", "apps", "logs"] : remoteTabs(hostSummary?.logs);
  const current = viewId(view);
  const items = [
    { id: "hosts", label: "Fleet", href: "/hosts", icon: Server },
    { id: "alerts", label: "Alerts", href: "/alerts", icon: Bell },
    { id: "logs", label: "Logs", href: tabs.includes("logs") ? hostHref(host.id, "logs") : "/logs", icon: FileText }, // a host without logs: the hub's
  ];
  return (
    <>
      <nav
        aria-label="Sections"
        data-testid="section-tabs"
        className="fixed inset-x-0 bottom-0 z-40 flex border-t border-pi-border bg-pi-card md:hidden"
      >
        {items.map((it) => (
          <Link
            key={it.id}
            href={it.href}
            aria-current={current === it.id ? "page" : undefined}
            className={cn(
              "flex flex-1 flex-col items-center gap-0.5 py-2 text-xs",
              current === it.id ? "font-semibold text-pi-accent-text" : "text-pi-text-muted",
            )}
          >
            <it.icon className="h-5 w-5" aria-hidden />
            {it.label}
          </Link>
        ))}
        <button
          ref={moreBtnRef}
          type="button"
          aria-expanded={sheet}
          aria-label="More"
          data-testid="bottom-more-btn"
          onClick={() => {
            setFocusHosts(false);
            setSheet((s) => !s);
          }}
          className={cn("flex flex-1 flex-col items-center gap-0.5 py-2 text-xs", sheet ? "font-semibold text-pi-accent-text" : "text-pi-text-muted")}
        >
          <ChevronDown className={cn("h-5 w-5 transition-transform", sheet && "rotate-180")} aria-hidden />
          More
        </button>
      </nav>
      {sheet && (
        <div
          role="dialog"
          aria-label="More"
          data-testid="bottom-sheet"
          className="fixed inset-x-0 bottom-14 z-40 mx-2 rounded-[var(--radius)] border border-pi-border bg-pi-card p-3 pi-elevated md:hidden"
        >
          <div className="grid grid-cols-2 gap-1">
            {[
              ...["dashboard", "apps", "logs"].filter((t) => tabs.includes(t)).map((t) => ({ id: t, label: t === "dashboard" ? "Dashboard" : t === "apps" ? "Apps" : "Logs", href: hostHref(host.id, t) })),
              { id: "cron", label: "Cron", href: "/cron" },
              { id: "settings", label: "Settings", href: "/settings" },
            ].map((l) => (
              <Link
                key={l.id}
                href={l.href}
                aria-current={current === l.id ? "page" : undefined}
                onClick={() => setSheet(false)}
                className={cn("rounded-md px-3 py-2 text-sm", current === l.id ? "bg-pi-accent font-medium text-pi-on-accent" : "text-pi-text hover:bg-pi-card-hover")}
              >
                {l.label}
              </Link>
            ))}
          </div>
          <div className="mt-2 border-t border-pi-border pt-2">
            <HostList tab={current} onNavigate={() => setSheet(false)} bar focusOnMount={focusHosts} />
          </div>
        </div>
      )}
    </>
  );
}
