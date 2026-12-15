import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { Check, ChevronDown, LayoutGrid } from "lucide-react";
import { cn } from "@/lib/utils";
import { useHost, useHosts, type HostSummary } from "@/hosts/HostProvider";
import { formatLastSeen, hostHref, remoteTabs } from "@/hosts/host-path";

/** `g h` and the palette open the switcher through this window event. */
export const OPEN_HOST_SWITCHER = "pideck:open-host-switcher";

const DOT: Record<HostSummary["status"], string> = {
  online: "bg-pi-success",
  offline: "bg-pi-text-muted",
  "auth-error": "bg-pi-error",
  "version-mismatch": "bg-pi-warning",
};

/** Online, but an agent < 2.5: the hub can't record its history (amber). */
export const needsAgentUpdate = (h: Pick<HostSummary, "status" | "history">) => h.status === "online" && h.history === "unsupported";

/** Screen-reader and tooltip text for a host's status. */
export function hostStatusText(h: HostSummary, hubVersion?: string | null): string {
  switch (h.status) {
    case "online":
      return needsAgentUpdate(h) ? "online — update the agent for history" : "online";
    case "offline":
      return `offline, last seen ${formatLastSeen(h.lastSeen)}`;
    case "auth-error":
      return "can't authenticate — check its token";
    case "version-mismatch":
      return `version mismatch — update the agent (agent ${h.version ?? "?"}${hubVersion ? `, hub ${hubVersion}` : ""})`;
  }
}

export function StatusDot({ host, hubVersion }: { host: HostSummary; hubVersion?: string | null | undefined }) {
  return (
    <span
      className={cn("inline-block h-2 w-2 shrink-0 rounded-full", needsAgentUpdate(host) ? "bg-pi-warning" : DOT[host.status])}
      title={hostStatusText(host, hubVersion)}
      aria-hidden
      data-status={host.status}
      data-history={host.history}
    />
  );
}

/** The tab to open on another host: the same tab when it has it, else its dashboard (also from /hosts). */
export function tabOnHost(currentTab: string, hostId: string, hasLogs = false): string {
  if (currentTab === "hosts") return "dashboard";
  return hostId === "local" || remoteTabs(hasLogs).includes(currentTab) ? currentTab : "dashboard";
}

/**
 * Host switcher (plan › UI): a disclosure button listing every host with a
 * status dot. Rendered only when the hub has remote hosts. `header` sits in
 * the header from sm up; below sm the header is full, so `bar` renders as a
 * full-width row above the tabs instead (app-shell shows one or the other).
 * Keyboard: Enter/Space open, ↑/↓ move, Esc closes and returns focus.
 */
export function HostSwitcher({ tab, variant = "header" }: { tab: string; variant?: "header" | "bar" }) {
  const host = useHost();
  const { data: hosts } = useHosts();
  const [open, setOpen] = useState(false);
  const [, navigate] = useLocation();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const focusList = useRef(false); // opened from the keyboard (g h / palette): move focus into the list

  useEffect(() => {
    const onOpen = () => {
      if (!root.current || root.current.offsetParent === null) return; // the hidden variant
      focusList.current = true;
      setOpen(true);
    };
    window.addEventListener(OPEN_HOST_SWITCHER, onOpen);
    return () => window.removeEventListener(OPEN_HOST_SWITCHER, onOpen);
  }, []);

  // Synchronously bind focus + Escape/pointerdown before paint so an immediate
  // Escape right after `g h` never races a passive useEffect.
  useLayoutEffect(() => {
    if (!open) return;
    if (focusList.current) {
      focusList.current = false;
      list.current?.querySelector<HTMLElement>('[aria-current="true"], a')?.focus();
    }
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    // Esc closes wherever focus is, and stops there (no dashboard Edit-mode exit).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  if (!hosts || hosts.length < 2) return null;
  const current = hosts.find((h) => h.id === host.id);
  const hubVersion = hosts.find((h) => h.local)?.version;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const links = Array.from(list.current?.querySelectorAll<HTMLElement>("a") ?? []);
    const i = links.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? (i + 1) % links.length : (i - 1 + links.length) % links.length;
    links[i < 0 ? 0 : next]?.focus();
  };

  return (
    <div
      ref={root}
      className={cn("relative", variant === "bar" && "mb-4 w-full")}
      onKeyDown={onKeyDown}
      data-testid={variant === "bar" ? "host-switcher-bar" : "host-switcher"}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={tab === "hosts" ? "All hosts. Switch host" : `Host: ${current?.label ?? host.id}, ${current ? hostStatusText(current, hubVersion) : "unknown"}. Switch host`}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "inline-flex h-9 items-center gap-2 rounded-md border border-pi-border px-2 text-sm text-pi-text hover:bg-pi-card-hover",
          variant === "bar" ? "w-full bg-pi-card" : "max-w-[14rem]",
        )}
      >
        {current && tab !== "hosts" && <StatusDot host={current} hubVersion={hubVersion} />}
        {variant === "bar" && <span className="text-pi-text-muted">Host:</span>}
        <span className="truncate">{tab === "hosts" ? "All hosts" : current?.label ?? host.id}</span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-pi-text-muted", variant === "bar" && "ml-auto")} aria-hidden />
      </button>
      {open && (
        <ul
          ref={list}
          id={listId}
          aria-label="Hosts"
          className={cn(
            "absolute left-0 z-30 mt-1 overflow-hidden rounded-md border border-pi-border bg-pi-card py-1 text-sm text-pi-text shadow-lg",
            variant === "bar" ? "w-full" : "w-64",
          )}
        >
          {hosts.map((h) => {
            const isCurrent = tab !== "hosts" && h.id === host.id;
            return (
              <li key={h.id}>
                <Link
                  href={hostHref(h.id, tabOnHost(tab, h.id, h.logs))}
                  aria-current={isCurrent ? "true" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    setOpen(false);
                    navigate(hostHref(h.id, tabOnHost(tab, h.id, h.logs)));
                    button.current?.focus();
                  }}
                  className="flex items-center gap-2 px-3 py-2 hover:bg-pi-card-hover focus:bg-pi-card-hover focus:outline-none"
                  data-host={h.id}
                >
                  <StatusDot host={h} hubVersion={hubVersion} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {h.label}
                      {h.local && <span className="text-pi-text-muted"> · this hub</span>}
                      {h.fixture && <span className="ml-1.5 rounded bg-pi-darker px-1 py-0.5 text-[10px] text-pi-text-muted">synthetic</span>}
                    </span>
                    <span className="block truncate text-xs text-pi-text-muted">{hostStatusText(h, hubVersion)}</span>
                  </span>
                  {isCurrent && <Check className="h-4 w-4 shrink-0 text-pi-accent-text" aria-hidden />}
                </Link>
              </li>
            );
          })}
          <li className="mt-1 border-t border-pi-border pt-1">
            <Link
              href="/hosts"
              aria-current={tab === "hosts" ? "true" : undefined}
              onClick={(e) => {
                e.preventDefault();
                setOpen(false);
                navigate("/hosts");
                button.current?.focus();
              }}
              className="flex items-center gap-2 px-3 py-2 hover:bg-pi-card-hover focus:bg-pi-card-hover focus:outline-none"
              data-testid="all-hosts-link"
            >
              <LayoutGrid className="h-4 w-4 shrink-0 text-pi-text-muted" aria-hidden />
              <span className="flex-1">All hosts</span>
            </Link>
          </li>
        </ul>
      )}
    </div>
  );
}
