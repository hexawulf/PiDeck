// Channel create/edit form, one field set per channel type (webhook / ntfy / Kuma).
import type { Dispatch, FormEvent, SetStateAction } from "react";
import type { NotificationChannelType } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";

export type FormState = {
  id: number | null;
  name: string;
  type: NotificationChannelType;
  url: string;
  secret: string;
  clearSecret: boolean;
  enabled: boolean;
};

export const EMPTY_FORM: FormState = {
  id: null,
  name: "",
  type: "webhook",
  url: "",
  secret: "",
  clearSecret: false,
  enabled: true,
};

const URL_PLACEHOLDER: Record<NotificationChannelType, string> = {
  ntfy: "https://ntfy.sh/my-pideck-alerts",
  kuma: "https://kuma.example.org/api/push/AbCdEf1234",
  webhook: "https://hooks.example.org/pideck",
};

function secretLabel(type: NotificationChannelType): string {
  return type === "ntfy" ? "Bearer token (optional)" : type === "kuma" ? "Push token (taken from the URL)" : "HMAC signing secret (optional)";
}

export function ChannelForm({
  form,
  setForm,
  onSubmit,
  onCancel,
  saving,
}: {
  form: FormState;
  setForm: Dispatch<SetStateAction<FormState>>;
  onSubmit: (e: FormEvent) => void;
  onCancel: () => void;
  saving: boolean;
}) {
  return (
    <form onSubmit={onSubmit} className="rounded-lg border border-pi-border bg-pi-darker p-4 space-y-4" data-testid="notification-channel-form">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium text-pi-text">
                {form.id === null ? "New notification channel" : "Edit notification channel"}
              </h3>
              <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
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
                placeholder={URL_PLACEHOLDER[form.type]}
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
                {secretLabel(form.type)}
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

              <Button type="submit" size="sm" className="bg-pi-accent hover:bg-pi-accent-hover text-pi-on-accent" disabled={saving} data-testid="save-notification-channel">
                {saving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />}
                {form.id === null ? "Create channel" : "Save changes"}
              </Button>
            </div>
    </form>
  );
}
