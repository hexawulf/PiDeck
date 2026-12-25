// /audit (4.1, lazy): who did what on this hub, kept for PIDECK_AUDIT_DAYS.
import { useEffect, useState } from "react";
import { z } from "zod/mini";
import { AUDIT_AREAS, AUDIT_OK_RESULTS } from "@shared/audit";
import { Choice, ExportLink, Older, TextField, TimeRange } from "@/components/records/controls";
import { RecordCell, RecordTable } from "@/components/records/table";
import { filterQuery, useRecords } from "@/components/records/use-records";
import { formatStamp } from "@/lib/format";
import { cn } from "@/lib/utils";

const URL = "/api/audit";
const pageSchema = z.object({
  items: z.array(z.object({
    id: z.number(), at: z.string(), actor: z.nullable(z.string()), action: z.string(), target: z.nullable(z.string()), result: z.string(), address: z.nullable(z.string()),
  })),
  next: z.nullable(z.string()),
  total: z.nullable(z.number()),
});

const AREA: Record<(typeof AUDIT_AREAS)[number], string> = {
  auth: "Sign-in and password", docker: "Docker", pm2: "PM2", cron: "Cron", "system-update": "System update", "local-log": "Logs of the hub", "remote-log": "Logs of agents",
  "diagnostic-bundle": "Diagnostic bundle", "notification-channel": "Notification channels", "alert-policy": "Alert policy", "quiet-window": "Quiet windows",
};
const AREAS = [["", "All"], ...AUDIT_AREAS.map((a) => [a, AREA[a]] as const)] as const;
const RESULTS = [["", "All"], ["ok", "OK"], ["failed", "Failed"]] as const;
const NONE = { area: "", result: "", from: "", to: "" };
const isOk = (result: string) => (AUDIT_OK_RESULTS as readonly string[]).includes(result);

export default function AuditPage() {
  const [filter, setFilter] = useState(NONE);
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300); // not a request for every key
    return () => clearTimeout(timer);
  }, [text]);
  const set = (part: Partial<typeof NONE>) => setFilter((f) => ({ ...f, ...part }));
  const asked = { ...filter, q };
  const { data, isPending, isError, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = useRecords(URL, asked, (body) => pageSchema.parse(body));
  const items = data?.pages.flatMap((p) => p.items) ?? [];
  const total = data?.pages[0]?.total ?? null;
  const query = filterQuery(asked);
  const href = (ext: string) => `${URL}.${ext}${query && `?${query}`}`;
  return (
    <section aria-labelledby="audit-title" className="space-y-5" data-testid="audit-page">
      <div>
        <h1 id="audit-title" className="text-lg font-semibold text-pi-text">Audit log</h1>
        <p className="text-sm text-pi-text-muted">Who did what on this hub. Entries can&apos;t be changed or deleted here.</p>
      </div>
      <div className="rounded-[var(--radius)] border border-pi-border bg-pi-card p-4 pi-elevated">
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div role="group" aria-label="Filter" className="grid min-w-0 flex-1 basis-full grid-cols-2 gap-3 sm:basis-0 sm:grid-cols-[repeat(auto-fit,minmax(8rem,12rem))]">
            <Choice label="Area" value={filter.area} options={AREAS} onChange={(area) => set({ area })} />
            <Choice label="Result" value={filter.result} options={RESULTS} onChange={(result) => set({ result })} />
            <TimeRange onChange={set} />
            <TextField label="Who, what or address" value={text} onChange={setText} />
          </div>
          <div className="flex gap-2">
            <ExportLink href={href("csv")} format="CSV" fileName="pideck-audit.csv" disabled={!total} />
            <ExportLink href={href("ndjson")} format="NDJSON" fileName="pideck-audit.ndjson" disabled={!total} />
          </div>
        </div>
        {isPending && <p className="text-sm text-pi-text-muted">Loading…</p>}
        {isError && !data && <p role="alert" className="text-sm text-pi-error">Could not load the audit log.</p>}
        {data && items.length === 0 && <p className="text-sm text-pi-text-muted" data-testid="audit-none">{query ? "No entries match this filter." : "No entries yet."}</p>}
        {items.length > 0 && (
          <RecordTable columns={["Action", "Target", "Result", "Who", "Address", "Time"]}>
            {items.map((a) => (
              <tr key={a.id} className="block py-3 @[52rem]:table-row @[52rem]:py-0" data-testid="audit-row">
                <RecordCell className="font-medium">{a.action}</RecordCell>
                <RecordCell label="Target" className="break-words @[52rem]:max-w-64 xl:max-w-md">{a.target ?? "–"}</RecordCell>
                <RecordCell label="Result"><span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", isOk(a.result) ? "bg-pi-success-soft text-pi-success" : "bg-pi-error-soft text-pi-error")}>{a.result}</span></RecordCell>
                <RecordCell label="Who" className="break-words">{a.actor ?? "not signed in"}</RecordCell>
                <RecordCell label="Address" className="break-all tabular-nums">{a.address ?? "–"}</RecordCell>
                <RecordCell label="Time" className="@[52rem]:whitespace-nowrap">{formatStamp(a.at)}</RecordCell>
              </tr>
            ))}
          </RecordTable>
        )}
        {items.length > 0 && <Older shown={items.length} total={total} more={hasNextPage} loading={isFetchingNextPage} error={isFetchNextPageError} onMore={() => void fetchNextPage()} />}
      </div>
    </section>
  );
}
