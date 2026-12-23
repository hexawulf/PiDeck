// The History tab of the Alerts page (lazy): every alert of the last PIDECK_ALERT_DAYS.
import { useState } from "react";
import { z } from "zod/mini";
import { Choice, ExportLink, Older, TimeRange } from "@/components/records/controls";
import { RecordCell, RecordTable } from "@/components/records/table";
import { filterQuery, useRecords } from "@/components/records/use-records";
import { alertText, type AlertView } from "@/hooks/use-alerts";
import { formatDuration, formatStamp } from "@/lib/format";
import { cn } from "@/lib/utils";

const URL = "/api/alerts/history";
const pageSchema = z.object({
  items: z.array(z.object({
    id: z.number(), hostId: z.string(), hostLabel: z.string(), type: z.string(), severity: z.string(), message: z.string(),
    startedAt: z.string(), resolvedAt: z.nullable(z.string()), notification: z.nullable(z.string()),
  })),
  next: z.nullable(z.string()),
  total: z.nullable(z.number()),
  hosts: z.nullable(z.array(z.object({ id: z.string(), label: z.string() }))),
});

const NOTIFICATION: Record<string, string> = {
  sent: "Sent",
  partial: "Sent to some channels",
  failed: "Failed",
  rate_limited: "Not sent: over the limit",
  suppressed: "Not sent: quiet window",
  none: "No channel",
};
const TYPES = [["", "All"], ["temperature", "Temperature"], ["disk", "Disk"], ["offline", "Offline"], ["service", "Service"]] as const;
const SEVERITIES = [["", "All"], ["critical", "Critical"], ["warning", "Warning"]] as const;
const NONE = { host: "", type: "", severity: "", from: "", to: "" };

export default function AlertHistory() {
  const [filter, setFilter] = useState(NONE);
  const set = (part: Partial<typeof NONE>) => setFilter((f) => ({ ...f, ...part }));
  const { data, isPending, isError, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = useRecords(URL, filter, (body) => pageSchema.parse(body));
  const items = data?.pages.flatMap((p) => p.items) ?? [];
  const total = data?.pages[0]?.total ?? null;
  const hosts = data?.pages[0]?.hosts ?? [];
  const filtered = Object.values(filter).some(Boolean);
  const query = filterQuery(filter);
  return (
    <div className="rounded-[var(--radius)] border border-pi-border bg-pi-card p-4 pi-elevated" data-testid="alert-history">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div role="group" aria-label="Filter" className="grid min-w-0 flex-1 basis-full grid-cols-2 gap-3 sm:basis-0 sm:grid-cols-[repeat(auto-fit,minmax(8rem,12rem))]">
          <Choice label="Host" value={filter.host} options={[["", "All"], ...hosts.map((h) => [h.id, h.label] as const)]} onChange={(host) => set({ host })} />
          <Choice label="Type" value={filter.type} options={TYPES} onChange={(type) => set({ type })} />
          <Choice label="Severity" value={filter.severity} options={SEVERITIES} onChange={(severity) => set({ severity })} />
          <TimeRange onChange={set} />
        </div>
        <ExportLink href={`${URL}.csv${query && `?${query}`}`} format="CSV" fileName="pideck-alerts.csv" disabled={!total} />
      </div>
      {isPending && <p className="text-sm text-pi-text-muted">Loading…</p>}
      {isError && !data && <p role="alert" className="text-sm text-pi-error">Could not load the alert history.</p>}
      {data && items.length === 0 && <p className="text-sm text-pi-text-muted" data-testid="alert-history-none">{filtered ? "No alerts match this filter." : "No alerts yet."}</p>}
      {items.length > 0 && (
        <RecordTable columns={["Alert", "Started", "Ended", "Duration", "Notification"]}>
            {items.map((a) => (
              <tr key={a.id} className="block py-3 @[52rem]:table-row @[52rem]:py-0" data-testid="alert-history-row">
                <RecordCell className="break-words">
                  <span className={cn("mr-2 inline-block rounded-full px-2 py-0.5 text-xs font-medium", a.severity === "critical" ? "bg-pi-error-soft text-pi-error" : "bg-pi-warning-soft text-pi-warning")}>{a.severity}</span>
                  {alertText(a satisfies AlertView)}
                </RecordCell>
                <RecordCell label="Started" className="@[52rem]:whitespace-nowrap">{formatStamp(a.startedAt)}</RecordCell>
                <RecordCell label="Ended" className="@[52rem]:whitespace-nowrap">{a.resolvedAt ? formatStamp(a.resolvedAt) : <span className="font-medium text-pi-text">still open</span>}</RecordCell>
                <RecordCell label="Duration" className="tabular-nums @[52rem]:whitespace-nowrap">{a.resolvedAt ? formatDuration(Date.parse(a.resolvedAt) - Date.parse(a.startedAt)) : "–"}</RecordCell>
                <RecordCell label="Notification">{a.notification === null ? <span title="From before PiDeck 4.1">Not known</span> : (NOTIFICATION[a.notification] ?? a.notification)}</RecordCell>
              </tr>
            ))}
        </RecordTable>
      )}
      {items.length > 0 && <Older shown={items.length} total={total} more={hasNextPage} loading={isFetchingNextPage} error={isFetchNextPageError} onMore={() => void fetchNextPage()} />}
    </div>
  );
}
