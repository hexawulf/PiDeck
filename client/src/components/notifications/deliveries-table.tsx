// Recent-deliveries log with the per-channel filter.
import type { NotificationChannelView, NotificationDeliveryView } from "@shared/schema";

function statusBadgeClass(status: NotificationDeliveryView["status"]): string {
  switch (status) {
    case "sent":
      return "bg-pi-success-soft text-pi-success border-pi-success";
    case "failed":
      return "bg-pi-error-soft text-pi-error border-pi-error";
    case "suppressed":
    case "rate_limited":
      return "bg-pi-warning-soft text-pi-warning border-pi-warning";
  }
}

export function DeliveriesTable({
  deliveries,
  channels,
  filterChannelId,
  onFilterChange,
}: {
  deliveries: NotificationDeliveryView[];
  channels: NotificationChannelView[];
  filterChannelId: string;
  onFilterChange: (v: string) => void;
}) {
  return (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-pi-text">Recent deliveries (last 50)</h3>
            {channels.length > 0 && (
              <select
                aria-label="Filter deliveries by channel"
                className="h-8 rounded-md border border-pi-border bg-pi-input px-2 text-xs text-pi-text"
                value={filterChannelId}
                onChange={(e) => onFilterChange(e.target.value)}
              >
                <option value="all">All channels</option>
                {channels.map((ch) => (
                  <option key={ch.id} value={String(ch.id)}>
                    {ch.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {deliveries.length === 0 ? (
            <p className="text-xs text-pi-text-muted">No deliveries recorded yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-pi-border">
              <table className="w-full text-left text-xs" data-testid="notification-deliveries-table">
                <thead className="bg-pi-darker text-pi-text-muted border-b border-pi-border">
                  <tr>
                    <th className="px-3 py-2 font-medium">Time</th>
                    <th className="px-3 py-2 font-medium">Channel</th>
                    <th className="px-3 py-2 font-medium">Event</th>
                    <th className="px-3 py-2 font-medium">Host / Alert</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {deliveries.map((d) => (
                    <tr key={d.id}>
                      <td className="px-3 py-2 font-mono text-pi-text-muted whitespace-nowrap">
                        {new Date(d.createdAt).toLocaleTimeString([], { hourCycle: "h23" })}
                      </td>
                      <td className="px-3 py-2 text-pi-text">{d.channelName ?? `#${d.channelId}`}</td>
                      <td className="px-3 py-2 text-pi-text capitalize">{d.event}</td>
                      <td className="px-3 py-2 font-mono text-pi-text-muted">
                        {d.hostId} · {d.alertType}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] ${statusBadgeClass(d.status)}`}>
                          {d.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-pi-text-muted">
                        {d.httpStatus ? `HTTP ${d.httpStatus}` : ""}
                        {d.httpStatus && d.error ? " — " : ""}
                        {d.error ?? (d.attempts > 1 ? `${d.attempts} attempts` : "ok")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
  );
}
