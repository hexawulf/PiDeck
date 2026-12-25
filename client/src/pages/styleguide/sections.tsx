// Tokens + components sections of /demo/styleguide. Contrast ratios are computed
// live with the WCAG formula (same as the run's contrast.mjs evidence script).
import { Check, AlertTriangle, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sparkline } from "@/components/widgets/Sparkline";
import { ErrorNotice, WidgetSkeleton } from "@/widgets/WidgetFrame";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import { DIRECTIONS, contrastRatio, tokenHex, tokenRgb, type DirectionId, type DirectionTokens } from "./tokens";
import { Card, Chip, StatusPill } from "./parts";

const SWATCHES: { key: keyof DirectionTokens; label: string }[] = [
  { key: "dark", label: "page bg" }, { key: "darker", label: "inset" }, { key: "card", label: "card" },
  { key: "border", label: "border" }, { key: "text", label: "text" }, { key: "muted", label: "muted" },
  { key: "accentFill", label: "accent fill" }, { key: "accentText", label: "accent text" }, { key: "onAccent", label: "on accent" },
  { key: "success", label: "success" }, { key: "warning", label: "warning" }, { key: "error", label: "error" },
  { key: "successSoft", label: "success soft" }, { key: "warningSoft", label: "warning soft" }, { key: "errorSoft", label: "error soft" },
  { key: "chart1", label: "chart 1" }, { key: "chart2", label: "chart 2" }, { key: "chart3", label: "chart 3" }, { key: "chart4", label: "chart 4" },
];
const PAIRS: [keyof DirectionTokens, keyof DirectionTokens, number][] = [
  ["text", "card", 4.5], ["muted", "card", 4.5], ["accentText", "card", 4.5], ["onAccent", "accentFill", 4.5],
  ["success", "card", 4.5], ["warning", "card", 4.5], ["error", "card", 4.5],
  ["success", "successSoft", 4.5], ["warning", "warningSoft", 4.5], ["error", "errorSoft", 4.5],
  ["chart1", "card", 3], ["chart2", "card", 3], ["chart3", "card", 3], ["chart4", "card", 3],
];

