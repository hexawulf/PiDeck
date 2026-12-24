// Filter, export and paging controls shared by the alert history and the audit log.
import { useId, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { saveText } from "@/components/logview/download";
import { toast } from "@/hooks/use-toast";
import { clientFetch, isDemoInterceptorActive } from "@/lib/queryClient";
import { cn } from "@/lib/utils";

const FIELD = "h-10 w-full rounded-md border border-pi-border bg-pi-input px-2 text-sm text-pi-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent";

function Field({ label, className, children }: { label: string; className?: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <label htmlFor={id} className="block text-xs text-pi-text-muted">{label}</label>
      {children(id)}
    </div>
  );
}

export function Choice({ label, value, options, onChange }: { label: string; value: string; options: readonly (readonly [value: string, text: string])[]; onChange: (value: string) => void }) {
  return (
    <Field label={label}>
      {(id) => (
        <select id={id} className={FIELD} value={value} onChange={(e) => onChange(e.target.value)}>
          {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
        </select>
      )}
    </Field>
  );
}

export function TextField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <Field label={label}>{(id) => <input id={id} type="search" maxLength={100} className={FIELD} value={value} onChange={(e) => onChange(e.target.value)} />}</Field>;
}

const DAY_MS = 86_400_000;
const RANGES = [["", "All"], ["1", "Last 24 hours"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["days", "Choose days…"]] as const;
/** A day in the reader's own time zone, its start or its last millisecond. */
const dayEdge = (day: string, end: boolean): string => {
  const at = new Date(`${day}T${end ? "23:59:59.999" : "00:00:00"}`);
  return Number.isNaN(at.getTime()) ? "" : at.toISOString();
};

/** Time range: the last days, or from one day to another. */
export function TimeRange({ onChange }: { onChange: (range: { from: string; to: string }) => void }) {
  const [range, setRange] = useState("");
  const [days, setDays] = useState({ from: "", to: "" });
  const pick = (value: string) => {
    setRange(value);
    if (value === "days") onChange({ from: days.from && dayEdge(days.from, false), to: days.to && dayEdge(days.to, true) });
    else onChange({ from: value && new Date(Date.now() - Number(value) * DAY_MS).toISOString(), to: "" });
  };
  const pickDay = (edge: "from" | "to", value: string) => {
    const next = { ...days, [edge]: value };
    setDays(next);
    onChange({ from: next.from && dayEdge(next.from, false), to: next.to && dayEdge(next.to, true) });
  };
  return (
    <>
      <Choice label="Time" value={range} options={RANGES} onChange={pick} />
      {range === "days" && (["from", "to"] as const).map((edge) => (
        <Field key={edge} label={edge === "from" ? "From" : "To"}>
          {(id) => <input id={id} type="date" className={FIELD} value={days[edge]} max={edge === "from" ? days.to || undefined : undefined} min={edge === "to" ? days.from || undefined : undefined} onChange={(e) => pickDay(edge, e.target.value)} />}
        </Field>
      ))}
    </>
  );
}

/** The browser saves the file while it arrives; the demo has no server, so it answers from the page, and without a link that a new tab could open. */
export function ExportLink({ href, format, fileName, disabled }: { href: string; format: string; fileName: string; disabled: boolean }) {
  const demoSave = async () => {
    const res = await clientFetch(href);
    if (!res.ok) return void toast({ title: "Could not export", variant: "destructive" });
    saveText(await res.text(), fileName);
  };
  const label = <><Download className="mr-1 h-4 w-4" aria-hidden /> {format}</>;
  if (disabled) return <Button variant="outline" disabled aria-label={`Export as ${format}`}>{label}</Button>;
  const names = { "aria-label": `Export as ${format}`, "data-testid": `export-${format.toLowerCase()}` };
  if (isDemoInterceptorActive()) return <Button variant="outline" onClick={() => void demoSave()} {...names}>{label}</Button>;
  return <Button variant="outline" asChild><a href={href} download {...names}>{label}</a></Button>;
}

/** What is shown of how many, and the older ones. */
export function Older({ shown, total, more, loading, error, onMore }: { shown: number; total: number | null; more: boolean; loading: boolean; error: boolean; onMore: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 pt-3">
      <p role="status" className="text-xs text-pi-text-muted" data-testid="records-shown">
        {total === null ? `${shown.toLocaleString("en")} shown` : `${shown.toLocaleString("en")} of ${total.toLocaleString("en")} shown`}
      </p>
      {more && <Button variant="outline" onClick={onMore} disabled={loading}>{loading ? "Loading…" : "Show older"}</Button>}
      {error && <p role="alert" className="text-sm text-pi-error">Could not load the older entries.</p>}
    </div>
  );
}
