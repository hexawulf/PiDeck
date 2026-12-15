import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationChannelView, NotificationDeliveryView } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Bell, CheckCircle2, Pencil, Plus, Send, Trash2, XCircle } from "lucide-react";
import { ChannelForm, EMPTY_FORM, type FormState } from "./notifications/channel-form";
import { DeliveriesTable } from "./notifications/deliveries-table";

const CHANNELS_KEY = ["/api/notifications/channels"] as const;
const DELIVERIES_KEY = ["/api/notifications/deliveries"] as const;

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
          <ChannelForm form={form} setForm={setForm} onSubmit={onSubmit} onCancel={() => setFormOpen(false)} saving={saveMutation.isPending} />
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
        <DeliveriesTable
          deliveries={deliveries}
          channels={channels}
          filterChannelId={filterChannelId}
          onFilterChange={setFilterChannelId}
        />
      </CardContent>
    </Card>
  );
}
