// Shell sidebar: the hosts, with their state. It picks the host; the header
// (page-nav.tsx) picks the page. Full labels from 1024 px, narrow rail with a small
// label under each icon at 768–1023 px, hidden below 768 px (the host list is then
// the Hosts sheet of the bottom bar). The rail/full choice is the `sidebar` pref,
// applied to <html data-sidebar> by the no-flash script, so it never flashes.
import { flushSync } from "react-dom";
import { Link } from "wouter";
import { Bell, ChevronDown, Monitor, PanelLeftClose, PanelLeftOpen, Server, Settings as SettingsIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useHosts } from "@/hosts/HostProvider";
import { hostHref, remoteTabs } from "@/hosts/host-path";
import { tileState } from "@/hosts/fleet-view";
import { useOverview } from "@/hosts/overview";
import { isFleetPage, useSelectedHost } from "@/hosts/selected-host";
import { alertsName, CountBadge, useOpenAlertCount } from "@/components/page-nav";
import { StateIcon, UnknownStateIcon } from "@/components/status";
import { useUiPrefs, useUiPrefsDispatch } from "@/prefs/UiPrefsProvider";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { OPEN_HOST_SWITCHER } from "@/components/host-switcher";

export type View =
  | { kind: "tab"; tab: string }
  | { kind: "hosts" }
  | { kind: "alerts" }
  | { kind: "audit" }
  | { kind: "remote"; hostId: string; tab: string };

/** The current page id used for aria-current: host tab name, or the hub page. */
export function viewId(view: View): string {
  if (view.kind === "tab") return view.tab;
  if (view.kind === "remote") return view.tab;
  return view.kind; // "hosts" | "alerts" | "audit"
}

/** Sidebar host list = the host switcher (kept testids: host-switcher, data-host). */
function HostList({ tab, onNavigate, bar = false, focusOnMount = false }: { tab: string; onNavigate?: () => void; bar?: boolean; focusOnMount?: boolean }) {
  const hosts = useHosts();
  const overview = useOverview();
  const selected = useSelectedHost();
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
    (listRef.current?.querySelector<HTMLElement>("a[data-selected]") ?? listRef.current?.querySelector<HTMLElement>("a"))?.focus();
  }, [open, focusRequest]);
  // Only keys pressed inside the list: an Escape meant for a dialog, a search
  // field or Edit mode must not collapse the sidebar or move focus.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open || (bar && e.key === "Escape")) return; // in the sheet Escape closes the sheet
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
  const onFleetPage = isFleetPage(tab);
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
            {/* The order is the hub's and never follows the state: a link must not move
                away under the pointer. Hosts with a problem are tinted instead. */}
            {list.map((h) => {
              const target = hostHref(h.id, onFleetPage ? "dashboard" : remoteTabs(h.logs).includes(tab) ? tab : "dashboard");
              const state = stateOf(h.id);
              const isSelected = h.id === selected.id;
              const isCurrent = isSelected && !onFleetPage;
              return (
                <li key={h.id}>
                  <Link
                    href={target}
                    data-host={h.id}
                    data-selected={isSelected || undefined}
                    aria-current={isCurrent ? "page" : undefined}
                    title={isSelected && onFleetPage ? `${h.label}: Dashboard, Apps and Logs open for this host` : undefined}
                    onClick={onNavigate}
                    className={cn(
                      "sg-nav-item flex items-center gap-2.5 rounded-[calc(var(--radius)*0.75)] px-2.5 py-2 text-sm",
                      // accent edge = the selected host; on a fleet-wide page only the edge stays
                      isSelected && "font-medium shadow-[inset_3px_0_0_var(--pi-accent-text)]",
                      isCurrent
                        ? "bg-pi-card-hover text-pi-text"
                        : state === "offline"
                          ? "bg-pi-error-soft/50 text-pi-text hover:bg-pi-card-hover"
                          : state === "attention"
                            ? "bg-pi-warning-soft/50 text-pi-text hover:bg-pi-card-hover"
                            : "text-pi-text-muted hover:bg-pi-card-hover hover:text-pi-text",
                    )}
                  >
                    {state ? <StateIcon state={state} /> : <UnknownStateIcon />}
                    <span className="sg-nav-label truncate">{h.label}</span>
                    {h.local && h.label.toLowerCase() !== "hub" && (
                      <span className={cn("sg-side-text ml-auto text-xs", isCurrent ? "text-pi-text" : "text-pi-text-muted")}>hub</span>
                    )}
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
  const prefs = useUiPrefs();
  const dispatch = useUiPrefsDispatch();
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
      <nav aria-label="Hosts" className="sg-nav-group min-h-0 flex-1 overflow-y-auto p-3">
        <HostList tab={viewId(view)} />
      </nav>
      {/* below lg the rail is fixed, so there is nothing to toggle */}
      <div className="hidden px-3 pb-3 lg:block">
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

/** Phone shell (<768 px): the fleet-wide pages and Hosts, which opens the host list
 *  as a sheet. The host's own pages are at the top of the page (PageNav). */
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
  // Escape closes the sheet and returns focus to the Hosts button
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
  const current = viewId(view);
  const openAlerts = useOpenAlertCount();
  const items = [
    { id: "hosts", label: "Fleet", href: "/hosts", icon: Server },
    { id: "alerts", label: "Alerts", href: "/alerts", icon: Bell, name: alertsName(openAlerts) },
    { id: "settings", label: "Settings", href: "/settings", icon: SettingsIcon },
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
            aria-label={it.name}
            className={cn(
              "relative flex flex-1 flex-col items-center gap-0.5 py-2 text-xs",
              current === it.id ? "font-semibold text-pi-accent-text" : "text-pi-text-muted",
            )}
          >
            <it.icon className="h-5 w-5" aria-hidden />
            {it.label}
            {it.id === "alerts" && <CountBadge count={openAlerts} className="absolute left-1/2 top-0.5 ml-1.5" />}
          </Link>
        ))}
        <button
          ref={moreBtnRef}
          type="button"
          aria-expanded={sheet}
          data-testid="bottom-more-btn"
          onClick={() => {
            setFocusHosts(false);
            setSheet((s) => !s);
          }}
          className={cn("flex flex-1 flex-col items-center gap-0.5 py-2 text-xs", sheet ? "font-semibold text-pi-accent-text" : "text-pi-text-muted")}
        >
          <Monitor className="h-5 w-5" aria-hidden />
          Hosts
        </button>
      </nav>
      {sheet && (
        <div
          role="dialog"
          aria-label="Hosts"
          data-testid="bottom-sheet"
          className="fixed inset-x-0 bottom-14 z-40 mx-2 rounded-[var(--radius)] border border-pi-border bg-pi-card p-3 pi-elevated md:hidden"
        >
          <HostList tab={current} onNavigate={() => setSheet(false)} bar focusOnMount={focusHosts} />
        </div>
      )}
    </>
  );
}