export function TokensSection({ dir }: { dir: DirectionId }) {
  return (
    <div className="space-y-4">
      {(["light", "dark"] as const).map((theme) => (
        <Card key={theme} className="p-4">
          <h3 className="mb-3 text-sm font-semibold capitalize">{theme}</h3>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" data-testid={`sg-swatches-${theme}`}>
            {SWATCHES.map(({ key, label }) => (
              <li key={key} className="flex items-center gap-2">
                <span
                  className="h-8 w-8 shrink-0 rounded-[calc(var(--radius)/2)] border border-pi-border"
                  style={{ background: tokenHex(dir, theme, key) }}
                  aria-hidden
                />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-medium">{label}</span>
                  <span className="block text-[11px] text-pi-text-muted tabular-nums">{tokenHex(dir, theme, key)}</span>
                </span>
              </li>
            ))}
          </ul>
          <table className="mt-4 w-full table-fixed text-xs" data-testid={`sg-contrast-${theme}`}>
            <thead>
              <tr className="text-left text-pi-text-muted">
                <th className="pb-1 pr-2 font-medium">pair</th>
                <th className="pb-1 pr-2 font-medium">ratio</th>
                <th className="pb-1 font-medium">min</th>
              </tr>
            </thead>
            <tbody>
              {PAIRS.map(([fg, bg, min]) => {
                const r = contrastRatio(tokenRgb(dir, theme, fg), tokenRgb(dir, theme, bg));
                return (
                  <tr key={`${fg}/${bg}`} className="border-t border-pi-border">
                    <td className="py-1 pr-2 text-pi-text">{fg} on {bg}</td>
                    <td className={cn("py-1 pr-2 tabular-nums", r >= min ? "text-pi-success" : "text-pi-error")}>{r.toFixed(2)}:1</td>
                    <td className="py-1 text-pi-text-muted">{min}:1</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      ))}
      <p className="text-xs text-pi-text-muted">
        Radius {DIRECTIONS[dir].light.radius}, elevation {String(DIRECTIONS[dir].light.elevation)}. All ratios computed (WCAG relative luminance); targets: text 4.5:1, graphical 3:1.
      </p>
    </div>
  );
}

export function ComponentsSection() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="p-4">
        <h3 className="mb-3 text-sm font-semibold">Buttons</h3>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm">Default</Button>
          <Button size="sm" variant="outline">Outline</Button>
          <Button size="sm" variant="destructive">Destructive</Button>
          <Button size="sm" variant="ghost">Ghost</Button>
          <Button size="sm" variant="secondary">Secondary</Button>
          <Button size="sm" disabled>Disabled</Button>
        </div>
        <h3 className="mb-3 mt-5 text-sm font-semibold">Status</h3>
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill state="healthy" />
          <StatusPill state="attention" />
          <StatusPill state="offline" />
          <StatusPill state="away" />
          <Chip tone="ok"><Check className="h-3 w-3" aria-hidden /> 4/4 services</Chip>
          <Chip tone="warn"><AlertTriangle className="h-3 w-3" aria-hidden /> 1 down</Chip>
          <Chip tone="fail"><ShieldAlert className="h-3 w-3" aria-hidden /> 1 failed</Chip>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-pi-accent px-2.5 py-0.5 text-xs font-medium text-pi-on-accent">Live</span>
        </div>
      </Card>
      <Card className="p-4">
        <h3 className="mb-3 text-sm font-semibold">Inputs</h3>
        <div className="space-y-2">
          <Input placeholder="Search hosts…" aria-label="Search hosts" />
          <div className="flex gap-2">
            <select aria-label="Sort" className="h-9 rounded-[calc(var(--radius)/1.5)] border border-pi-border bg-pi-card px-2 text-sm text-pi-text" defaultValue="attention">
              <option value="attention">Attention first</option>
              <option value="name">Name (A–Z)</option>
            </select>
            <Button size="sm" variant="outline">Filter</Button>
          </div>
        </div>
        <h3 className="mb-3 mt-5 text-sm font-semibold">Table</h3>
        <table className="w-full table-fixed text-sm">
          <thead>
            <tr className="border-b border-pi-border text-left text-xs text-pi-text-muted">
              <th className="pb-1 pr-2 font-medium">Host</th>
              <th className="pb-1 pr-2 font-medium">CPU</th>
              <th className="pb-1 font-medium">State</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-pi-border">
              <td className="py-1.5 pr-2 truncate">hub</td>
              <td className="py-1.5 pr-2 tabular-nums">25%</td>
              <td className="py-1.5"><StatusPill state="healthy" /></td>
            </tr>
            <tr>
              <td className="py-1.5 pr-2 truncate">nas</td>
              <td className="py-1.5 pr-2 tabular-nums">18%</td>
              <td className="py-1.5"><StatusPill state="attention" /></td>
            </tr>
          </tbody>
        </table>
        <h3 className="mb-3 mt-5 text-sm font-semibold">Sparkline</h3>
        <div className="w-40">
          <Sparkline values={[12, 18, 15, 22, 19, 28, 24, 31, 26, 33, 29, 38, 34, 41, 36, 44]} min={0} max={100} label="CPU trend" />
        </div>
      </Card>
    </div>
  );
}

/** 4.0 states section (G5): loading skeleton, empty state with next step, error
 *  card with retry, the "Updated N s ago" data-age chip and the calm alert toast. */
export function StatesSection() {
  return (
    <div className="grid gap-4 md:grid-cols-2" data-testid="sg-states">
      <Card className="p-4">
        <h3 className="mb-2 text-sm font-semibold">Loading — sized like the content</h3>
        <WidgetSkeleton />
      </Card>
      <Card className="p-4">
        <h3 className="mb-2 text-sm font-semibold">Empty — names the next step</h3>
        <div className="space-y-1.5" data-testid="sg-state-empty">
          <p className="text-pi-text-muted">No log entries found</p>
          <Link href="/logs" className="inline-block rounded-sm text-sm font-medium text-pi-accent-text hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent">
            Pick a log from the list
          </Link>
        </div>
      </Card>
      <Card className="p-4">
        <h3 className="mb-2 text-sm font-semibold">Error — with retry</h3>
        <ErrorNotice summary="Widget failed" details="demo error for the styleguide" onRetry={() => {}} />
      </Card>
      <Card className="p-4 space-y-3">
        <h3 className="text-sm font-semibold">Data age + calm toast</h3>
        <p className="text-sm pi-text-muted" data-testid="sg-state-age">Updated 12 s ago</p>
        <div className="flex items-start gap-2 rounded-md border border-pi-error bg-pi-card p-3 text-sm" data-testid="sg-state-toast" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-pi-error" aria-hidden />
          <div>
            <p className="font-medium">System Alert</p>
            <p className="text-pi-text-muted text-xs">nas: disk usage above 90% (93.9%)</p>
          </div>
        </div>
      </Card>
    </div>
  );
}
