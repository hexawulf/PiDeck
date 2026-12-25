// One status visual for the whole app: every state has its own icon AND colour
// (never colour alone). Used by the sidebar, fleet cards/table, counts and the
// dashboard host header.
import { AlertTriangle, CheckCircle2, CircleDashed, CloudOff, Moon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { HostState } from "@/hosts/fleet-view";

const STATE_META: Record<HostState, { icon: typeof CheckCircle2; cls: string; label: string }> = {
  healthy: { icon: CheckCircle2, cls: "text-pi-success", label: "Healthy" },
  attention: { icon: AlertTriangle, cls: "text-pi-warning", label: "Attention" },
  offline: { icon: CloudOff, cls: "text-pi-error", label: "Offline" },
  // a workstation that is switched off: calm on purpose
  away: { icon: Moon, cls: "text-pi-text-muted", label: "Off" },
};

export function StateIcon({ state, className }: { state: HostState; className?: string }) {
  const { icon: Icon, cls, label } = STATE_META[state];
  // lucide props don't take title/data-*, so the state lives on a wrapper span
  return (
    <span data-state={state} title={label} className="inline-flex shrink-0">
      <Icon className={cn("h-4 w-4", cls, className)} aria-hidden />
    </span>
  );
}

/** The state is not known yet (the overview is still loading). */
export function UnknownStateIcon({ className }: { className?: string }) {
  return (
    <span title="Loading state" className="inline-flex shrink-0">
      <CircleDashed className={cn("h-4 w-4 text-pi-text-muted", className)} aria-hidden />
    </span>
  );
}

/** Pill with icon + label + state colour; the border keeps it readable on any surface. */
export function StateBadge({ state, className }: { state: HostState; className?: string }) {
  const { icon: Icon, cls, label } = STATE_META[state];
  return (
    <span
      data-state={state}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border border-pi-border bg-pi-card px-2.5 py-0.5 text-xs font-medium",
        cls,
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {label}
    </span>
  );
}
