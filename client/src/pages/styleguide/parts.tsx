// Shared building blocks for the /demo/styleguide mockups. Tokens only.
import { cn } from "@/lib/utils";
import { sampleIsStale, hostNeedsAttention } from "@/hosts/fleet-view";
import type { HostTile } from "@/hosts/overview";

export function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("rounded-[var(--radius)] border border-pi-border bg-pi-card text-pi-text [box-shadow:var(--sg-elevation)]", className)}
      {...props}
    />
  );
}

export function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-6">
      <div className="mb-3 flex items-baseline gap-3">
        <h2 id={`${id}-h`} className="text-lg font-semibold">{title}</h2>
        {note && <p className="text-xs text-pi-text-muted">{note}</p>}
      </div>
      {children}
    </section>
  );
}

export function StatusPill({ state }: { state: "healthy" | "attention" | "offline" }) {
  const map = {
    healthy: { dot: "bg-pi-success", label: "Healthy", cls: "text-pi-success" },
    attention: { dot: "bg-pi-warning", label: "Attention", cls: "text-pi-warning" },
    offline: { dot: "bg-pi-error", label: "Offline", cls: "text-pi-error" },
  } as const;
  const m = map[state];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border border-pi-border bg-pi-card px-2.5 py-0.5 text-xs font-medium", m.cls)}>
      <span className={cn("h-2 w-2 rounded-full", m.dot)} aria-hidden />
      {m.label}
    </span>
  );
}

export function Chip({ tone, children }: { tone: "ok" | "warn" | "fail" | "none"; children: React.ReactNode }) {
  const cls =
    tone === "ok" ? "bg-pi-success-soft text-pi-success"
    : tone === "warn" ? "bg-pi-warning-soft text-pi-warning"
    : tone === "fail" ? "bg-pi-error-soft text-pi-error"
    : "bg-pi-card-hover text-pi-text-muted";
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", cls)}>{children}</span>;
}

export function ScreenFrame({ title, width, children }: { title: string; width?: number; children: React.ReactNode }) {
  return (
    <figure className="overflow-hidden rounded-[var(--radius)] border border-pi-border bg-pi-darker [box-shadow:var(--sg-elevation)]">
      <figcaption className="flex items-center justify-between border-b border-pi-border bg-pi-card px-3 py-2 text-xs text-pi-text-muted">
        <span className="font-medium text-pi-text">{title}</span>
        <span>{width ? `${width} px frame` : "full width"}</span>
      </figcaption>
      <div className="bg-pi-dark" style={width ? { width, maxWidth: "100%", margin: "0 auto" } : undefined}>
        {children}
      </div>
    </figure>
  );
}

/** One host's visible state from the existing attention logic (runbook §2.6). */
export function hostState(h: Pick<HostTile, "status" | "alerts" | "sample">, generatedAt: string): "healthy" | "attention" | "offline" {
  if (h.status === "offline") return "offline";
  const stale = h.status === "online" && sampleIsStale(h.sample?.at, generatedAt);
  const attention = hostNeedsAttention({
    status: h.status,
    alertCount: h.alerts.length,
    sampleStale: stale || (h.status === "online" && !h.sample),
    servicesNeedAttention: false,
  });
  return attention ? "attention" : "healthy";
}

/** Small inline SVG area chart (the mockup chart; TimeSeriesChart stays on the real grid). */
export function MiniChart({ values, colorVar, label }: { values: number[]; colorVar: string; label: string }) {
  const w = 280, h = 64;
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - ((v - min) / span) * (h - 8) - 4}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-16 w-full" role="img" aria-label={label}>
      <polygon points={`0,${h} ${pts} ${w},${h}`} fill={colorVar} opacity={0.15} />
      <polyline points={pts} fill="none" stroke={colorVar} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
