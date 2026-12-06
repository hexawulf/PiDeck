import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationChannelType, NotificationChannelView, NotificationDeliveryView } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Bell, CheckCircle2, Loader2, Pencil, Plus, Send, Trash2, XCircle } from "lucide-react";

const CHANNELS_KEY = ["/api/notifications/channels"] as const;
const DELIVERIES_KEY = ["/api/notifications/deliveries"] as const;

type FormState = {
  id: number | null;
  name: string;
  type: NotificationChannelType;
  url: string;
  secret: string;
  clearSecret: boolean;
  enabled: boolean;
};

const EMPTY_FORM: FormState = {
  id: null,
  name: "",
  type: "webhook",
  url: "",
  secret: "",
  clearSecret: false,
  enabled: true,
};

function statusBadgeClass(status: NotificationDeliveryView["status"]): string {
  switch (status) {
    case "sent":
      return "bg-pi-success-soft text-pi-success border-pi-success";
    case "failed":
      return "bg-pi-error-soft text-pi-error border-pi-error";
    case "suppressed":
      return "bg-pi-warning-soft text-pi-warning border-pi-warning";
    case "rate_limited":
      return "bg-pi-warning-soft text-pi-warning border-pi-warning";
  }
}

export default function NotificationsPanel() {
  const qc = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [filterChannelId, setFilterChannelId] = useState<string>("all");

  const channelsQuery = useQuery<{ channels: NotificationChannelView[] }>({
    queryKey: CHANNELS_KEY,
  });

  const deliveriesQuery = useQuery<{ deliveries: NotificationDeliveryView[] }>({
    queryKey: DELIVERIES_KEY,
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: CHANNELS_KEY });
    void qc.invalidateQueries({ queryKey: DELIVERIES_KEY });
  };

  const saveMutation = useMutation({
    mutationFn: async (state: FormState) => {
      if (state.id === null) {
        const res = await apiRequest("POST", "/api/notifications/channels", {
          name: state.name.trim(),
          type: state.type,
          url: state.url.trim(),
          ...(state.secret.trim() ? { secret: state.secret.trim() } : {}),
          enabled: state.enabled,
        });
        return res.json();
      }
      const body: Record<string, unknown> = {
        name: state.name.trim(),
        type: state.type,
        url: state.url.trim(),
        enabled: state.enabled,
      };
      if (state.clearSecret) body.secret = null;
      else if (state.secret.trim()) body.secret = state.secret.trim();
      const res = await apiRequest("PUT", `/api/notifications/channels/${state.id}`, body);
      return res.json();
    },
    onSuccess: () => {
      setFeedback({ kind: "ok", text: form.id === null ? "Notification channel added." : "Notification channel updated." });
      setForm(EMPTY_FORM);
      setFormOpen(false);
      refresh();
    },
    onError: (err: unknown) => {
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Failed to save channel." });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: async (ch: NotificationChannelView) => {
      const res = await apiRequest("PUT", `/api/notifications/channels/${ch.id}`, { enabled: !ch.enabled });
      return res.json();
    },
    onSuccess: () => refresh(),
    onError: (err: unknown) => {
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Failed to update channel." });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("DELETE", `/api/notifications/channels/${id}`);
      return res.json();
    },
    onSuccess: () => {
      setFeedback({ kind: "ok", text: "Notification channel removed." });
      refresh();
    },
    onError: (err: unknown) => {
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Failed to delete channel." });
    },
  });

  const testMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("POST", `/api/notifications/channels/${id}/test`);
      return res.json() as Promise<{ ok: boolean; delivery: NotificationDeliveryView }>;
    },
    onSuccess: (data) => {
      setFeedback({
        kind: data.ok ? "ok" : "error",
        text: data.ok
          ? `Test notification delivered (HTTP ${data.delivery.httpStatus ?? 200}).`
          : `Test delivery failed: ${data.delivery.error ?? "unknown error"}`,
      });
      refresh();
    },
    onError: (err: unknown) => {
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Failed to send test." });
    },
  });

  const channels = channelsQuery.data?.channels ?? [];
  const deliveries = (deliveriesQuery.data?.deliveries ?? []).filter(
    (d) => filterChannelId === "all" || String(d.channelId) === filterChannelId,
  );

  const openAdd = () => {
    setFeedback(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
  };

  const openEdit = (ch: NotificationChannelView) => {
    setFeedback(null);
    setForm({
      id: ch.id,
      name: ch.name,
      type: ch.type,
      url: ch.url,
      secret: "",
      clearSecret: false,
      enabled: ch.enabled,
    });
    setFormOpen(true);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    saveMutation.mutate(form);
  };

  return (
    <Card className="mx-auto w-full max-w-3xl bg-pi-card border-pi-border" data-testid="notifications-panel">
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1.5">
          <h2 className="text-2xl font-semibold leading-none tracking-tight text-pi-text flex items-center gap-2">
            <Bell className="h-5 w-5 text-pi-accent-text" aria-hidden="true" />
            Alert Notifications
          </h2>
          <CardDescription className="text-pi-text-muted">
            Send alert open and resolve events to HTTPS webhooks or ntfy topics, or mirror the fleet&apos;s alert state to an Uptime Kuma push monitor. Respects quiet windows and blocks private/metadata targets by default.
          </CardDescription>
        </div>
        {!formOpen && (
          <Button type="button" size="sm" className="shrink-0 bg-pi-accent hover:bg-pi-accent-hover text-pi-on-accent" onClick={openAdd} data-testid="add-notification-channel">
            <Plus className="h-4 w-4 mr-1" aria-hidden="true" />
            Add channel
          </Button>
        )}
      </CardHeader>

      <CardContent className="space-y-6">
        {feedback && (
          <Alert variant={feedback.kind === "error" ? "destructive" : "default"} data-testid="notification-feedback">
            {feedback.kind === "ok" ? (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <XCircle className="h-4 w-4" aria-hidden="true" />
            )}
            <AlertDescription>{feedback.text}</AlertDescription>
          </Alert>
        )}

        {formOpen && (
          <form onSubmit={onSubmit} className="rounded-lg border border-pi-border bg-pi-darker p-4 space-y-4" data-testid="notification-channel-form">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium text-pi-text">
                {form.id === null ? "New notification channel" : "Edit notification channel"}
              </h3>
              <Button type="button" variant="ghost" size="sm" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="notif-name">Name</Label>
                <Input
                  className="bg-pi-input text-pi-text placeholder:text-pi-text-muted border-pi-border focus:ring-pi-accent"
                  id="notif-name"
                  required
                  maxLength={64}
                  placeholder="Ops webhook"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="notif-type">Type</Label>
                <select
                  id="notif-type"
                  className="flex h-10 w-full rounded-md border border-pi-border bg-pi-input px-3 py-2 text-sm text-pi-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pi-accent"
                  value={form.type}
                  onChange={(e) => setForm((f) => ({ ...f, type: e.target.value as NotificationChannelType }))}
                >
                  <option value="webhook">Webhook (JSON POST)</option>
                  <option value="ntfy">ntfy (Topic URL)</option>
                  <option value="kuma">Uptime Kuma (push monitor)</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="notif-url">Target URL</Label>
              <Input
                className="bg-pi-input text-pi-text placeholder:text-pi-text-muted border-pi-border focus:ring-pi-accent"
                id="notif-url"
                type="url"
                required
                placeholder={
                  form.type === "ntfy"
                    ? "https://ntfy.sh/my-pideck-alerts"
                    : form.type === "kuma"
                      ? "https://kuma.example.org/api/push/AbCdEf1234"
                      : "https://hooks.example.org/pideck"
                }
                aria-describedby={form.type === "kuma" ? "notif-url-help" : undefined}
                value={form.url}
                onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
              />
              {form.type === "kuma" && (
                <p id="notif-url-help" className="text-xs text-pi-text-muted" data-testid="kuma-help">
                  Paste the push URL from your Kuma push monitor. PiDeck keeps the token as a masked secret and pushes
                  &ldquo;down&rdquo; while any alert is open (outside quiet windows), &ldquo;up&rdquo; otherwise, once a minute.
                  Set the monitor&apos;s heartbeat interval to 180 seconds, so a stopped hub turns it red too.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="notif-secret">
                {form.type === "ntfy"
                  ? "Bearer token (optional)"
                  : form.type === "kuma"
                    ? "Push token (taken from the URL)"
                    : "HMAC signing secret (optional)"}
              </Label>
              <Input
                className="bg-pi-input text-pi-text placeholder:text-pi-text-muted border-pi-border focus:ring-pi-accent"
                id="notif-secret"
                type="password"
                autoComplete="new-password"
                placeholder={form.id !== null ? "Leave blank to keep existing secret" : "Optional secret"}
                value={form.secret}
                disabled={form.clearSecret}
                onChange={(e) => setForm((f) => ({ ...f, secret: e.target.value }))}
              />
              {form.id !== null && (
                <label className="inline-flex items-center gap-2 text-xs text-pi-text-muted mt-1">
                  <input
                    type="checkbox"
                    checked={form.clearSecret}
                    onChange={(e) => setForm((f) => ({ ...f, clearSecret: e.target.checked, secret: e.target.checked ? "" : f.secret }))}
                  />
                  Remove saved secret
                </label>
              )}
            </div>

            <div className="flex items-center justify-between pt-2">
              <label className="inline-flex items-center gap-2 text-sm text-pi-text">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
                />
                Enabled
              </label>

              <Button type="submit" size="sm" className="bg-pi-accent hover:bg-pi-accent-hover text-pi-on-accent" disabled={saveMutation.isPending} data-testid="save-notification-channel">
                {saveMutation.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />}
                {form.id === null ? "Create channel" : "Save changes"}
              </Button>
            </div>
          </form>
        )}

        {/* Channels list */}
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-pi-text">Configured channels ({channels.length})</h3>
          {channelsQuery.isLoading ? (
            <p className="text-sm text-pi-text-muted">Loading notification channels…</p>
          ) : channels.length === 0 ? (
            <p className="text-sm text-pi-text-muted rounded-md border border-dashed border-pi-border p-4">
              No notification channels configured yet. Add a webhook, an ntfy topic or an Uptime Kuma push monitor.
            </p>
          ) : (
            <ul className="space-y-2" data-testid="notification-channel-list">
              {channels.map((ch) => (
                <li
                  key={ch.id}
                  className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-pi-border bg-pi-darker px-4 py-3"
                  data-testid={`notification-channel-${ch.id}`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm text-pi-text">{ch.name}</span>
                      <span className="rounded-full border border-pi-border bg-pi-card px-2 py-0.5 text-[11px] uppercase tracking-wide text-pi-text-muted">
                        {ch.type}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] ${
                          ch.enabled ? "bg-pi-success-soft text-pi-success border-pi-success" : "bg-pi-card text-pi-text-muted border-pi-border"
                        }`}
                      >
                        {ch.enabled ? "Enabled" : "Disabled"}
                      </span>
                      {ch.hasSecret && (
                        <span className="rounded-full border border-pi-border bg-pi-card px-2 py-0.5 text-[11px] text-pi-text-muted">
                          Secret set
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-mono text-pi-text-muted truncate">{ch.url}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      className="border-pi-border bg-transparent text-pi-text hover:bg-pi-card-hover"
                      size="sm"
                      disabled={testMutation.isPending}
                      onClick={() => testMutation.mutate(ch.id)}
                      data-testid={`test-channel-${ch.id}`}
                    >
                      <Send className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                      Send test
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="border-pi-border bg-transparent text-pi-text hover:bg-pi-card-hover"
                      size="sm"
                      disabled={toggleMutation.isPending}
                      onClick={() => toggleMutation.mutate(ch)}
                    >
                      {ch.enabled ? "Disable" : "Enable"}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => openEdit(ch)} aria-label={`Edit ${ch.name}`}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => deleteMutation.mutate(ch.id)}
                      aria-label={`Delete ${ch.name}`}
                      data-testid={`delete-channel-${ch.id}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-pi-error" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Deliveries log */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-pi-text">Recent deliveries (last 50)</h3>
            {channels.length > 0 && (
              <select
                aria-label="Filter deliveries by channel"
                className="h-8 rounded-md border border-pi-border bg-pi-input px-2 text-xs text-pi-text"
                value={filterChannelId}
                onChange={(e) => setFilterChannelId(e.target.value)}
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
                        {new Date(d.createdAt).toLocaleTimeString()}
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
      </CardContent>
    </Card>
  );
}
